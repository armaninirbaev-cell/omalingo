import { describe, expect, it } from 'vitest';

import { buildExercise, type ExerciseFormInput, toForm } from './exerciseForm';

const base: ExerciseFormInput = {
  type: 'multiple_choice', skill: 'vocabulary', question: 'Как сказать «Привет»?', options: 'a|Hello\nb|Goodbye',
  tokens: '', audioText: '', audioLang: '', targetText: '', placeholder: '', hint: '', answers: 'a', explanation: 'Hello = привет',
};

describe('buildExercise', () => {
  it('builds a valid multiple choice exercise', () => {
    const r = buildExercise(base);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.prompt).toEqual({ question: 'Как сказать «Привет»?', options: [{ id: 'a', text: 'Hello' }, { id: 'b', text: 'Goodbye' }] });
  });
  it('rejects an answer that is not an option id', () => {
    const r = buildExercise({ ...base, answers: 'Hello' });
    expect(r.ok).toBe(false);
  });
  it('rejects word order answers that do not use the tokens', () => {
    const r = buildExercise({ ...base, type: 'word_order', tokens: 'is Tom name My', answers: 'My name is Bob' });
    expect(r.ok).toBe(false);
    const ok = buildExercise({ ...base, type: 'word_order', tokens: 'is Tom name My', answers: 'My name is Tom' });
    expect(ok.ok).toBe(true);
  });
  it('requires audio text for listening', () => {
    expect(buildExercise({ ...base, type: 'listening_choice', skill: 'listening' }).ok).toBe(false);
    expect(buildExercise({ ...base, type: 'listening_choice', skill: 'listening', audioText: 'Hello', audioLang: 'en-US' }).ok).toBe(true);
  });
  it('builds speaking exercises whose answers include the target phrase', () => {
    const say = { ...base, type: 'speaking', skill: 'speaking', question: 'Скажите вслух', targetText: 'Nice to meet you', audioLang: 'en-GB' };
    expect(buildExercise({ ...say, targetText: '' }).ok).toBe(false);
    expect(buildExercise({ ...say, answers: 'Hello' }).ok).toBe(false);
    const r = buildExercise({ ...say, answers: 'nice to meet you!\nNice to meet you too' });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.prompt).toEqual({ question: 'Скажите вслух', target_text: 'Nice to meet you', speech_lang: 'en-GB' });
      const f = toForm({ type: r.value.type, skill: r.value.skill, prompt: r.value.prompt, hint: r.value.hint }, r.value.acceptedAnswers, r.value.explanation);
      expect(buildExercise(f)).toEqual(r);
    }
  });
  it('round-trips through toForm', () => {
    const r = buildExercise(base);
    if (!r.ok) throw new Error('expected ok');
    const f = toForm({ type: r.value.type, skill: r.value.skill, prompt: r.value.prompt, hint: r.value.hint }, r.value.acceptedAnswers, r.value.explanation);
    expect(buildExercise(f)).toEqual(r);
  });
});
