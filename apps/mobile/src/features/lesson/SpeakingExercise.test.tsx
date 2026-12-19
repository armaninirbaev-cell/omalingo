import i18n from '@/i18n';

import type { Exercise } from '@omalingo/domain';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { __setSpeechModuleForTests } from '@/lib/speechRecognition';

import { ExerciseView } from './ExerciseView';

beforeAll(async () => { await i18n.changeLanguage('ru'); });

type Listener = (e: unknown) => void;
function fakeModule(opts: { onDevice?: boolean; granted?: boolean } = {}) {
  const listeners: Record<string, Listener[]> = {};
  const m = {
    isRecognitionAvailable: jest.fn(() => true),
    supportsOnDeviceRecognition: jest.fn(() => opts.onDevice ?? true),
    requestPermissionsAsync: jest.fn(async () => ({ granted: opts.granted ?? true })),
    start: jest.fn(),
    stop: jest.fn(),
    abort: jest.fn(),
    addListener: jest.fn((name: string, fn: Listener) => {
      (listeners[name] ??= []).push(fn);
      return { remove: () => { listeners[name] = (listeners[name] ?? []).filter((f) => f !== fn); } };
    }),
    emit: (name: string, e: unknown = null) => { for (const f of [...(listeners[name] ?? [])]) f(e); },
  };
  return m;
}

const ex: Exercise = {
  id: '00000000-0000-4000-8000-000000000009', type: 'speaking', skill: 'speaking', hint: null, answered: false, is_correct: null,
  prompt: { question: 'Скажите вслух', target_text: 'Nice to meet you', speech_lang: 'en-US' },
};

afterEach(async () => {
  __setSpeechModuleForTests(undefined);
  await AsyncStorage.clear();
});

describe('Speaking exercise', () => {
  it('without the native module (Expo Go) says so and offers a typed answer, marked as typed', async () => {
    __setSpeechModuleForTests(null);
    const onSubmit = jest.fn();
    await render(<ExerciseView exercise={ex} locked={false} submitting={false} onSubmit={onSubmit} />);
    expect(screen.getByText(/не в Expo Go/)).toBeTruthy();
    expect(screen.getByText(/очки VOICE за него не начисляются/)).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Напишите фразу'), ' Nice to meet you ');
    await fireEvent.press(screen.getByRole('button', { name: 'Проверить' }));
    expect(onSubmit).toHaveBeenCalledWith({ mode: 'typed', text: 'Nice to meet you' });
  });

  it('asks for in-app consent first, then recognises on the device and submits the alternatives', async () => {
    const m = fakeModule();
    __setSpeechModuleForTests(m as never);
    const onSubmit = jest.fn();
    await render(<ExerciseView exercise={ex} locked={false} submitting={false} onSubmit={onSubmit} />);
    await fireEvent.press(screen.getByRole('button', { name: /Говорить/ }));
    expect(screen.getByText(/запись не сохраняется и не отправляется/)).toBeTruthy();
    expect(m.requestPermissionsAsync).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Разрешить микрофон' }));
    await waitFor(() => expect(m.start).toHaveBeenCalledWith(expect.objectContaining({ lang: 'en-US', requiresOnDeviceRecognition: true, maxAlternatives: 5 })));
    expect(await AsyncStorage.getItem('omalingo.voiceConsent.v1')).toBe('granted');
    await act(async () => {
      m.emit('result', { isFinal: false, results: [{ transcript: 'nice to' }] });
      m.emit('result', { isFinal: true, results: [{ transcript: 'Nice to meet you' }, { transcript: 'nice to meat you' }] });
      m.emit('end');
    });
    expect(screen.getByText('Телефон услышал: «Nice to meet you»')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Проверить' }));
    expect(onSubmit).toHaveBeenCalledWith({ mode: 'voice', texts: ['Nice to meet you', 'nice to meat you'] });
  });

  it('does not ask for consent again once given; shows a retry hint when nothing was heard', async () => {
    await AsyncStorage.setItem('omalingo.voiceConsent.v1', 'granted');
    const m = fakeModule();
    __setSpeechModuleForTests(m as never);
    await render(<ExerciseView exercise={ex} locked={false} submitting={false} onSubmit={jest.fn()} />);
    await fireEvent.press(screen.getByRole('button', { name: /Говорить/ }));
    await waitFor(() => expect(m.start).toHaveBeenCalled());
    await act(async () => { m.emit('error', { error: 'no-speech', message: '' }); });
    expect(screen.getByText(/Не расслышал/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Говорить/ })).toBeTruthy();
  });

  it('denied permission explains how to fix it and never starts the microphone', async () => {
    await AsyncStorage.setItem('omalingo.voiceConsent.v1', 'granted');
    const m = fakeModule({ granted: false });
    __setSpeechModuleForTests(m as never);
    await render(<ExerciseView exercise={ex} locked={false} submitting={false} onSubmit={jest.fn()} />);
    await fireEvent.press(screen.getByRole('button', { name: /Говорить/ }));
    await waitFor(() => expect(screen.getByText(/Нет доступа к микрофону/)).toBeTruthy());
    expect(m.start).not.toHaveBeenCalled();
  });

  it('phones without on-device recognition fall back to typing (no audio goes to the network)', async () => {
    const m = fakeModule({ onDevice: false });
    __setSpeechModuleForTests(m as never);
    await render(<ExerciseView exercise={ex} locked={false} submitting={false} onSubmit={jest.fn()} />);
    expect(screen.getByText(/нет распознавания речи без интернета/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Говорить/ })).toBeNull();
  });
});
