import type { Exercise, SubmitAnswerResponse } from '@omalingo/domain';

import { type Loc, pick } from '@/lib/localized';

/** Shared by lessons and mistakes review; R is the server's completion result. */
export type LessonState<R = unknown> =
  | { phase: 'answering'; index: number }
  | { phase: 'feedback'; index: number; feedback: SubmitAnswerResponse }
  | { phase: 'ready_to_complete' }
  | { phase: 'result'; result: R };

export type LessonAction<R = unknown> =
  | { type: 'answered'; feedback: SubmitAnswerResponse }
  | { type: 'next' }
  | { type: 'completed'; result: R };

/** Resume an attempt: jump to the first unanswered exercise (server remembers answers). */
export function initialLessonState<R>(exercises: readonly Exercise[]): LessonState<R> {
  const idx = exercises.findIndex((e) => !e.answered);
  return idx === -1 ? { phase: 'ready_to_complete' } : { phase: 'answering', index: idx };
}

export function lessonReducer<R>(exercises: readonly Exercise[]) {
  return (state: LessonState<R>, action: LessonAction<R>): LessonState<R> => {
    switch (action.type) {
      case 'answered':
        if (state.phase !== 'answering') return state;
        return { phase: 'feedback', index: state.index, feedback: action.feedback };
      case 'next': {
        if (state.phase !== 'feedback') return state;
        const nextIdx = exercises.findIndex((e, i) => i > state.index && !e.answered);
        return nextIdx === -1 ? { phase: 'ready_to_complete' } : { phase: 'answering', index: nextIdx };
      }
      case 'completed':
        return { phase: 'result', result: action.result };
      default:
        return state;
    }
  };
}

type Item = { id: string; text: Loc };
const items = (v: unknown): Item[] => (Array.isArray(v) ? (v as Item[]) : []);

/**
 * Human-readable correct answer for feedback: ids → visible texts in the interface language.
 * FIRST STEPS keys arrive only after answering (server returns them with the grade).
 */
export function displayCorrectAnswer(ex: Exercise, correct: unknown, uiLocale = 'ru', yesNo: [string, string] = ['true', 'false']): string {
  if (typeof correct === 'string') {
    if (ex.type === 'multiple_choice' || ex.type === 'listening_choice') {
      const options = (ex.prompt.options as { id: string; text: string }[] | undefined) ?? [];
      return options.find((o) => o.id === correct)?.text ?? correct;
    }
    return correct;
  }
  if (!correct || typeof correct !== 'object') return '';
  const c = correct as { option_id?: string; value?: boolean; token_ids?: string[]; pairs?: [string, string][]; model?: string };
  const txt = (list: Item[], id: string) => pick(list.find((o) => o.id === id)?.text, uiLocale) || id;
  if (typeof c.option_id === 'string') return txt(items(ex.prompt.options), c.option_id);
  if (typeof c.value === 'boolean') return c.value ? yesNo[0] : yesNo[1];
  if (Array.isArray(c.token_ids)) {
    const tokens = items(ex.prompt.tokens);
    return c.token_ids.map((id) => txt(tokens, id)).join(ex.type === 'word_builder' ? '' : ' ');
  }
  if (Array.isArray(c.pairs)) {
    const left = items(ex.prompt.left); const right = items(ex.prompt.right);
    return c.pairs.map(([l, r]) => `${txt(left, l)} — ${txt(right, r)}`).join('; ');
  }
  if (typeof c.model === 'string') return c.model;
  return '';
}
