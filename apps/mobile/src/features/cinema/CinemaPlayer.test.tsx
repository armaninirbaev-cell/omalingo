import type { StartVideoResponse } from '@omalingo/domain';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import i18n from '@/i18n';

import { CinemaPlayer } from './CinemaPlayer';

jest.mock('expo-router', () => ({ router: { back: jest.fn() } }));
jest.mock('@/ui/Screen', () => {
  const { View } = jest.requireActual('react-native');
  return { Screen: ({ children, footer }: { children: unknown; footer?: unknown }) => <View>{children as never}{footer as never}</View> };
});
jest.mock('expo-video', () => {
  const { View } = jest.requireActual('react-native');
  return { useVideoPlayer: () => ({ status: 'readyToPlay' }), VideoView: (p: object) => <View testID="video" {...p} /> };
});
// Playback is "at 1 s": the first cue is on screen.
jest.mock('expo', () => ({ ...jest.requireActual('expo'), requireOptionalNativeModule: () => ({}), useEvent: (_p: unknown, name: string, init: object) => (name === 'timeUpdate' ? { ...init, currentTime: 1 } : init) }));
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

describe('CinemaPlayer', () => {
  it('subtitles are off by default, captions follow the chosen track, the answer records it', async () => {
    await render(<CinemaPlayer data={data} onAgain={jest.fn()} />);
    expect(screen.getByText(/синтетические голоса, не голос Омара/)).toBeTruthy();
    expect(screen.queryByText('Omar: Привет! Меня зовут Омар.')).toBeNull();
    await fireEvent.press(screen.getByRole('radio', { name: 'RU' }));
    expect(await screen.findByText('Omar: Привет! Меня зовут Омар.')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Ответить на 1 вопрос' }));
    expect(screen.getByText('Как зовут нового друга?')).toBeTruthy();
    // video questions do not show the lesson audio panel (the video is the audio)
    expect(screen.queryByText('Аудио для этого задания пока нет.')).toBeNull();
    await fireEvent.press(screen.getByRole('radio', { name: 'Alex' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Проверить' }));
    await waitFor(() => expect(mockSubmitVideoAnswer).toHaveBeenCalledWith(data.attempt_id, 0, { option_id: '2' }, 'ru'));
  });

  it('the scene text works without sound: English lines with the interface-language translation', async () => {
    await render(<CinemaPlayer data={data} onAgain={jest.fn()} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Показать текст сцены' }));
    expect(await screen.findByText('Omar: Hello! My name is Omar.')).toBeTruthy();
    expect(await screen.findByText('Omar: Привет! Меня зовут Омар.')).toBeTruthy();
  });
});
