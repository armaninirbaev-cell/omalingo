import type { AssessmentResult, StartAssessmentResponse } from '@omalingo/domain';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import i18n from '@/i18n';

import { AssessmentPlayer } from './AssessmentPlayer';

jest.mock('expo-router', () => ({ router: { back: jest.fn() } }));
jest.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: jest.fn() }) }));
jest.mock('@/ui/Screen', () => {
  const { View } = jest.requireActual('react-native');
  return { Screen: ({ children, footer }: { children: unknown; footer?: unknown }) => <View>{children as never}{footer as never}</View> };
});
jest.mock('@/lib/media', () => ({ signedMediaUrl: jest.fn(), playMedia: jest.fn(), stopMedia: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/speechRecognition', () => ({
  speechSupport: () => 'no_module', hasVoiceConsent: jest.fn(), recognizeOnce: jest.fn(), requestSpeechPermission: jest.fn(), setVoiceConsent: jest.fn(),
}));

const ATTEMPT = '00000000-0000-4000-8000-0000000000cc';
const result: AssessmentResult = {
  attempt_id: ATTEMPT, id: 'TEST-PREA1-MODULE-02', kind: 'module', module: 2, status: 'completed', result: 'pending_review',
  closed_correct: 1, closed_total: 1, closed_min_ratio: 0.8, open_total: 1, open_accepted: 0, open_pending: 1,
  listening_planned: 2, pending_skills: ['speaking', 'listening'], xp_awarded: 0,
  review: [
    { id: 'Q01', type: 'single_choice', prompt: { ru: 'Как сказать «привет»?' }, is_correct: true, correct: 'Hello', feedback: { ru: 'Ответ: Hello' } },
    { id: 'Q02', type: 'speaking', prompt: { ru: 'Поздоровайся.' }, review_status: 'pending', correct: 'Hello! My name is Sam.' },
  ],
};
const mockSubmit = jest.fn().mockResolvedValue({ saved: true, answered: 1, total: 2 });
const mockFinish = jest.fn().mockResolvedValue(result);
jest.mock('@/lib/api', () => ({
  api: {
    submitAssessmentAnswer: (...a: unknown[]) => mockSubmit(...a), finishAssessment: (...a: unknown[]) => mockFinish(...a), track: jest.fn(),
  },
}));

const data: StartAssessmentResponse = {
  attempt_id: ATTEMPT, status: 'in_progress', id: 'TEST-PREA1-MODULE-02', kind: 'module', module: 2,
  closed_min_ratio: 0.8, open_required: true, listening_planned: 2,
  questions: [
    { id: 'Q01', type: 'single_choice', answered: false, prompt: { instruction: { ru: 'Как сказать «привет»?' }, options: [{ id: '1', text: 'Hello' }, { id: '2', text: 'Bye' }] } },
    { id: 'Q02', type: 'speaking', answered: false, prompt: { instruction: { ru: 'Поздоровайся.' } } },
  ],
};

beforeAll(async () => { await i18n.changeLanguage('ru'); });

describe('AssessmentPlayer', () => {
  it('rules first, answers without feedback, then the server result with a review', async () => {
    await render(<AssessmentPlayer data={data} onAgain={jest.fn()} />);
    expect(screen.getByText('📝 Тест модуля 2')).toBeTruthy();
    expect(screen.getByText(/не меньше 80%/)).toBeTruthy();
    expect(screen.getByText(/Аудирование в этот тест пока не входит/)).toBeTruthy();
    expect(screen.getByText(/XP и монеты за него не начисляются/)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Начать тест' }));

    expect(screen.getByText('📝 Тест модуля 2 · Задание 1 из 2')).toBeTruthy();
    await fireEvent.press(screen.getByRole('radio', { name: 'Hello' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Ответить' }));
    await waitFor(() => expect(mockSubmit).toHaveBeenCalledWith(ATTEMPT, 'Q01', { option_id: '1' }));
    expect(screen.queryByText(/Верно/)).toBeNull(); // no feedback during the test

    // speaking without a microphone module → typed answer
    await screen.findByText('Поздоровайся.');
    await fireEvent.changeText(screen.getByLabelText('Напишите фразу'), 'Hi! I am Dana.');
    await fireEvent.press(screen.getByRole('button', { name: 'Ответить' }));
    await waitFor(() => expect(mockSubmit).toHaveBeenCalledWith(ATTEMPT, 'Q02', { mode: 'typed', text: 'Hi! I am Dana.' }));

    await fireEvent.press(await screen.findByRole('button', { name: 'Завершить' }));
    expect(await screen.findByText('Почти всё: ждём проверки ответа')).toBeTruthy();
    expect(screen.getByText('Верно 1 из 1 в заданиях с вариантами (нужно 80%).')).toBeTruthy();
    expect(screen.getByText(/Свободных ответов на проверке: 1/)).toBeTruthy();
    expect(screen.getByText('Говорение не подтверждено: ответ был набран текстом.')).toBeTruthy();
    expect(screen.getByText('⏳ На проверке')).toBeTruthy();
    expect(screen.getByText('Пример ответа: Hello! My name is Sam.')).toBeTruthy();
  });

  it('resumes at the first unanswered question', async () => {
    const resumed = { ...data, questions: [{ ...data.questions[0]!, answered: true }, data.questions[1]!] };
    await render(<AssessmentPlayer data={resumed} onAgain={jest.fn()} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Продолжить тест' }));
    expect(screen.getByText('Поздоровайся.')).toBeTruthy();
  });
});
