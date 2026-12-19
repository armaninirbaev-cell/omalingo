// Native audio module is not available under Jest; tests only need the calls to succeed.
jest.mock('expo-audio', () => ({
  setAudioModeAsync: jest.fn().mockResolvedValue(undefined),
  createAudioPlayer: jest.fn(() => ({
    play: jest.fn(), seekTo: jest.fn().mockResolvedValue(undefined), remove: jest.fn(), setPlaybackRate: jest.fn(),
  })),
}));
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
