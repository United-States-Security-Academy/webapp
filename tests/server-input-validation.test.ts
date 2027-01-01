import { beforeEach, describe, expect, it, vi } from 'vitest';

const recording = vi.hoisted(() => ({ current: null as unknown as { queries: { sql: string; params: unknown[] }[] } }));

vi.mock('@/env', () => ({ env: {} }));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
vi.mock('@/features/auth/get-authenticated-user', () => ({
  getAuthenticatedUserFromSession: async () => ({ userId: 'admin-1', email: 'a@example.com', displayName: 'Admin', role: 'admin' }),
}));
vi.mock('@/features/courses/course-queries', () => ({ getCourseById: async () => ({ id: 'course-1', slug: 'course', ownerId: 'admin-1' }) }));
vi.mock('@/db/client', async () => {
  const { createRecordingDb } = await import('./helpers/recording-db');
  const created = createRecordingDb(({ sql }) => (sql.startsWith('select') ? [] : [[]]));
  recording.current = created;
  return { db: created.db };
});

const { createCourse, updateCourse } = await import('@/features/courses/course-actions');
const { upsertStudentProfile } = await import('@/features/profile/profile-actions');
const { createOrUpdateAssessment } = await import('@/features/assessments/assessment-actions');

const writes = () => recording.current.queries.filter(({ sql }) => !sql.startsWith('select'));
beforeEach(() => {
  recording.current.queries.length = 0;
});

const course = { slug: 'new-course', title: 'New course', summary: 'About it', category: 'security' as const, priceAmountMinor: 4900, currency: 'USD' };
const profile = {
  legalName: 'Test Person',
  governmentIdType: 'ssnLastFour' as const,
  governmentIdValue: '1234',
  phoneNumber: '(555) 555-5555',
  country: 'United States',
  state: 'Texas',
  city: 'Austin',
  residentialAddress: '1 Main St',
  licenseNumber: '',
};

const INVALID_COURSE_FIELDS: [string, Record<string, unknown>][] = [
  ['a negative price', { priceAmountMinor: -1 }],
  ['a fractional price', { priceAmountMinor: 10.5 }],
  ['a price that is not a number', { priceAmountMinor: 'free' }],
  ['an enormous price', { priceAmountMinor: 1e12 }],
  ['a malformed currency, which would crash the course pages', { currency: 'dollars' }],
  ['an unknown currency', { currency: 'ABC' }],
  ['a currency without cents', { currency: 'JPY' }],
  ['an unknown category', { category: 'cooking' }],
  ['an empty title', { title: '  ' }],
  ['a slug with no letters or numbers', { slug: '!!!' }],
];

describe('course details', () => {
  it.each(INVALID_COURSE_FIELDS)('refuses %s', async (_what, fields) => {
    await expect(createCourse({ ...course, ...fields } as typeof course)).resolves.toMatchObject({ success: false });
    await expect(updateCourse('course-1', fields)).resolves.toMatchObject({ success: false });
    expect(writes()).toEqual([]);
  });

  it('accepts a normal course, and tidies the currency', async () => {
    await expect(createCourse({ ...course, currency: ' usd ' })).resolves.toMatchObject({ success: true });
    await expect(updateCourse('course-1', { priceAmountMinor: 0 })).resolves.toMatchObject({ success: true });
    expect(writes()[0]?.params).toContain('USD');
    expect(writes()).toHaveLength(2);
  });
});

describe('student profile', () => {
  it.each([
    ['a full SSN where only four digits belong', { governmentIdValue: '123-45-6789' }],
    ['an unknown ID type', { governmentIdType: 'passport' }],
    ['a very long name', { legalName: 'x'.repeat(201) }],
    ['a value that is not text', { city: { $ne: null } }],
    ['a very long license number', { licenseNumber: 'x'.repeat(51) }],
  ])('refuses %s', async (_what, fields) => {
    await expect(upsertStudentProfile({ ...profile, ...fields } as typeof profile)).resolves.toMatchObject({ success: false });
    expect(writes()).toEqual([]);
  });

  it('accepts a normal profile, storing a blank license number as none', async () => {
    await expect(upsertStudentProfile(profile)).resolves.toMatchObject({ success: true });
    expect(writes()[0]?.params).toContain('1234');
    expect(writes()[0]?.params).not.toContain('');
  });

  it("accepts a driver license number", async () => {
    await expect(
      upsertStudentProfile({ ...profile, governmentIdType: 'texasDriversLicense', governmentIdValue: '12345678' }),
    ).resolves.toMatchObject({ success: true });
  });
});

describe('assessment settings', () => {
  it.each([-1, 101, 70.5, Number.NaN, '70'])('refuses a passing score of %s', async (passingScorePercentage) => {
    await expect(
      createOrUpdateAssessment('course-1', { title: 'Exam', passingScorePercentage: passingScorePercentage as number }),
    ).resolves.toMatchObject({ success: false });
    expect(writes()).toEqual([]);
  });

  it('accepts a normal passing score', async () => {
    await expect(createOrUpdateAssessment('course-1', { title: 'Exam', passingScorePercentage: 70 })).resolves.toMatchObject({ success: true });
  });
});
