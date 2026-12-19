/**
 * Lesson import file (format "omalingo.lessons.v1").
 * Lessons are authored outside the app (e.g. with an AI assistant), validated here,
 * then saved by the `import_lessons` RPC as DRAFTS. Nothing reaches learners until a reviewer publishes.
 */
import { z } from 'zod';

import { SKILLS, SUPPORTED_EXERCISE_TYPES, type ExerciseType } from './constants';
import { normalizeAnswer } from './rules';
import { promptSchemaByType } from './schemas';

export const LESSON_IMPORT_FORMAT = 'omalingo.lessons.v1';
export const LESSON_SOURCES = ['ai_generated', 'manual'] as const;
export type LessonSource = (typeof LESSON_SOURCES)[number];
export const MAX_IMPORT_LESSONS = 50;

const importExercise = z.strictObject({
  type: z.enum(SUPPORTED_EXERCISE_TYPES as [ExerciseType, ...ExerciseType[]]),
  skill: z.enum(SKILLS),
  prompt: z.record(z.string(), z.unknown()),
  answers: z.array(z.string().trim().min(1).max(300)).min(1).max(10),
  hint: z.string().trim().max(300).optional(),
  explanation: z.string().trim().max(500).optional(),
});

// Rewards are not part of the file: economy numbers stay with the owner (defaults of lesson_versions apply).
const importLesson = z.strictObject({
  title: z.string().trim().min(2).max(120),
  objective: z.string().trim().min(1).max(400),
  exercises: z.array(importExercise).min(3).max(20),
});

export const lessonImportFile = z.strictObject({
  format: z.literal(LESSON_IMPORT_FORMAT),
  lessons: z.array(importLesson).min(1).max(MAX_IMPORT_LESSONS),
});

export type ImportExercise = z.infer<typeof importExercise>;
export type ImportLesson = z.infer<typeof importLesson>;
export type LessonImportFile = z.infer<typeof lessonImportFile>;

/** Normalised lesson ready for the RPC: defaults filled, prompts validated per type. */
export interface ValidatedLesson {
  title: string;
  objective: string;
  exercises: Array<{ type: ExerciseType; skill: string; prompt: Record<string, unknown>; answers: string[]; hint: string | null; explanation: string | null }>;
}

export type LessonImportResult =
  | { ok: true; lessons: ValidatedLesson[]; exerciseCount: number }
  | { ok: false; errors: string[] };

function where(path: ReadonlyArray<PropertyKey>): string {
  const parts: string[] = [];
  for (let i = 0; i < path.length; i++) {
    const p = path[i];
    if (p === 'lessons' && typeof path[i + 1] === 'number') { parts.push(`урок ${(path[++i] as number) + 1}`); continue; }
    if (p === 'exercises' && typeof path[i + 1] === 'number') { parts.push(`задание ${(path[++i] as number) + 1}`); continue; }
    parts.push(String(p));
  }
  return parts.join(' → ') || 'файл';
}

/** Validates the raw file text. Errors are in Russian and point to lesson/exercise numbers (1-based). */
export function validateLessonImport(raw: string): LessonImportResult {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { ok: false, errors: ['Файл не является корректным JSON. Попросите ИИ выдать только JSON без пояснений.'] };
  }
  const parsed = lessonImportFile.safeParse(json);
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.slice(0, 30).map((i) => `${where(i.path)}: ${i.message}`) };
  }

  const errors: string[] = [];
  const lessons: ValidatedLesson[] = [];
  let exerciseCount = 0;
  parsed.data.lessons.forEach((lesson, li) => {
    const exercises: ValidatedLesson['exercises'] = [];
    lesson.exercises.forEach((ex, ei) => {
      const at = `урок ${li + 1} → задание ${ei + 1}`;
      const p = promptSchemaByType[ex.type].safeParse(ex.prompt);
      if (!p.success) {
        for (const i of p.error.issues) errors.push(`${at} → prompt${i.path.length ? '.' + i.path.join('.') : ''}: ${i.message}`);
        return;
      }
      const prompt = p.data as Record<string, unknown>;
      if (ex.type === 'multiple_choice' || ex.type === 'listening_choice') {
        const ids = (prompt.options as Array<{ id: string }>).map((o) => o.id);
        if (new Set(ids).size !== ids.length) errors.push(`${at}: id вариантов ответа должны быть разными`);
        for (const a of ex.answers) if (!ids.includes(a)) errors.push(`${at}: правильный ответ «${a}» должен быть id одного из вариантов (${ids.join(', ')})`);
      }
      if (ex.type === 'word_order') {
        const tokens = (prompt.tokens as string[]).slice().sort().join(' ');
        for (const a of ex.answers) {
          if (a.split(/\s+/).slice().sort().join(' ') !== tokens) errors.push(`${at}: ответ «${a}» должен состоять ровно из слов ${JSON.stringify(prompt.tokens)}`);
        }
      }
      if (ex.type === 'speaking') {
        const target = normalizeAnswer(prompt.target_text as string);
        if (!ex.answers.some((a) => normalizeAnswer(a) === target)) errors.push(`${at}: среди правильных ответов должна быть сама фраза «${prompt.target_text as string}»`);
      }
      exercises.push({ type: ex.type, skill: ex.skill, prompt, answers: ex.answers, hint: ex.hint || null, explanation: ex.explanation || null });
    });
    exerciseCount += exercises.length;
    lessons.push({ title: lesson.title, objective: lesson.objective, exercises });
  });
  if (errors.length) return { ok: false, errors: errors.slice(0, 30) };
  return { ok: true, lessons, exerciseCount };
}
