import { createAudioPlayer } from 'expo-audio';

import { ensurePlaybackAudio } from './audio';
import { supabase } from './supabase';

const BUCKET = 'lesson-media';
const TTL_SECONDS = 600;
const cache = new Map<string, { url: string; until: number }>();

/** Short-lived signed URL for a private lesson file. The server checks that the learner may see the lesson. */
export async function signedMediaUrl(path: string): Promise<string> {
  const hit = cache.get(path);
  if (hit && hit.until > Date.now()) return hit.url;
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, TTL_SECONDS);
  if (error || !data?.signedUrl) throw new Error(error?.message ?? 'media_unavailable');
  cache.set(path, { url: data.signedUrl, until: Date.now() + (TTL_SECONDS - 60) * 1000 });
  return data.signedUrl;
}

let current: ReturnType<typeof createAudioPlayer> | null = null;

/** Plays one audio file; resolves when playback has started. Throws if it cannot be loaded. */
export async function playMedia(path: string, rate = 1): Promise<void> {
  await ensurePlaybackAudio();
  const url = await signedMediaUrl(path);
  current?.remove();
  const player = createAudioPlayer({ uri: url });
  current = player;
  if (rate !== 1) player.setPlaybackRate(rate, 'high');
  player.play();
}

export function stopMedia(): void {
  current?.remove();
  current = null;
}
