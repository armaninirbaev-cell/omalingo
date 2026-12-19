import { EVOLUTION_STAGES, type EvolutionStage } from './constants';
import type { ExerciseAnswer, JourneyResponse, LessonNode, Mission } from './schemas';

/**
 * Mirror of public.normalize_answer() in SQL. Used for previews in admin only —
 * grading is ALWAYS done on the server. Kept identical; covered by integration tests.
 */
export function normalizeAnswer(input: string | null | undefined): string {
  return (input ?? '')
    .toLowerCase()
    .replace(/[’‘`´]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[.,!?;:"«»()¡¿]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isAcceptedTextAnswer(given: string, accepted: readonly string[]): boolean {
  const g = normalizeAnswer(given);
  return g !== '' && accepted.some((a) => normalizeAnswer(a) === g);
}

/**
 * Mirror of private.grade() in SQL, for the admin lesson preview only.
 * Learner answers are ALWAYS graded on the server; this never runs in the mobile app.
 */
export function previewGrade(type: string, answer: ExerciseAnswer, accepted: readonly string[]): boolean {
  if (type === 'multiple_choice' || type === 'listening_choice') {
    return 'choice' in answer && accepted.includes(answer.choice);
  }
  if (type === 'text_input') return 'text' in answer && isAcceptedTextAnswer(answer.text, accepted);
  if (type === 'word_order') return 'tokens' in answer && isAcceptedTextAnswer(answer.tokens.join(' '), accepted);
  if (type === 'speaking') {
    if ('texts' in answer) return answer.texts.slice(0, 5).some((t) => isAcceptedTextAnswer(t, accepted));
    return 'text' in answer && isAcceptedTextAnswer(answer.text, accepted);
  }
  return false;
}

export interface EvolutionRule {
  stage: EvolutionStage;
  sort_order: number;
  min_account_xp: number;
  min_lessons_completed: number;
  min_longest_streak: number;
  min_language_profiles: number;
  requires_verified_b1: boolean;
  reachable: boolean;
}

export interface HeroProgress {
  xp: number;
  lessonsCompleted: number;
  longestStreak: number;
  activeLanguages: number;
  hasVerifiedB1: boolean;
}

export interface StageRequirement {
  key: 'xp' | 'lessons' | 'streak' | 'languages' | 'verified_b1';
  current: number;
  required: number;
  met: boolean;
}

/** What is needed for the next stage (for UI). Returns null at the top or if the next stage is unreachable. */
export function nextStageRequirements(
  current: EvolutionStage,
  rules: readonly EvolutionRule[],
  p: HeroProgress,
): { stage: EvolutionStage; reachable: boolean; requirements: StageRequirement[] } | null {
  const idx = EVOLUTION_STAGES.indexOf(current);
  const nextStage = EVOLUTION_STAGES[idx + 1];
  if (!nextStage) return null;
  const rule = rules.find((r) => r.stage === nextStage);
  if (!rule) return null;
  const req: StageRequirement[] = [
    { key: 'xp', current: p.xp, required: rule.min_account_xp, met: p.xp >= rule.min_account_xp },
    { key: 'lessons', current: p.lessonsCompleted, required: rule.min_lessons_completed, met: p.lessonsCompleted >= rule.min_lessons_completed },
    { key: 'streak', current: p.longestStreak, required: rule.min_longest_streak, met: p.longestStreak >= rule.min_longest_streak },
    { key: 'languages', current: p.activeLanguages, required: rule.min_language_profiles, met: p.activeLanguages >= rule.min_language_profiles },
  ];
  if (rule.requires_verified_b1) {
    req.push({ key: 'verified_b1', current: p.hasVerifiedB1 ? 1 : 0, required: 1, met: p.hasVerifiedB1 });
  }
  return { stage: nextStage, reachable: rule.reachable, requirements: req.filter((r) => r.required > 0) };
}

export function missionClaimable(m: Mission): boolean {
  return !m.claimed && m.progress >= m.target;
}

export function flattenLessons(j: JourneyResponse): Array<LessonNode & { world: string; levelTitle: string }> {
  return j.worlds.flatMap((w) =>
    w.levels.flatMap((lv) => lv.lessons.map((l) => ({ ...l, world: w.code, levelTitle: lv.title }))),
  );
}

export function journeyProgress(j: JourneyResponse): { completed: number; total: number } {
  const all = flattenLessons(j);
  return { completed: all.filter((l) => l.state === 'completed').length, total: all.length };
}

/** Shuffle copy (Fisher–Yates) with injectable RNG for tests. */
export function shuffled<T>(items: readonly T[], rand: () => number = Math.random): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j] as T, a[i] as T];
  }
  return a;
}

/** Idempotency key for a lesson attempt created on the client (retry-safe). */
export function newClientKey(rand: () => number = Math.random): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let s = 'att_';
  for (let i = 0; i < 24; i++) s += chars[Math.floor(rand() * chars.length)];
  return s;
}
