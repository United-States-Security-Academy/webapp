'use server';

import { and, desc, eq, sql } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { db } from '@/db/client';
import { assessmentChoices, assessmentQuestions, assessmentTimedSessions, courseAssessments } from '@/db/schema';
import type { ActionResult } from '@/api-response/action-result';
import { requireAuthenticatedUserFromSession } from '@/features/auth/require-authenticated-user';
import { requireCourseOwnership } from '@/features/courses/require-course-ownership';
import { pickFields } from '@/pick-fields';
import { checkText, MAX_CHOICE_LENGTH, MAX_QUESTION_LENGTH, MAX_TITLE_LENGTH } from '@/text-limits';
import { getCourseById } from '@/features/courses/course-queries';
import { getCourseIdByAssessmentId, getCourseIdByChoiceId, getCourseIdByQuestionId } from './assessment-queries';
import type { AssessmentChoice, AssessmentQuestion, CourseAssessment } from './assessment-types';

const QUESTION_POSITION_GAP = 10;
const MAX_TIME_LIMIT_MINUTES = 600;
const MAX_ATTEMPTS_LIMIT = 20;
const CHOICE_POSITION_GAP = 10;

export async function createOrUpdateAssessment(
  courseId: string,
  // timeLimitMinutes / maxAttempts: null removes the limit; leaving it out keeps the current setting.
  input: { title: string; passingScorePercentage: number; timeLimitMinutes?: number | null; maxAttempts?: number | null },
): Promise<ActionResult<CourseAssessment>> {
  const authenticatedUser = await requireAuthenticatedUserFromSession();
  await requireCourseOwnership(authenticatedUser, courseId);
  // Only the settings form's fields: a courseId sent by the caller could otherwise move the exam
  // to a course they don't own.
  input = pickFields(input, ['title', 'passingScorePercentage', 'timeLimitMinutes', 'maxAttempts']);

  if (typeof input.title !== 'string' || !input.title.trim() || input.title.length > MAX_TITLE_LENGTH) {
    return { success: false, error: `Title must be from 1 to ${MAX_TITLE_LENGTH} characters.` };
  }
  if (!Number.isInteger(input.passingScorePercentage) || input.passingScorePercentage < 0 || input.passingScorePercentage > 100) {
    return { success: false, error: 'Passing score must be a whole number from 0 to 100.' };
  }
  if (
    input.timeLimitMinutes !== undefined &&
    input.timeLimitMinutes !== null &&
    (!Number.isInteger(input.timeLimitMinutes) || input.timeLimitMinutes < 1 || input.timeLimitMinutes > MAX_TIME_LIMIT_MINUTES)
  ) {
    return { success: false, error: `Time limit must be a whole number of minutes from 1 to ${MAX_TIME_LIMIT_MINUTES}, or left blank.` };
  }
  if (
    input.maxAttempts !== undefined &&
    input.maxAttempts !== null &&
    (!Number.isInteger(input.maxAttempts) || input.maxAttempts < 1 || input.maxAttempts > MAX_ATTEMPTS_LIMIT)
  ) {
    return { success: false, error: `Maximum attempts must be a whole number from 1 to ${MAX_ATTEMPTS_LIMIT}, or left blank.` };
  }

  const courseRecord = await getCourseById(courseId);
  if (!courseRecord) return { success: false, error: 'Course not found.' };

  const [existingAssessment] = await db.select().from(courseAssessments).where(eq(courseAssessments.courseId, courseId));
  const [savedAssessment] = existingAssessment
    ? await db.update(courseAssessments).set(input).where(eq(courseAssessments.id, existingAssessment.id)).returning()
    : await db.insert(courseAssessments).values({ courseId, ...input }).returning();
  if (!savedAssessment) return { success: false, error: 'Failed to save assessment.' };

  // Removing the time limit ends any timed attempts in progress; otherwise they'd linger and be
  // auto-submitted unexpectedly if a limit were added back later. Learners just take it untimed.
  if (existingAssessment?.timeLimitMinutes && savedAssessment.timeLimitMinutes === null) {
    await db.delete(assessmentTimedSessions).where(eq(assessmentTimedSessions.assessmentId, savedAssessment.id));
  }

  revalidatePath(`/instructor/courses/${courseRecord.slug}/assessment`);
  return { success: true, data: savedAssessment };
}

export async function deleteAssessment(assessmentId: string): Promise<ActionResult> {
  const authenticatedUser = await requireAuthenticatedUserFromSession();
  const courseId = await getCourseIdByAssessmentId(assessmentId);
  if (!courseId) return { success: false, error: 'Assessment not found.' };
  await requireCourseOwnership(authenticatedUser, courseId);

  await db.delete(courseAssessments).where(eq(courseAssessments.id, assessmentId));
  return { success: true, data: undefined };
}

async function getNextQuestionPosition(assessmentId: string): Promise<number> {
  const [lastQuestion] = await db
    .select()
    .from(assessmentQuestions)
    .where(eq(assessmentQuestions.assessmentId, assessmentId))
    .orderBy(desc(assessmentQuestions.position))
    .limit(1);
  return (lastQuestion?.position ?? 0) + QUESTION_POSITION_GAP;
}

export async function addQuestion(assessmentId: string, questionText: string): Promise<ActionResult<AssessmentQuestion>> {
  const authenticatedUser = await requireAuthenticatedUserFromSession();
  const courseId = await getCourseIdByAssessmentId(assessmentId);
  if (!courseId) return { success: false, error: 'Assessment not found.' };
  await requireCourseOwnership(authenticatedUser, courseId);

  const checked = checkText('Question', questionText, MAX_QUESTION_LENGTH);
  if (!checked.success) return checked;

  const position = await getNextQuestionPosition(assessmentId);
  const [createdQuestion] = await db.insert(assessmentQuestions).values({ assessmentId, questionText: checked.text, position }).returning();
  if (!createdQuestion) return { success: false, error: 'Failed to add question.' };
  return { success: true, data: createdQuestion };
}

export async function updateQuestionText(questionId: string, questionText: string): Promise<ActionResult<AssessmentQuestion>> {
  const authenticatedUser = await requireAuthenticatedUserFromSession();
  const courseId = await getCourseIdByQuestionId(questionId);
  if (!courseId) return { success: false, error: 'Question not found.' };
  await requireCourseOwnership(authenticatedUser, courseId);

  const checked = checkText('Question', questionText, MAX_QUESTION_LENGTH);
  if (!checked.success) return checked;

  const [updatedQuestion] = await db
    .update(assessmentQuestions)
    .set({ questionText: checked.text })
    .where(eq(assessmentQuestions.id, questionId))
    .returning();
  if (!updatedQuestion) return { success: false, error: 'Failed to update question.' };
  return { success: true, data: updatedQuestion };
}

export async function deleteQuestion(questionId: string): Promise<ActionResult> {
  const authenticatedUser = await requireAuthenticatedUserFromSession();
  const courseId = await getCourseIdByQuestionId(questionId);
  if (!courseId) return { success: false, error: 'Question not found.' };
  await requireCourseOwnership(authenticatedUser, courseId);

  await db.delete(assessmentQuestions).where(eq(assessmentQuestions.id, questionId));
  return { success: true, data: undefined };
}

async function getNextChoicePosition(questionId: string): Promise<number> {
  const [lastChoice] = await db
    .select()
    .from(assessmentChoices)
    .where(eq(assessmentChoices.questionId, questionId))
    .orderBy(desc(assessmentChoices.position))
    .limit(1);
  return (lastChoice?.position ?? 0) + CHOICE_POSITION_GAP;
}

export async function addChoice(questionId: string, choiceText: string): Promise<ActionResult<AssessmentChoice>> {
  const authenticatedUser = await requireAuthenticatedUserFromSession();
  const courseId = await getCourseIdByQuestionId(questionId);
  if (!courseId) return { success: false, error: 'Question not found.' };
  await requireCourseOwnership(authenticatedUser, courseId);

  const checked = checkText('Choice', choiceText, MAX_CHOICE_LENGTH);
  if (!checked.success) return checked;

  const position = await getNextChoicePosition(questionId);
  const [createdChoice] = await db.insert(assessmentChoices).values({ questionId, choiceText: checked.text, position }).returning();
  if (!createdChoice) return { success: false, error: 'Failed to add choice.' };
  return { success: true, data: createdChoice };
}

export async function updateChoiceText(choiceId: string, choiceText: string): Promise<ActionResult<AssessmentChoice>> {
  const authenticatedUser = await requireAuthenticatedUserFromSession();
  const courseId = await getCourseIdByChoiceId(choiceId);
  if (!courseId) return { success: false, error: 'Choice not found.' };
  await requireCourseOwnership(authenticatedUser, courseId);

  const checked = checkText('Choice', choiceText, MAX_CHOICE_LENGTH);
  if (!checked.success) return checked;

  const [updatedChoice] = await db.update(assessmentChoices).set({ choiceText: checked.text }).where(eq(assessmentChoices.id, choiceId)).returning();
  if (!updatedChoice) return { success: false, error: 'Failed to update choice.' };
  return { success: true, data: updatedChoice };
}

// A question is single-answer MCQ: marking one choice correct clears every other choice on
// that same question so exactly one correct answer can ever exist.
export async function setCorrectChoice(questionId: string, choiceId: string): Promise<ActionResult> {
  const authenticatedUser = await requireAuthenticatedUserFromSession();
  const courseId = await getCourseIdByQuestionId(questionId);
  if (!courseId) return { success: false, error: 'Question not found.' };
  await requireCourseOwnership(authenticatedUser, courseId);

  // The ownership check above covers the question only, so the choice must be one of its own.
  const [choiceInQuestion] = await db
    .select({ id: assessmentChoices.id })
    .from(assessmentChoices)
    .where(and(eq(assessmentChoices.id, choiceId), eq(assessmentChoices.questionId, questionId)));
  if (!choiceInQuestion) return { success: false, error: 'Choice not found.' };

  await db
    .update(assessmentChoices)
    .set({ isCorrect: sql`${assessmentChoices.id} = ${choiceId}` })
    .where(eq(assessmentChoices.questionId, questionId));
  return { success: true, data: undefined };
}

export async function deleteChoice(choiceId: string): Promise<ActionResult> {
  const authenticatedUser = await requireAuthenticatedUserFromSession();
  const courseId = await getCourseIdByChoiceId(choiceId);
  if (!courseId) return { success: false, error: 'Choice not found.' };
  await requireCourseOwnership(authenticatedUser, courseId);

  await db.delete(assessmentChoices).where(eq(assessmentChoices.id, choiceId));
  return { success: true, data: undefined };
}
