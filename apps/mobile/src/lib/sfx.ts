import { createAudioPlayer } from 'expo-audio';

import { getFeedbackPrefs } from './feedbackPrefs';

/**
 * Interface sounds from the integration package (05_media/sound, "original procedural synthesis",
 * status draft_generated). IDs follow the package Sound Kit. Played only when the learner turned
 * sounds on in Settings (off by default, D45). Sounds never carry information that is not also on
 * screen, so the app works fully without them.
 */
const SOURCES = {
  'SFX-CORRECT': require('../../assets/sfx/correct.mp3'),
  'SFX-RETRY': require('../../assets/sfx/retry.mp3'),
  'SFX-XP': require('../../assets/sfx/xp.mp3'),
  'SFX-COMPLETE': require('../../assets/sfx/complete.mp3'),
} as const;

export type SfxId = keyof typeof SOURCES;

const players = new Map<SfxId, ReturnType<typeof createAudioPlayer>>();

/** Plays a short interface sound if sounds are enabled. Failures are silent: a sound is never required. */
export function playSfx(id: SfxId): void {
  if (!getFeedbackPrefs().sounds) return;
  try {
    let player = players.get(id);
    if (!player) {
      player = createAudioPlayer(SOURCES[id]);
      players.set(id, player);
    }
    void player.seekTo(0);
    player.play();
  } catch {
    /* sound is optional */
  }
}

/** Frees the players, e.g. when sounds are turned off. */
export function releaseSfx(): void {
  for (const p of players.values()) {
    try { p.remove(); } catch { /* ignore */ }
  }
  players.clear();
}
