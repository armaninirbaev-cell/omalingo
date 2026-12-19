import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import Tutor from '@/app/(tabs)/tutor';
import i18n from '@/i18n';
import { api } from '@/lib/api';

const LESSON = '00000000-0000-4000-8000-000000000009';
let mockParams: Record<string, string | undefined> = {};
jest.mock('expo-router', () => ({ router: { setParams: jest.fn(), back: jest.fn() }, useLocalSearchParams: () => mockParams }));
jest.mock('@/ui/Screen', () => {
  const { View } = jest.requireActual('react-native');
  return { Screen: ({ children, footer }: { children: unknown; footer?: unknown }) => <View>{children as never}{footer as never}</View> };
});
jest.mock('@/lib/queries', () => ({ useHome: () => ({ data: { profile: { active_language: 'en' } } }) }));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/api', () => ({ api: { askTutor: jest.fn(), track: jest.fn().mockResolvedValue(undefined) } }));
const ask = api.askTutor as jest.Mock;

beforeAll(async () => { await i18n.changeLanguage('ru'); });
beforeEach(() => { ask.mockReset(); mockParams = {}; });

describe('Omarito tutor', () => {
  it('opened from a lesson: shows the topic and sends only the lesson id (server loads the lesson)', async () => {
    mockParams = { lessonId: LESSON, lessonTitle: 'My name' };
    ask.mockResolvedValue({ status: 'ok', reply: '[ТЕСТОВЫЙ РЕЖИМ] Тема урока: My name.', is_test_mode: true, lesson_title: 'My name' });
    await render(<Tutor />);
    expect(screen.getByText('📘 Тема урока: My name')).toBeTruthy();
    expect(screen.getByText('Спросите про слова или правило этого урока.')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Например: чем отличается Hi от Hello?'), 'Как сказать моё имя?');
    await fireEvent.press(screen.getByRole('button', { name: 'Отправить' }));
    await waitFor(() => expect(ask).toHaveBeenCalledWith({ message: 'Как сказать моё имя?', language: 'en', mode: 'lesson', lesson_id: LESSON, history: [] }));
    expect(await screen.findByText('[ТЕСТОВЫЙ РЕЖИМ] Тема урока: My name.')).toBeTruthy();
    expect(screen.getByText('Тестовый режим: ответы сформированы шаблоном, а не настоящим ИИ.')).toBeTruthy();
  });

  it('"No topic" returns to general questions; during a test Omarito is honestly paused', async () => {
    mockParams = { lessonId: LESSON, lessonTitle: 'My name' };
    ask.mockResolvedValue({ status: 'unavailable', is_test_mode: false, reason: 'assessment_in_progress' });
    await render(<Tutor />);
    await fireEvent.press(screen.getByRole('button', { name: 'Без темы' }));
    expect(screen.queryByText('📘 Тема урока: My name')).toBeNull();
    await fireEvent.changeText(screen.getByLabelText('Например: чем отличается Hi от Hello?'), 'answer?');
    await fireEvent.press(screen.getByRole('button', { name: 'Отправить' }));
    await waitFor(() => expect(ask).toHaveBeenCalledWith(expect.objectContaining({ mode: 'explain' })));
    expect(ask.mock.calls[0][0]).not.toHaveProperty('lesson_id');
    expect(await screen.findByText('Во время теста Omarito не подсказывает. Завершите тест, и он снова поможет.')).toBeTruthy();
  });
});
