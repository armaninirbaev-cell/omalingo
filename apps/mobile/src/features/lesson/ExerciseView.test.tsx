import i18n from '@/i18n';

import type { Exercise } from '@omalingo/domain';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { setAudioModeAsync } from 'expo-audio';
import * as Speech from 'expo-speech';


import { ExerciseView } from './ExerciseView';

beforeAll(async () => { await i18n.changeLanguage('ru'); });

const base = { id: '00000000-0000-4000-8000-000000000001', skill: 'vocabulary' as const, hint: null, answered: false, is_correct: null };

describe('ExerciseView', () => {
  it('multiple choice: check disabled until an option is chosen, then submits the choice id', async () => {
    const onSubmit = jest.fn();
    const ex: Exercise = { ...base, type: 'multiple_choice', prompt: { question: 'Как сказать «Привет»?', options: [{ id: 'a', text: 'Hello' }, { id: 'b', text: 'Goodbye' }] } };
    await render(<ExerciseView exercise={ex} locked={false} submitting={false} onSubmit={onSubmit} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Проверить' }));
    expect(onSubmit).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('radio', { name: 'Hello' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Проверить' }));
    expect(onSubmit).toHaveBeenCalledWith({ choice: 'a' });
  });

  it('word order: builds the sentence from tapped tokens', async () => {
    const onSubmit = jest.fn();
    const ex: Exercise = { ...base, type: 'word_order', prompt: { question: 'Соберите', tokens: ['is', 'Tom', 'name', 'My'] } };
    await render(<ExerciseView exercise={ex} locked={false} submitting={false} onSubmit={onSubmit} />);
    for (const w of ['My', 'name', 'is', 'Tom']) await fireEvent.press(screen.getByRole('button', { name: w }));
    await fireEvent.press(screen.getByRole('button', { name: 'Проверить' }));
    expect(onSubmit).toHaveBeenCalledWith({ tokens: ['My', 'name', 'is', 'Tom'] });
  });

  it('text input: trims and submits text', async () => {
    const onSubmit = jest.fn();
    const ex: Exercise = { ...base, type: 'text_input', prompt: { question: 'Переведите: «Привет!»' } };
    await render(<ExerciseView exercise={ex} locked={false} submitting={false} onSubmit={onSubmit} />);
    await fireEvent.changeText(screen.getByLabelText('Введите ответ'), '  Hello ');
    await fireEvent.press(screen.getByRole('button', { name: 'Проверить' }));
    expect(onSubmit).toHaveBeenCalledWith({ text: 'Hello' });
  });

  it('listening: transcript is available as an accessible alternative', async () => {
    const ex: Exercise = { ...base, type: 'listening_choice', skill: 'listening', prompt: { question: 'Послушайте', audio_text: 'Good morning', audio_lang: 'en-US', options: [{ id: 'a', text: 'Доброе утро' }, { id: 'b', text: 'Ночь' }] } };
    await render(<ExerciseView exercise={ex} locked={false} submitting={false} onSubmit={jest.fn()} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Показать текст' }));
    expect(screen.getByText('Текст: Good morning')).toBeTruthy();
  });

  it('listening: plays even with the iPhone silent switch on (playback audio mode), never asks for the mic', async () => {
    const speak = jest.spyOn(Speech, 'speak').mockImplementation(() => undefined);
    const ex: Exercise = { ...base, type: 'listening_choice', skill: 'listening', prompt: { question: 'Послушайте', audio_text: 'Good morning', audio_lang: 'en-US', options: [{ id: 'a', text: 'Доброе утро' }, { id: 'b', text: 'Ночь' }] } };
    await render(<ExerciseView exercise={ex} locked={false} submitting={false} onSubmit={jest.fn()} />);
    await fireEvent.press(screen.getByRole('button', { name: /Прослушать/ }));
    await waitFor(() => expect(speak).toHaveBeenCalledWith('Good morning', expect.objectContaining({ language: 'en-US' })));
    expect(setAudioModeAsync).toHaveBeenCalledWith(expect.objectContaining({ playsInSilentMode: true, allowsRecording: false }));
    speak.mockClear();
    await fireEvent.press(screen.getByRole('button', { name: /Медленнее/ }));
    await waitFor(() => expect(speak).toHaveBeenCalledTimes(2));
    expect(speak.mock.calls.map((c) => c[0])).toEqual(['Good', 'morning']);
  });

  it('unsupported type (speaking) shows an honest message instead of a fake exercise', async () => {
    const ex: Exercise = { ...base, type: 'speaking', skill: 'speaking', prompt: { question: 'Say', target_text: 'Hello' } };
    await render(<ExerciseView exercise={ex} locked={false} submitting={false} onSubmit={jest.fn()} />);
    expect(screen.getByText('Этот тип задания пока недоступен.')).toBeTruthy();
  });

  it('hides the check button while feedback is shown', async () => {
    const ex: Exercise = { ...base, type: 'text_input', prompt: { question: 'Q' } };
    await render(<ExerciseView exercise={ex} locked submitting={false} onSubmit={jest.fn()} />);
    expect(screen.queryByRole('button', { name: 'Проверить' })).toBeNull();
  });
});
