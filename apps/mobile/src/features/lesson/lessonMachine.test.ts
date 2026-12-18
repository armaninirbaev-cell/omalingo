import type { Exercise } from '@omalingo/domain';

import { displayCorrectAnswer, initialLessonState, lessonReducer } from './lessonMachine';

const ex = (id: string, answered = false): Exercise => ({
  id, type: 'multiple_choice', skill: 'vocabulary', hint: null, answered, is_correct: answered ? true : null,
  prompt: { question: 'q', options: [{ id: 'a', text: 'Hello' }, { id: 'b', text: 'Bye' }] },
});

describe('lesson state machine', () => {
  it('starts at the first unanswered exercise (resume after restart)', () => {
    expect(initialLessonState([ex('1', true), ex('2'), ex('3')])).toEqual({ phase: 'answering', index: 1 });
    expect(initialLessonState([ex('1', true)])).toEqual({ phase: 'ready_to_complete' });
  });

  it('answer → feedback → next → … → ready_to_complete', () => {
    const list = [ex('1'), ex('2')];
    const r = lessonReducer(list);
    let s = initialLessonState(list);
    s = r(s, { type: 'answered', feedback: { is_correct: true, correct_answer: 'a', explanation: null } });
    expect(s.phase).toBe('feedback');
    s = r(s, { type: 'next' });
    expect(s).toEqual({ phase: 'answering', index: 1 });
    s = r(s, { type: 'answered', feedback: { is_correct: false, correct_answer: 'a', explanation: 'x' } });
    s = r(s, { type: 'next' });
    expect(s).toEqual({ phase: 'ready_to_complete' });
  });

  it('ignores out-of-order actions', () => {
    const list = [ex('1')];
    const r = lessonReducer(list);
    const s = initialLessonState(list);
    expect(r(s, { type: 'next' })).toBe(s);
  });

  it('shows option text for choice answers', () => {
    expect(displayCorrectAnswer(ex('1'), 'a')).toBe('Hello');
    expect(displayCorrectAnswer({ ...ex('1'), type: 'text_input', prompt: { question: 'q' } }, 'I am Anna')).toBe('I am Anna');
  });
});
