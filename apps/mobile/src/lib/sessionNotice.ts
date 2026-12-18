import { useSyncExternalStore } from 'react';

/**
 * "Session expired" notice state. Kept free of the Supabase client so the client's storage
 * adapter can report a removed session without an import cycle.
 */
let userInitiated = false;
let expired = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function markSessionExpired(): void {
  if (expired) return;
  expired = true;
  emit();
}

export function dismissSessionNotice(): void {
  if (!expired) return;
  expired = false;
  emit();
}

/** The stored session disappeared (SIGNED_OUT event or storage removal). Silent only if the user asked for it. */
export function onSessionEnded(): void {
  if (!userInitiated) markSessionExpired();
}

export function setUserInitiatedSignOut(v: boolean): void {
  userInitiated = v;
}

export function useSessionExpiredNotice(): boolean {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
    () => expired,
    () => expired,
  );
}
