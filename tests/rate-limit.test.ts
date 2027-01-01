import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toApiErrorResponse } from '@/api-response/api-error';

const state = vi.hoisted(() => ({ attempts: 1, tableIsMissing: false }));
const recording = vi.hoisted(() => ({ current: null as unknown as { queries: { sql: string; params: unknown[] }[] } }));

vi.mock('@/env', () => ({ env: {} }));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
vi.mock('@/features/auth/get-authenticated-user', () => ({
  getAuthenticatedUserFromSession: async () => ({ userId: 'user-1', email: 'u@example.com', displayName: 'User', role: 'admin' }),
}));
const course = vi.hoisted(() => ({ id: 'course-1', slug: 'course', ownerId: 'user-1', status: 'published', priceAmountMinor: 4900, currency: 'USD' }));
vi.mock('@/features/courses/course-queries', () => ({ getCourseById: async () => course, getCourseBySlug: async () => course }));
vi.mock('@/features/enrollments/enrollment-queries', () => ({ isUserEnrolledInCourse: async () => false }));
vi.mock('@/features/lessons/lesson-queries', () => ({ getLessonById: async () => ({ id: 'lesson-1', moduleId: 'module-1' }) }));
vi.mock('@/features/modules/module-queries', () => ({ getModuleById: async () => ({ id: 'module-1', courseId: 'course-1' }) }));
vi.mock('@/features/assessments/assessment-queries', () => ({ getCourseIdByAssessmentId: async () => 'course-1' }));
vi.mock('@/features/structured-courses/structured-module-queries', () => ({ getStructuredModuleById: async () => null }));
// Anything past the limit would reach one of these.
const reached = vi.hoisted(() => vi.fn(() => { throw new Error('UPLOAD_ALLOWED'); }));
vi.mock('@/supabase/admin-client', () => ({ getSupabaseAdminClient: reached }));
vi.mock('@/features/cloudflare-stream/cloudflare-stream-client', () => ({ cloudflareStreamFetch: reached }));
vi.mock('@/features/assessments/parse-assessment-docx', () => ({ parseAssessmentDocx: reached }));
vi.mock('@/features/discounts/resolve-discount', () => ({ resolveDiscountForCourse: reached }));
vi.mock('@/db/client', async () => {
  const { createRecordingDb } = await import('./helpers/recording-db');
  const created = createRecordingDb(({ sql }) => {
    if (!sql.includes('"rate_limit_counters"')) return [];
    if (state.tableIsMissing) throw Object.assign(new Error('relation does not exist'), { code: '42P01' });
    return [[state.attempts, 600]];
  });
  recording.current = created;
  return { db: created.db };
});

const { enforceRateLimit } = await import('@/rate-limit/enforce-rate-limit');
const { RATE_LIMIT_RULES } = await import('@/rate-limit/rate-limit-rules');
const { createProfilePhotoUploadTarget } = await import('@/features/profile/profile-actions');
const { createCourseThumbnailUploadTarget } = await import('@/features/courses/course-thumbnail-actions');
const { createLessonPdfUploadTarget } = await import('@/features/pdf/lesson-pdf-actions');
const { createLessonDirectUpload } = await import('@/features/cloudflare-stream/create-direct-upload');
const { createStructuredModuleUploadTarget } = await import('@/features/structured-courses/structured-module-actions');
const { previewAssessmentDocx } = await import('@/features/assessments/import-assessment-actions');
const { previewDiscountCode } = await import('@/features/discounts/discount-actions');
const { createCourseCheckoutSession } = await import('@/features/payments/create-checkout-session');

beforeEach(() => {
  Object.assign(state, { attempts: 1, tableIsMissing: false });
  recording.current.queries.length = 0;
  reached.mockClear();
});

describe('enforceRateLimit', () => {
  it('allows the 20th attempt and refuses the 21st with 429 and Retry-After', async () => {
    state.attempts = 20;
    await expect(enforceRateLimit(RATE_LIMIT_RULES.upload, 'user-1')).resolves.toBeUndefined();
    state.attempts = 21;
    const error = await enforceRateLimit(RATE_LIMIT_RULES.upload, 'user-1').catch((thrown: unknown) => thrown);
    const response = toApiErrorResponse(error);
    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toBe('600');
    await expect(response.json()).resolves.toMatchObject({ error: { code: 'RATE_LIMITED', message: expect.stringContaining('10 minutes') } });
  });

  it('counts each user and each rule separately, in a single statement', async () => {
    await enforceRateLimit(RATE_LIMIT_RULES.upload, 'user-1');
    await enforceRateLimit(RATE_LIMIT_RULES.discountCode, 'user-2');
    expect(recording.current.queries.map(({ params }) => params[0])).toEqual(['upload:user-1', 'discount-code:user-2']);
  });

  it('keeps features working when the migration has not been run yet', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    state.tableIsMissing = true;
    await expect(enforceRateLimit(RATE_LIMIT_RULES.upload, 'user-1')).resolves.toBeUndefined();
  });
});

const wordFile = new FormData();
wordFile.set('file', new File(['x'], 'questions.docx'));

describe.each([
  ['profile photo', () => createProfilePhotoUploadTarget()],
  ['course thumbnail', () => createCourseThumbnailUploadTarget('course-1')],
  ['lesson PDF', () => createLessonPdfUploadTarget('lesson-1')],
  ['lesson video', () => createLessonDirectUpload('lesson-1')],
  ['structured module', () => createStructuredModuleUploadTarget({ courseId: 'course-1', fileName: 'module.docx', fileSize: 10 })],
  ['assessment import', () => previewAssessmentDocx('assessment-1', wordFile)],
  ['discount code check', () => previewDiscountCode('course', 'CODE')],
  ['checkout with a code', () => createCourseCheckoutSession('course', 'CODE')],
])('%s', (_what, run: () => Promise<unknown>) => {
  it('is refused over the limit, with a message the page can show', async () => {
    state.attempts = 21;
    await expect(run()).resolves.toMatchObject({ success: false, error: expect.stringContaining('Try again in 10 minutes') });
    expect(reached).not.toHaveBeenCalled();
  });

  it('goes ahead under the limit', async () => {
    await expect(run()).rejects.toThrow('UPLOAD_ALLOWED');
  });
});
