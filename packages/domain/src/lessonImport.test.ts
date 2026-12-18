import { describe, expect, it } from 'vitest';

import { LESSON_IMPORT_FORMAT, validateLessonImport } from './lessonImport';

const mc = { type: 'multiple_choice', skill: 'vocabulary', prompt: { question: 'Как сказать «Привет»?', options: [{ id: 'a', text: 'Hello' }, { id: 'b', text: 'Bye' }] }, answers: ['a'], explanation: 'Hello — привет.' };
const listen = { type: 'listening_choice', skill: 'listening', prompt: { question: 'Послушайте', audio_text: 'Good night', audio_lang: 'en-US', options: [{ id: 'a', text: 'Спокойной ночи' }, { id: 'b', text: 'Доброе утро' }] }, answers: ['a'] };
const order = { type: 'word_order', skill: 'grammar', prompt: { question: 'Соберите', tokens: ['is', 'My', 'name', 'Tom'] }, answers: ['My name is Tom'] };
const text = { type: 'text_input', skill: 'writing', prompt: { question: 'Переведите «Привет»' }, answers: ['Hello', 'Hi'], hint: 'H…' };
const file = (exercises: unknown[], extra: Record<string, unknown> = {}) =>
  JSON.stringify({ format: LESSON_IMPORT_FORMAT, lessons: [{ title: 'Hello!', objective: 'Поздороваться', exercises, ...extra }] });

describe('validateLessonImport', () => {
  it('accepts a valid file and fills defaults', () => {
    const r = validateLessonImport(file([mc, listen, order, text]));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.exerciseCount).toBe(4);
    expect(r.lessons[0]!.exercises[0]).toMatchObject({ hint: null, explanation: 'Hello — привет.' });
  });

  it('rejects text that is not JSON', () => {
    const r = validateLessonImport('Вот ваш урок: {');
    expect(r).toEqual({ ok: false, errors: [expect.stringMatching(/JSON/)] });
  });

  it('points to lesson and exercise numbers', () => {
    const r = validateLessonImport(file([mc, listen, { ...mc, answers: ['z'] }]));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors[0]).toMatch(/урок 1 → задание 3: правильный ответ «z»/);
  });

  it('checks word order answers use exactly the given words', () => {
    const r = validateLessonImport(file([mc, listen, { ...order, answers: ['My name is Anna'] }]));
    expect(!r.ok && r.errors[0]).toMatch(/задание 3: ответ «My name is Anna»/);
  });

  it('rejects unsupported types, rewards in the file and too few exercises', () => {
    expect(validateLessonImport(file([mc, listen, { ...text, type: 'speaking' }])).ok).toBe(false);
    expect(validateLessonImport(file([mc, listen, text], { xp_reward: 999 })).ok).toBe(false);
    const few = validateLessonImport(file([mc, listen]));
    expect(!few.ok && few.errors[0]).toMatch(/урок 1 → exercises/);
  });

  it('validates the prompt shape per type', () => {
    const r = validateLessonImport(file([mc, listen, { ...listen, prompt: { question: 'x', options: listen.prompt.options } }]));
    expect(!r.ok && r.errors.join('\n')).toMatch(/задание 3 → prompt\.audio_text/);
  });

  it('rejects a wrong format marker', () => {
    expect(validateLessonImport(JSON.stringify({ format: 'v0', lessons: [] })).ok).toBe(false);
  });
});
