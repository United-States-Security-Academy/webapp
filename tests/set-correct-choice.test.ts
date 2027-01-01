import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ choiceIsInQuestion: true }));
const recording = vi.hoisted(() => ({ current: null as unknown as { db: unknown; queries: { sql: string; params: unknown[] }[] } }));

vi.mock('@/env', () => ({ env: {} }));
vi.mock('@/db/client', async () => {
  const { createRecordingDb } = await import('./helpers/recording-db');
  recording.current = createRecordingDb(({ sql }) => (sql.startsWith('select') && state.choiceIsInQuestion ? [['choice-1']] : []));
  return { db: recording.current.db };
});
vi.mock('@/features/auth/get-authenticated-user', () => ({
  getAuthenticatedUserFromSession: async () => ({ userId: 'owner-1', email: 'o@example.com', displayName: 'Owner', role: 'instructor' }),
}));
vi.mock('@/features/courses/course-queries', () => ({ getCourseById: async () => ({ id: 'course-1', ownerId: 'owner-1' }) }));
vi.mock('@/features/assessments/assessment-queries', () => ({ getCourseIdByQuestionId: async () => 'course-1' }));

const { setCorrectChoice } = await import('@/features/assessments/assessment-actions');
const updates = () => recording.current.queries.filter(({ sql }) => sql.startsWith('update'));

beforeEach(() => {
  state.choiceIsInQuestion = true;
  recording.current.queries.length = 0;
});

describe('setCorrectChoice', () => {
  it("refuses a choice from another question, and keeps the question's current answer", async () => {
    state.choiceIsInQuestion = false;
    await expect(setCorrectChoice('question-1', 'choice-of-another-course')).resolves.toMatchObject({ success: false });
    expect(updates()).toEqual([]);
  });

  it('only ever changes choices of the given question, in one step', async () => {
    await expect(setCorrectChoice('question-1', 'choice-1')).resolves.toMatchObject({ success: true });
    expect(updates()).toHaveLength(1);
    expect(updates()[0]?.sql).toContain('where "assessment_choices"."question_id" = ');
  });
});
