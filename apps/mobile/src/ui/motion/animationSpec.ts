import { palette, radius } from '@omalingo/design-tokens';

/**
 * Animation Kit 1.0 from the integration package (06_animation, status draft_code), D45.
 * Durations and IDs are the package registry; ANIM-ENTER/PROGRESS/UNLOCK/ACHIEVEMENT are "proposed" IDs there.
 * Animations only decorate events the server already confirmed: they never grade, award or unlock anything.
 */
export const specs = {
  'ANIM-ENTER': { duration: 280, effect: 'enter', sound: null },
  'ANIM-CORRECT': { duration: 260, effect: 'pop', sound: 'SFX-CORRECT' },
  'ANIM-RETRY': { duration: 220, effect: 'hint', sound: 'SFX-RETRY' },
  'ANIM-XP': { duration: 480, effect: 'reward', sound: 'SFX-XP' },
  'ANIM-PROGRESS': { duration: 320, effect: 'progress', sound: null },
  'ANIM-COMPLETE': { duration: 480, effect: 'confetti', sound: 'SFX-COMPLETE' },
  'ANIM-UNLOCK': { duration: 360, effect: 'unlock', sound: null },
  'ANIM-ACHIEVEMENT': { duration: 400, effect: 'badge', sound: null },
} as const;

export type AnimationId = keyof typeof specs;
export type VisualId = Exclude<AnimationId, 'ANIM-PROGRESS'>;

export const clampProgress = (value: number) => (Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0);
export const durationFor = (id: AnimationId, reduced: boolean) => (reduced ? 0 : specs[id].duration);

/** Confetti is capped at 10 pieces, one burst, no loops (package rule). */
export const CONFETTI_COLORS = [palette.yellow, palette.blue, palette.purple, palette.green] as const;
export const pieces = Array.from({ length: 10 }, (_, i) => ({
  x: Math.cos((i * Math.PI) / 5) * (54 + (i % 2) * 26),
  y: Math.sin((i * Math.PI) / 5) * 55 - 14,
  angle: i * 37,
  color: CONFETTI_COLORS[i % 4]!,
}));

export const RETRY_RING = { width: 2, radius: radius.lg, color: palette.blue } as const;
