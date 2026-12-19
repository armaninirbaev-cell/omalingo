import { setAudioModeAsync } from 'expo-audio';
import { Platform } from 'react-native';

let configured: Promise<void> | null = null;

/**
 * iOS mutes text-to-speech while the ring/silent switch is on unless the app uses the playback
 * audio category. Listening exercises are content the learner explicitly asked to hear, so we
 * enable playback in silent mode (microphone is NOT requested). Safe to call many times.
 */
export function ensurePlaybackAudio(): Promise<void> {
  if (Platform.OS === 'web') return Promise.resolve();
  configured ??= setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false, interruptionMode: 'duckOthers' })
    .catch(() => { configured = null; });
  return configured;
}

/** Speech recognition switches the iOS audio session to recording; re-apply playback mode before the next TTS. */
export function invalidatePlaybackAudio(): void {
  configured = null;
}
