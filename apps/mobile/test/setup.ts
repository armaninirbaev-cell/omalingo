// Native audio module is not available under Jest; tests only need the call to succeed.
jest.mock('expo-audio', () => ({ setAudioModeAsync: jest.fn().mockResolvedValue(undefined) }));
