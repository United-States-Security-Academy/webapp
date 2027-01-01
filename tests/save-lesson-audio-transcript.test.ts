import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthenticatedUser } from '@/features/auth/auth-types';

const LESSON_ID = '11111111-1111-4111-8111-111111111111';

const mocks = vi.hoisted(() => ({
  user: null as AuthenticatedUser | null,
  isEnrolled: false,
  lesson: {} as Record<string, unknown>,
  // What each save would have written, and its conflict options.
  saves: [] as { values: unknown; conflict: { setWhere?: unknown } }[],
}));

vi.mock('@/env', () => ({ env: {} }));
vi.mock('@/features/auth/get-authenticated-user', () => ({ getAuthenticatedUserFromSession: async () => mocks.user }));
vi.mock('@/features/lessons/lesson-queries', () => ({
  getLessonById: async (lessonId: string) => (lessonId === mocks.lesson.id ? mocks.lesson : null),
}));
vi.mock('@/features/modules/module-queries', () => ({ getModuleById: async () => ({ id: 'module-1', courseId: 'course-1' }) }));
vi.mock('@/features/courses/course-queries', () => ({ getCourseById: async () => ({ id: 'course-1', ownerId: 'owner-1' }) }));
vi.mock('@/features/enrollments/enrollment-queries', () => ({ isUserEnrolledInCourse: async () => mocks.isEnrolled }));
vi.mock('@/db/client', () => ({
  db: {
    insert: () => ({
      values: (values: unknown) => ({
        onConflictDoUpdate: async (conflict: { setWhere?: unknown }) => {
          mocks.saves.push({ values, conflict });
        },
      }),
    }),
  },
}));

const { saveLessonAudioTranscript } = await import('@/features/pdf/lesson-audio-transcript-actions');

function signIn(overrides: Partial<AuthenticatedUser> = {}) {
  mocks.user = { userId: 'learner-1', email: 'user@example.com', displayName: 'Test User', role: 'learner', ...overrides };
}

beforeEach(() => {
  mocks.user = null;
  mocks.isEnrolled = false;
  mocks.lesson = { id: LESSON_ID, moduleId: 'module-1', contentType: 'pdf', pdfStoragePath: 'lesson/document.pdf', isPreview: false };
  mocks.saves.length = 0;
});

describe('saveLessonAudioTranscript', () => {
  it('refuses a signed-out visitor', async () => {
    await expect(saveLessonAudioTranscript(LESSON_ID, ['Page one'])).resolves.toMatchObject({ success: false });
    expect(mocks.saves).toEqual([]);
  });

  it('refuses a user who is not enrolled in the course', async () => {
    signIn();
    await expect(saveLessonAudioTranscript(LESSON_ID, ['Tampered'])).resolves.toMatchObject({ success: false });
    expect(mocks.saves).toEqual([]);
  });

  it('refuses a user who can only see the lesson as a free preview', async () => {
    signIn();
    mocks.lesson.isPreview = true;
    await expect(saveLessonAudioTranscript(LESSON_ID, ['Tampered'])).resolves.toMatchObject({ success: false });
    expect(mocks.saves).toEqual([]);
  });

  it('refuses an instructor who does not own the course', async () => {
    signIn({ userId: 'instructor-2', role: 'instructor' });
    await expect(saveLessonAudioTranscript(LESSON_ID, ['Tampered'])).resolves.toMatchObject({ success: false });
    expect(mocks.saves).toEqual([]);
  });

  it('never lets an enrolled learner replace a current transcript', async () => {
    signIn();
    mocks.isEnrolled = true;
    await expect(saveLessonAudioTranscript(LESSON_ID, ['Page one'])).resolves.toMatchObject({ success: true });
    expect(mocks.saves).toHaveLength(1);
    expect(mocks.saves[0]?.conflict.setWhere).toBeDefined();
  });

  it.each([
    ['the course owner', { userId: 'owner-1', role: 'instructor' as const }],
    ['an admin', { userId: 'admin-1', role: 'admin' as const }],
  ])('lets %s replace the transcript', async (_who, user) => {
    signIn(user);
    await expect(saveLessonAudioTranscript(LESSON_ID, ['Corrected'])).resolves.toMatchObject({ success: true });
    expect(mocks.saves).toHaveLength(1);
    expect(mocks.saves[0]?.conflict.setWhere).toBeUndefined();
  });

  it.each([
    ['no pages', []],
    ['something that is not a list', 'text'],
    ['a page that is not text', [{ html: 'x' }]],
    ['too many pages', Array.from({ length: 2001 }, () => 'x')],
    ['an oversized page', ['x'.repeat(50_001)]],
  ])('refuses %s', async (_what, pages) => {
    signIn({ role: 'admin' });
    await expect(saveLessonAudioTranscript(LESSON_ID, pages as string[])).resolves.toMatchObject({ success: false });
    expect(mocks.saves).toEqual([]);
  });

  it('refuses a lesson that has no PDF, or does not exist', async () => {
    signIn({ role: 'admin' });
    mocks.lesson.pdfStoragePath = null;
    await expect(saveLessonAudioTranscript(LESSON_ID, ['Page one'])).resolves.toMatchObject({ success: false });
    await expect(saveLessonAudioTranscript('not-a-lesson-id', ['Page one'])).resolves.toMatchObject({ success: false });
    expect(mocks.saves).toEqual([]);
  });
});
