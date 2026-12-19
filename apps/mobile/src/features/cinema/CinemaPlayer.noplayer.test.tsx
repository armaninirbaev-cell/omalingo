import type { StartVideoResponse } from '@omalingo/domain';
import { fireEvent, render, screen } from '@testing-library/react-native';

import i18n from '@/i18n';

import { CinemaPlayer } from './CinemaPlayer';

const mockVideoModule = jest.fn();

jest.mock('expo-router', () => ({ router: { back: jest.fn() } }));
jest.mock('@/ui/Screen', () => {
  const { View } = jest.requireActual('react-native');
  return { Screen: ({ children, footer }: { children: unknown; footer?: unknown }) => <View>{children as never}{footer as never}</View> };
});
jest.mock('expo-video', () => {
  mockVideoModule();
  const { View } = jest.requireActual('react-native');
  return { useVideoPlayer: () => ({ status: 'readyToPlay' }), VideoView: (p: object) => <View testID="video" {...p} /> };
});
// Playback is "at 1 s": the first cue is on screen.
jest.mock('expo', () => ({ ...jest.requireActual('expo'), requireOptionalNativeModule: () => null, useEvent: (_p: unknown, name: string, init: object) => (name === 'timeUpdate' ? { ...init, currentTime: 1 } : init) }));
jest.mock('@/lib/media', () => ({ signedMediaUrl: jest.fn(async (p: string) => `https://signed/${p}`), playMedia: jest.fn(), stopMedia: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
const mockSubmitVideoAnswer = jest.fn().mockResolvedValue({ is_correct: true, correct_answer: { option_id: '2' }, explanation: 'В сцене звучит: Alex' });
jest.mock('@/lib/api', () => ({ api: { submitVideoAnswer: (...a: unknown[]) => mockSubmitVideoAnswer(...a), completeVideo: jest.fn(), track: jest.fn() } }));

const VTT: Record<string, string> = {
  en: 'WEBVTT\n\n00:00:00.000 --> 00:00:05.700\nOmar: Hello! My name is Omar.\n',
  ru: 'WEBVTT\n\n00:00:00.000 --> 00:00:05.700\nOmar: Привет! Меня зовут Омар.\n',
};
globalThis.fetch = jest.fn(async (url: string) => ({ text: async () => VTT[/\.(\w\w)\.vtt$/.exec(url)![1]!] ?? '' })) as never;

const data: StartVideoResponse = {
  attempt_id: '00000000-0000-4000-8000-0000000000bb', status: 'in_progress',
  video: {
    id: 'VID-PREA1-02', title: 'A New Friend', duration_seconds: 24, brief: { ru: 'Омар знакомится с Алексом в парке.', kk: 'x' },
    file: { path: 'first-steps/v1/cinema/video/VID-PREA1-02.mp4', synthetic: true, approved: false }, cover: null,
    subtitles: [{ locale: 'en', path: 'first-steps/v1/subtitles/VID-PREA1-02.en.vtt' }, { locale: 'ru', path: 'first-steps/v1/subtitles/VID-PREA1-02.ru.vtt' }],
  },
  questions: [{ index: 0, type: 'single_choice', skill: 'listening', answered: false, is_correct: null,
    prompt: { instruction: { ru: 'Как зовут нового друга?', kk: 'x' }, options: [{ id: '1', text: 'Omar' }, { id: '2', text: 'Alex' }] } }],
};

beforeAll(async () => { await i18n.changeLanguage('ru'); });

describe('CinemaPlayer without the native video module (old Expo Go)', () => {
  it('shows an honest note instead of crashing; the scene text and questions still work', async () => {
    await render(<CinemaPlayer data={data} onAgain={jest.fn()} />);
    expect(screen.getByText(/видеоплеера нет/)).toBeTruthy();
    expect(mockVideoModule).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Показать текст сцены' }));
    expect(await screen.findByText('Omar: Hello! My name is Omar.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Ответить на 1 вопрос' })).toBeTruthy();
  });
});
