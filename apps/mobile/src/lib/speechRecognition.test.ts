import { speechSupport } from './speechRecognition';

const mockLoaded = jest.fn();
jest.mock('expo', () => ({ requireOptionalNativeModule: () => null }));
jest.mock('expo-speech-recognition', () => { mockLoaded(); throw new Error("Cannot find native module 'ExpoSpeechRecognition'"); });
jest.mock('@react-native-async-storage/async-storage', () => ({ getItem: jest.fn(), setItem: jest.fn(), removeItem: jest.fn() }));
jest.mock('./audio', () => ({ invalidatePlaybackAudio: jest.fn() }));

describe('speechSupport in Expo Go (no native module)', () => {
  it('reports no_module without importing the package (no error screen), so the task falls back to typing', () => {
    expect(speechSupport()).toBe('no_module');
    expect(mockLoaded).not.toHaveBeenCalled();
  });
});
