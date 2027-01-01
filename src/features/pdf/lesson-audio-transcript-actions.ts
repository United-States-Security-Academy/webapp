'use server';

import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/db/client';
import { lessonAudioTranscripts, TRANSCRIPT_FORMAT_VERSION, type StoredTranscript } from '@/db/schema';
import { ApiError } from '@/api-response/api-error';
import type { ActionResult } from '@/api-response/action-result';
import { requireAuthenticatedUserFromSession } from '@/features/auth/require-authenticated-user';
import { getCourseById } from '@/features/courses/course-queries';
import { isUserEnrolledInCourse } from '@/features/enrollments/enrollment-queries';
import { getLessonById } from '@/features/lessons/lesson-queries';
import { getModuleById } from '@/features/modules/module-queries';

const transcriptInputSchema = z.object({
  lessonId: z.string().uuid(),
  pages: z.array(z.string().max(50_000)).min(1).max(2_000),
});

// Caches whatever text (real or OCR'd) a student's browser just extracted for a lesson's PDF, so
// the next student to click "Listen" gets it instantly instead of re-extracting (or re-OCRing).
// Every student on the lesson hears this text and it comes from a browser, so:
// - only people in the course can save it (being able to open a free preview isn't enough);
// - only the course owner or an admin can replace a current transcript. A learner can only fill
//   in a missing one, or one saved in an older format.
export async function saveLessonAudioTranscript(lessonId: string, pages: string[]): Promise<ActionResult> {
  try {
    const authenticatedUser = await requireAuthenticatedUserFromSession();

    const parsedInput = transcriptInputSchema.safeParse({ lessonId, pages });
    if (!parsedInput.success) return { success: false, error: 'Invalid transcript.' };

    const lessonRecord = await getLessonById(parsedInput.data.lessonId);
    if (!lessonRecord?.pdfStoragePath) return { success: false, error: 'Lesson not found.' };
    const moduleRecord = await getModuleById(lessonRecord.moduleId);
    const courseRecord = moduleRecord && (await getCourseById(moduleRecord.courseId));
    if (!courseRecord) return { success: false, error: 'Course not found.' };

    const canManageCourse = authenticatedUser.role === 'admin' || courseRecord.ownerId === authenticatedUser.userId;
    if (!canManageCourse && !(await isUserEnrolledInCourse(authenticatedUser.userId, courseRecord.id))) {
      return { success: false, error: 'Enroll in this course to access this lesson.' };
    }

    const storedTranscript: StoredTranscript = { formatVersion: TRANSCRIPT_FORMAT_VERSION, pages: parsedInput.data.pages };
    await db
      .insert(lessonAudioTranscripts)
      .values({ lessonId: lessonRecord.id, pages: storedTranscript })
      .onConflictDoUpdate({
        target: lessonAudioTranscripts.lessonId,
        set: { pages: storedTranscript },
        // Checked by the database in the same statement, so two saves at once can't get past it.
        // The oldest rows are bare arrays, where ->> gives NULL; those count as out of date too.
        setWhere: canManageCourse
          ? undefined
          : sql`${lessonAudioTranscripts.pages}->>'formatVersion' is distinct from ${String(TRANSCRIPT_FORMAT_VERSION)}`,
      });
    return { success: true, data: undefined };
  } catch (error) {
    if (error instanceof ApiError) return { success: false, error: error.message };
    throw error;
  }
}
