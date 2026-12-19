import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

/**
 * Learner preferences for animations and interface sounds (D45). Stored on this device only:
 * they change nothing on the server and never affect grading or rewards.
 * - animations: on by default; the system "Reduce motion" setting turns them off too.
 * - sounds: OFF by default, so the app never makes noise unless the learner chose it.
 */
export interface FeedbackPrefs {
  animations: boolean;
  sounds: boolean;
}

export const DEFAULT_FEEDBACK_PREFS: FeedbackPrefs = { animations: true, sounds: false };
const KEY = 'omalingo.feedbackPrefs.v1';

let prefs: FeedbackPrefs = DEFAULT_FEEDBACK_PREFS;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

const emit = () => { for (const l of listeners) l(); };

function parse(raw: string | null): FeedbackPrefs {
  if (!raw) return DEFAULT_FEEDBACK_PREFS;
  try {
    const v = JSON.parse(raw) as Partial<FeedbackPrefs>;
    return {
      animations: typeof v.animations === 'boolean' ? v.animations : DEFAULT_FEEDBACK_PREFS.animations,
      sounds: typeof v.sounds === 'boolean' ? v.sounds : DEFAULT_FEEDBACK_PREFS.sounds,
    };
  } catch {
    return DEFAULT_FEEDBACK_PREFS;
  }
}

/** Reads the saved preferences once per app run; safe to call many times. */
export function loadFeedbackPrefs(): Promise<void> {
  loading ??= AsyncStorage.getItem(KEY)
    .then((raw) => { prefs = parse(raw); emit(); })
    .catch(() => { /* keep defaults */ });
  return loading;
}

export function getFeedbackPrefs(): FeedbackPrefs {
  return prefs;
}

export async function setFeedbackPrefs(patch: Partial<FeedbackPrefs>): Promise<void> {
  prefs = { ...prefs, ...patch };
  emit();
  await AsyncStorage.setItem(KEY, JSON.stringify(prefs));
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  void loadFeedbackPrefs();
  return () => { listeners.delete(listener); };
}

export function useFeedbackPrefs(): FeedbackPrefs {
  return useSyncExternalStore(subscribe, getFeedbackPrefs, getFeedbackPrefs);
}

/** Test helper: forget the in-memory copy so the next load reads storage again. */
export function resetFeedbackPrefsForTests(): void {
  prefs = DEFAULT_FEEDBACK_PREFS;
  loading = null;
  listeners.clear();
}
