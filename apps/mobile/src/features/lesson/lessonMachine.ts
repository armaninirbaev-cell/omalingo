import type { CompleteLessonResponse, Exercise, SubmitAnswerResponse } from '@omalingo/domain';

export type LessonState =
  | { phase: 'answering'; index: number }
  | { phase: 'feedback'; index: number; feedback: SubmitAnswerResponse }
  | { phase: 'ready_to_complete' }
  | { phase: 'result'; result: CompleteLessonResponse };

export type LessonAction =
  | { type: 'answered'; feedback: SubmitAnswerResponse }
  | { type: 'next' }
  | { type: 'completed'; result: CompleteLessonResponse };

/** Resume an attempt: jump to the first unanswered exercise (server remembers answers). */
export function initialLessonState(exercises: readonly Exercise[]): LessonState {
  const idx = exercises.findIndex((e) => !e.answered);
  return idx === -1 ? { phase: 'ready_to_complete' } : { phase: 'answering', index: idx };
}

export function lessonReducer(exercises: readonly Exercise[]) {
  return (state: LessonState, action: LessonAction): LessonState => {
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

/** Human-readable correct answer for feedback (choice id → option text, tokens → sentence). */
export function displayCorrectAnswer(ex: Exercise, correct: unknown): string {
  if (typeof correct !== 'string') return '';
  if (ex.type === 'multiple_choice' || ex.type === 'listening_choice') {
    const options = (ex.prompt.options as { id: string; text: string }[] | undefined) ?? [];
    return options.find((o) => o.id === correct)?.text ?? correct;
  }
  return correct;
}
