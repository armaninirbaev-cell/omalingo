/**
 * On-device speech recognition for «Скажи вслух» (D34).
 *
 * Privacy: recognition runs on the phone (`requiresOnDeviceRecognition`), audio is never recorded
 * to a file and never leaves the device. Only the recognised TEXT (up to 5 alternatives) is sent
 * to the server for grading. The microphone is used only while the learner holds a speaking exercise open
 * and explicitly pressed the button, after an in-app explanation (voice consent).
 *
 * The native module is not part of Expo Go: there `speechSupport()` reports 'no_module' and
 * the exercise falls back to typing, labelled as such in the UI.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { requireOptionalNativeModule } from 'expo';
import type { ExpoSpeechRecognitionModule as ModuleType } from 'expo-speech-recognition';
import { Platform } from 'react-native';

import { invalidatePlaybackAudio } from './audio';

type Native = typeof ModuleType;

let cached: Native | null | undefined;
function native(): Native | null {
  if (cached !== undefined) return cached;
  // Expo Go has no such native module: check first, because importing the package there raises an error screen
  // in development even when the exception is caught.
  if (Platform.OS === 'web' || requireOptionalNativeModule('ExpoSpeechRecognition') == null) return (cached = null);
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cached = (require('expo-speech-recognition') as { ExpoSpeechRecognitionModule: Native }).ExpoSpeechRecognitionModule ?? null;
  } catch {
    cached = null; // Expo Go / web: no native module
  }
  return cached;
}

/** Test hook. */
export function __setSpeechModuleForTests(m: Native | null | undefined): void {
  cached = m;
}

export type SpeechSupport = 'ok' | 'no_module' | 'no_on_device';

export function speechSupport(): SpeechSupport {
  if (Platform.OS === 'web') return 'no_module';
  const m = native();
  if (!m) return 'no_module';
  try {
    if (!m.isRecognitionAvailable() || !m.supportsOnDeviceRecognition()) return 'no_on_device';
  } catch {
    return 'no_module';
  }
  return 'ok';
}

// ------------------------------------------------------------ voice consent (in-app, before the OS prompt)
const CONSENT_KEY = 'omalingo.voiceConsent.v1';

export async function hasVoiceConsent(): Promise<boolean> {
  return (await AsyncStorage.getItem(CONSENT_KEY)) === 'granted';
}
export async function setVoiceConsent(granted: boolean): Promise<void> {
  if (granted) await AsyncStorage.setItem(CONSENT_KEY, 'granted');
  else await AsyncStorage.removeItem(CONSENT_KEY);
}

/** Asks the OS for microphone + speech recognition permission. */
export async function requestSpeechPermission(): Promise<boolean> {
  const m = native();
  if (!m) return false;
  try {
    const r = await m.requestPermissionsAsync();
    return r.granted;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------ one recognition session
export type RecognitionOutcome =
  | { kind: 'ok'; texts: string[] }
  | { kind: 'error'; reason: 'no_speech' | 'not_allowed' | 'language_unavailable' | 'interrupted' | 'failed' };

export interface RecognitionSession {
  done: Promise<RecognitionOutcome>;
  /** Stop listening and grade what was heard so far. */
  stop(): void;
  /** Cancel without a result. */
  abort(): void;
}

const MAX_LISTEN_MS = 12_000;

export function recognizeOnce(lang: string, onInterim?: (text: string) => void): RecognitionSession {
  const m = native();
  if (!m) return { done: Promise.resolve({ kind: 'error', reason: 'failed' }), stop() {}, abort() {} };

  let texts: string[] = [];
  let settled = false;
  let resolveFn: (o: RecognitionOutcome) => void = () => {};
  const done = new Promise<RecognitionOutcome>((r) => { resolveFn = r; });
  const subs: { remove(): void }[] = [];
  const finish = (o: RecognitionOutcome) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    for (const s of subs) s.remove();
    invalidatePlaybackAudio();
    resolveFn(o);
  };

  subs.push(m.addListener('result', (e) => {
    const alts = e.results.map((r) => r.transcript.trim()).filter(Boolean).slice(0, 5);
    if (alts.length === 0) return;
    if (e.isFinal) texts = alts;
    else onInterim?.(alts[0]!);
    if (!e.isFinal && texts.length === 0) texts = alts; // keep partials in case the session ends early
  }));
  subs.push(m.addListener('error', (e) => {
    const reason = e.error === 'no-speech' || e.error === 'speech-timeout' ? 'no_speech'
      : e.error === 'not-allowed' ? 'not_allowed'
      : e.error === 'language-not-supported' || e.error === 'service-not-allowed' ? 'language_unavailable'
      : e.error === 'interrupted' ? 'interrupted'
      : e.error === 'aborted' ? null : 'failed';
    finish(reason ? { kind: 'error', reason } : { kind: 'error', reason: 'interrupted' });
  }));
  subs.push(m.addListener('end', () => {
    finish(texts.length ? { kind: 'ok', texts } : { kind: 'error', reason: 'no_speech' });
  }));
  const timer = setTimeout(() => { try { m.stop(); } catch { /* already stopped */ } }, MAX_LISTEN_MS);

  try {
    m.start({
      lang,
      interimResults: true,
      maxAlternatives: 5,
      continuous: false,
      requiresOnDeviceRecognition: true,
      addsPunctuation: false,
    });
  } catch {
    finish({ kind: 'error', reason: 'failed' });
  }

  return {
    done,
    stop() { try { m.stop(); } catch { finish({ kind: 'error', reason: 'failed' }); } },
    abort() { try { m.abort(); } catch { /* ignore */ } finish({ kind: 'error', reason: 'interrupted' }); },
  };
}
