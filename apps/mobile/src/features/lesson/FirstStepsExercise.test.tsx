import type { Exercise } from '@omalingo/domain';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import i18n from '@/i18n';

import { ExerciseView } from './ExerciseView';
import { displayCorrectAnswer } from './lessonMachine';

jest.mock('@/lib/media', () => ({ playMedia: jest.fn().mockResolvedValue(undefined), stopMedia: jest.fn(), signedMediaUrl: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));

const base = { id: '00000000-0000-4000-8000-000000000009', hint: null, answered: false, is_correct: null } as const;
const ins = (ru: string, kk = `kk:${ru}`) => ({ ru, kk });

// Real L09 DTO shapes (private.exercise_dto): localized instruction, ids, no answers.
const L09 = {
  match: { ...base, type: 'match', skill: 'vocabulary', prompt: {
    instruction: ins('Найди пары.', 'Жұптарын тап.'),
    left: [{ id: 'l0', text: 'name' }, { id: 'l1', text: 'my name is' }],
    right: [{ id: 'r1', text: { ru: 'меня зовут', kk: 'менің есімім' } }, { id: 'r0', text: { ru: 'имя', kk: 'есім' } }],
  } },
  fill: { ...base, type: 'fill_gap', skill: 'grammar', prompt: {
    instruction: ins('Выбери пропущенное слово.'), sentence: 'My ___ is Omar.',
    options: [{ id: '1', text: 'you' }, { id: '3', text: 'name' }],
  } },
  listen: { ...base, type: 'single_choice', skill: 'listening', prompt: {
    instruction: ins('Прослушай и выбери услышанное.'), options: [{ id: '1', text: 'my name is' }, { id: '4', text: "what's your name?" }],
  }, media: [{ id: 'AUD-PREA1-09-01', kind: 'audio', path: 'first-steps/v1/audio/AUD-PREA1-09-01.mp3', synthetic: true, approved: false }] },
  tf: { ...base, type: 'true_false', skill: 'reading', prompt: { instruction: ins('Верно ли соответствие?'), statement: { ru: 'name = имя', kk: 'name = есім' } } },
  order: { ...base, type: 'order', skill: 'grammar', prompt: {
    instruction: ins('Собери: Меня зовут Омар.'),
    tokens: [{ id: 't0', text: 'My' }, { id: 't3', text: 'Omar.' }, { id: 't1', text: 'name' }, { id: 't2', text: 'is' }],
  } },
  writing: { ...base, type: 'writing', skill: 'writing', prompt: { instruction: ins('Представься.'), max_chars: 120 } },
  speaking: { ...base, type: 'speaking', skill: 'speaking', prompt: { instruction: ins('Ответь на What’s your name?'), max_seconds: 25, text_fallback: true } },
} satisfies Record<string, Exercise>;

beforeEach(async () => { await i18n.changeLanguage('ru'); });

describe('FIRST STEPS exercises', () => {
  it('match: pairs left → right by tapping and submits id pairs', async () => {
    const onSubmit = jest.fn();
    await render(<ExerciseView exercise={L09.match} locked={false} submitting={false} onSubmit={onSubmit} />);
    expect(screen.getByText('Найди пары.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'name' }));
    await fireEvent.press(screen.getByRole('button', { name: 'имя' }));
    await fireEvent.press(screen.getByRole('button', { name: 'my name is' }));
    await fireEvent.press(screen.getByRole('button', { name: 'меня зовут' }));
    expect(screen.getByText('Пары: 2 из 2')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Проверить' }));
    expect(onSubmit).toHaveBeenCalledWith({ pairs: [['l0', 'r0'], ['l1', 'r1']] });
  });

  it('fill gap: shows the sentence with the chosen word and submits option_id', async () => {
    const onSubmit = jest.fn();
    await render(<ExerciseView exercise={L09.fill} locked={false} submitting={false} onSubmit={onSubmit} />);
    expect(screen.getByText('My ___ is Omar.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('radio', { name: 'name' }));
    expect(screen.getByText('My name is Omar.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Проверить' }));
    expect(onSubmit).toHaveBeenCalledWith({ option_id: '3' });
  });

  it('listening: plays private synthetic audio (labelled) or reveals the text as practice only', async () => {
    const { playMedia } = jest.requireMock('@/lib/media');
    const reveal = jest.fn().mockResolvedValue("what's your name?");
    await render(<ExerciseView exercise={L09.listen} locked={false} submitting={false} onSubmit={jest.fn()} reveal={reveal} />);
    expect(screen.getByText(/Синтетический голос/)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: '🔊 Прослушать' }));
    expect(playMedia).toHaveBeenCalledWith('first-steps/v1/audio/AUD-PREA1-09-01.mp3', 1);
    await fireEvent.press(screen.getByRole('button', { name: 'Не могу слушать — показать текст' }));
    await waitFor(() => expect(screen.getByText("Текст: what's your name?")).toBeTruthy());
    expect(screen.getByText(/засчитывается как практика/)).toBeTruthy();
    expect(reveal).toHaveBeenCalledTimes(1);
  });

  it('listening without audio says so and still offers the text', async () => {
    await render(<ExerciseView exercise={{ ...L09.listen, media: [] }} locked={false} submitting={false} onSubmit={jest.fn()} reveal={jest.fn()} />);
    expect(screen.getByText('Аудио для этого задания пока нет.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Не могу слушать — показать текст' })).toBeTruthy();
  });

  it('true/false, order and writing submit the server wire format', async () => {
    const onSubmit = jest.fn();
    const v1 = await render(<ExerciseView exercise={L09.tf} locked={false} submitting={false} onSubmit={onSubmit} />);
    await fireEvent.press(screen.getByRole('radio', { name: '✓ Верно' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Проверить' }));
    expect(onSubmit).toHaveBeenLastCalledWith({ value: true });
    await v1.unmount();

    const v2 = await render(<ExerciseView exercise={L09.order} locked={false} submitting={false} onSubmit={onSubmit} />);
    for (const w of ['My', 'name', 'is', 'Omar.']) await fireEvent.press(screen.getByRole('button', { name: w }));
    await fireEvent.press(screen.getByRole('button', { name: 'Проверить' }));
    expect(onSubmit).toHaveBeenLastCalledWith({ token_ids: ['t0', 't1', 't2', 't3'] });
    await v2.unmount();

    await render(<ExerciseView exercise={L09.writing} locked={false} submitting={false} onSubmit={onSubmit} />);
    await fireEvent.changeText(screen.getByLabelText('Ваш ответ по-английски'), ' My name is Aigerim. ');
    await fireEvent.press(screen.getByRole('button', { name: 'Проверить' }));
    expect(onSubmit).toHaveBeenLastCalledWith({ text: 'My name is Aigerim.' });
  });

  it('open speaking has no phrase to read and keeps the typed fallback', async () => {
    const onSubmit = jest.fn();
    await render(<ExerciseView exercise={L09.speaking} locked={false} submitting={false} onSubmit={onSubmit} />);
    expect(screen.getByText('Ответьте вслух по-английски.')).toBeTruthy();
    // Under Jest the speech module is absent → typed mode, clearly labelled.
    await fireEvent.changeText(screen.getByLabelText('Напишите фразу'), "I'm Aigerim");
    await fireEvent.press(screen.getByRole('button', { name: 'Проверить' }));
    expect(onSubmit).toHaveBeenCalledWith({ mode: 'typed', text: "I'm Aigerim" });
  });

  it('Kazakh interface shows Kazakh instructions and translations', async () => {
    await i18n.changeLanguage('kk');
    await render(<ExerciseView exercise={L09.match} locked={false} submitting={false} onSubmit={jest.fn()} />);
    expect(screen.getByText('Жұптарын тап.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'есім' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Тексеру' })).toBeTruthy();
  });

  it('feedback shows the correct answer as visible words', () => {
    expect(displayCorrectAnswer(L09.match, { pairs: [['l0', 'r0'], ['l1', 'r1']] }, 'ru')).toBe('name — имя; my name is — меня зовут');
    expect(displayCorrectAnswer(L09.match, { pairs: [['l0', 'r0']] }, 'kk')).toBe('name — есім');
    expect(displayCorrectAnswer(L09.order, { token_ids: ['t0', 't1', 't2', 't3'] })).toBe('My name is Omar.');
    expect(displayCorrectAnswer(L09.fill, { option_id: '3' })).toBe('name');
    expect(displayCorrectAnswer(L09.tf, { value: false }, 'ru', ['Верно', 'Неверно'])).toBe('Неверно');
    expect(displayCorrectAnswer(L09.writing, { model: 'My name is Alex.' })).toBe('My name is Alex.');
  });
});
