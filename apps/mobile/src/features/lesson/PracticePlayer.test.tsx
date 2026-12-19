import type { Exercise } from '@omalingo/domain';
import { fireEvent, render, screen } from '@testing-library/react-native';

import AsyncStorage from '@react-native-async-storage/async-storage';
import { createAudioPlayer } from 'expo-audio';

import i18n from '@/i18n';
import { resetFeedbackPrefsForTests, setFeedbackPrefs } from '@/lib/feedbackPrefs';
import { releaseSfx } from '@/lib/sfx';
import { AppText } from '@/ui/AppText';

import { PracticePlayer } from './PracticePlayer';

jest.mock('expo-router', () => ({ router: { back: jest.fn() } }));
// Layout shell is irrelevant here (safe areas/keyboard); render children + footer plainly.
jest.mock('@/ui/Screen', () => {
  const { View } = jest.requireActual('react-native');
  return { Screen: ({ children, footer }: { children: unknown; footer?: unknown }) => <View>{children as never}{footer as never}</View> };
});
jest.mock('@/lib/api', () => ({ api: { track: jest.fn().mockResolvedValue(undefined) } }));

beforeAll(async () => { await i18n.changeLanguage('ru'); });

const ex = (id: string, text: string): Exercise => ({
  id, type: 'multiple_choice', skill: 'vocabulary', hint: null, answered: false, is_correct: null,
  prompt: { question: `Q${id}`, options: [{ id: 'a', text }, { id: 'b', text: `not ${text}` }] },
});

describe('PracticePlayer', () => {
  it('plays the answer sound only after the server verdict and only when sounds are on (D45)', async () => {
    await AsyncStorage.clear(); resetFeedbackPrefsForTests(); releaseSfx();
    const created = createAudioPlayer as jest.Mock; created.mockClear();
    await setFeedbackPrefs({ sounds: true });
    const submit = jest.fn().mockResolvedValueOnce({ is_correct: true, correct_answer: 'a', explanation: null });
    await render(
      <PracticePlayer<{ score: number }>
        title="Test" intro="Intro" exercises={[ex('1', 'Hello')]}
        submit={submit} complete={jest.fn()} renderResult={() => null}
      />,
    );
    expect(created).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('radio', { name: 'Hello' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Проверить' }));
    expect(await screen.findByText('✓ Верно!')).toBeTruthy();
    expect(created).toHaveBeenCalledTimes(1);
    await setFeedbackPrefs({ sounds: false });
  });

  it('plays exercises with server feedback and shows the result once', async () => {
    const submit = jest.fn()
      .mockResolvedValueOnce({ is_correct: false, correct_answer: 'a', explanation: 'Hello = привет' })
      .mockResolvedValueOnce({ is_correct: true, correct_answer: 'a', explanation: null });
    const complete = jest.fn().mockResolvedValue({ score: 2 });
    const onCompleted = jest.fn();
    await render(
      <PracticePlayer<{ score: number }>
        title="Test" intro="Intro" exercises={[ex('1', 'Hello'), ex('2', 'Bye')]}
        submit={submit} complete={complete} onCompleted={onCompleted}
        renderResult={(r) => <AppText>RESULT {r.score}</AppText>}
      />,
    );
    await fireEvent.press(screen.getByRole('radio', { name: 'Hello' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Проверить' }));
    expect(submit).toHaveBeenCalledWith('1', { choice: 'a' });
    expect(await screen.findByText('✕ Неверно')).toBeTruthy();
    expect(screen.getByText('Правильный ответ: Hello')).toBeTruthy();
    expect(screen.getByText('Hello = привет')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Далее' }));

    await fireEvent.press(screen.getByRole('radio', { name: 'Bye' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Проверить' }));
    expect(await screen.findByText('✓ Верно!')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Далее' }));

    await fireEvent.press(screen.getByRole('button', { name: 'Завершить' }));
    expect(await screen.findByText('RESULT 2')).toBeTruthy();
    expect(complete).toHaveBeenCalledTimes(1);
    expect(onCompleted).toHaveBeenCalledWith({ score: 2 });
  });

  it('shows an error and allows retry when the server fails', async () => {
    const submit = jest.fn().mockRejectedValueOnce(new Error('TypeError: Network request failed'))
      .mockResolvedValueOnce({ is_correct: true, correct_answer: 'a', explanation: null });
    await render(
      <PracticePlayer title="T" intro="I" exercises={[ex('1', 'Hello')]} submit={submit} complete={jest.fn()} renderResult={() => null} />,
    );
    await fireEvent.press(screen.getByRole('radio', { name: 'Hello' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Проверить' }));
    expect(await screen.findByText('Нет соединения с сервером. Проверьте интернет.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Проверить' }));
    expect(await screen.findByText('✓ Верно!')).toBeTruthy();
  });
});
