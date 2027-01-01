import { beforeEach, describe, expect, it, vi } from 'vitest';

const recording = vi.hoisted(() => ({ current: null as unknown as { queries: { sql: string; params: unknown[] }[] } }));
vi.mock('@/env', () => ({ env: {} }));
vi.mock('@/features/auth/get-authenticated-user', () => ({
  getAuthenticatedUserFromSession: async () => ({ userId: 'admin-1', email: 'a@example.com', displayName: 'Admin', role: 'admin' }),
}));
vi.mock('@/features/modules/module-queries', () => ({ getModuleById: async () => ({ id: 'module-1', courseId: 'course-1' }) }));
vi.mock('@/features/lessons/lesson-queries', () => ({ getLessonById: async () => ({ id: 'lesson-1', moduleId: 'module-1' }) }));
vi.mock('@/features/assessments/assessment-queries', () => ({
  getCourseIdByAssessmentId: async () => 'course-1',
  getCourseIdByQuestionId: async () => 'course-1',
  getCourseIdByChoiceId: async () => 'course-1',
}));
vi.mock('@/db/client', async () => {
  const { createRecordingDb } = await import('./helpers/recording-db');
  const created = createRecordingDb(({ sql }) => (sql.startsWith('select') ? [] : [[]]));
  recording.current = created;
  return { db: created.db };
});

const { createModule, updateModuleTitle } = await import('@/features/modules/module-actions');
const { createLesson, updateLesson } = await import('@/features/lessons/lesson-actions');
const { addQuestion, updateQuestionText, addChoice, updateChoiceText } = await import('@/features/assessments/assessment-actions');

const lesson = { slug: 'lesson', isPreview: false, contentType: 'pdf' as const };
const ACTIONS: [string, number, (text: string) => Promise<unknown>][] = [
  ['createModule', 300, (text) => createModule('course-1', text)],
  ['updateModuleTitle', 300, (text) => updateModuleTitle('module-1', text)],
  ['createLesson', 300, (text) => createLesson('module-1', { ...lesson, title: text })],
  ['updateLesson', 300, (text) => updateLesson('lesson-1', { title: text })],
  ['addQuestion', 2000, (text) => addQuestion('assessment-1', text)],
  ['updateQuestionText', 2000, (text) => updateQuestionText('question-1', text)],
  ['addChoice', 1000, (text) => addChoice('question-1', text)],
  ['updateChoiceText', 1000, (text) => updateChoiceText('choice-1', text)],
];
const writes = () => recording.current.queries.filter(({ sql }) => !sql.startsWith('select'));
beforeEach(() => {
  recording.current.queries.length = 0;
});

describe.each(ACTIONS)('%s', (_name, maxLength, run) => {
  it('refuses empty text, text over the limit, and anything that is not text', async () => {
    for (const text of ['   ', 'x'.repeat(maxLength + 1), { a: 1 } as unknown as string, null as unknown as string]) {
      await expect(run(text)).resolves.toMatchObject({ success: false });
    }
    expect(writes()).toEqual([]);
  });

  it('saves text up to the limit, without the spaces around it', async () => {
    const text = 'x'.repeat(maxLength);
    await expect(run(` ${text} `)).resolves.toMatchObject({ success: true });
    expect(writes()[0]?.params).toContain(text);
  });
});

describe('lessons', () => {
  it('can change only the free-preview setting, and refuse an unknown lesson type', async () => {
    await expect(updateLesson('lesson-1', { isPreview: true })).resolves.toMatchObject({ success: true });
    await expect(createLesson('module-1', { ...lesson, title: 'L', contentType: 'html' as 'pdf' })).resolves.toMatchObject({ success: false });
    await expect(createLesson('module-1', { ...lesson, title: 'L', slug: '!!!' })).resolves.toMatchObject({ success: false });
  });
});
