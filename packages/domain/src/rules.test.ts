import { describe, expect, it } from 'vitest';
import {
  isAcceptedTextAnswer, previewGrade, journeyProgress, missionClaimable, newClientKey, nextStageRequirements, normalizeAnswer, shuffled,
  type EvolutionRule,
} from './rules';
import { journeyResponse, promptSchemaByType } from './schemas';

describe('normalizeAnswer', () => {
  it('lowercases, strips punctuation and collapses spaces', () => {
    expect(normalizeAnswer('  Hello,   WORLD! ')).toBe('hello world');
  });
  it('unifies curly apostrophes', () => {
    expect(normalizeAnswer('I’m Anna.')).toBe("i'm anna");
  });
  it('handles null/empty', () => {
    expect(normalizeAnswer(null)).toBe('');
  });
});

describe('isAcceptedTextAnswer', () => {
  it('accepts alternatives', () => {
    expect(isAcceptedTextAnswer('i am anna', ['I am Anna', "I'm Anna"])).toBe(true);
    expect(isAcceptedTextAnswer('I’m Anna!', ['I am Anna', "I'm Anna"])).toBe(true);
  });
  it('rejects wrong and empty', () => {
    expect(isAcceptedTextAnswer('Anna', ['I am Anna'])).toBe(false);
    expect(isAcceptedTextAnswer('   ', ['x'])).toBe(false);
  });
});

const rules: EvolutionRule[] = [
  { stage: 'CUB', sort_order: 1, min_account_xp: 0, min_lessons_completed: 0, min_longest_streak: 0, min_language_profiles: 1, requires_verified_b1: false, reachable: true },
  { stage: 'SCOUT', sort_order: 2, min_account_xp: 30, min_lessons_completed: 3, min_longest_streak: 0, min_language_profiles: 1, requires_verified_b1: false, reachable: true },
  { stage: 'GUARDIAN', sort_order: 5, min_account_xp: 3000, min_lessons_completed: 60, min_longest_streak: 30, min_language_profiles: 1, requires_verified_b1: true, reachable: false },
];

describe('nextStageRequirements', () => {
  it('reports unmet requirements for SCOUT', () => {
    const r = nextStageRequirements('CUB', rules, { xp: 10, lessonsCompleted: 1, longestStreak: 1, activeLanguages: 1, hasVerifiedB1: false });
    expect(r?.stage).toBe('SCOUT');
    expect(r?.requirements.find((x) => x.key === 'xp')).toMatchObject({ met: false, required: 30 });
    expect(r?.requirements.find((x) => x.key === 'lessons')).toMatchObject({ met: false, current: 1 });
  });
  it('returns null at LEGEND', () => {
    expect(nextStageRequirements('LEGEND', rules, { xp: 0, lessonsCompleted: 0, longestStreak: 0, activeLanguages: 1, hasVerifiedB1: false })).toBeNull();
  });
});

describe('missions', () => {
  it('claimable only when target reached and not claimed', () => {
    const m = { code: 'x', title_key: 'k', metric: 'lessons_completed' as const, target: 1, xp_reward: 1, coin_reward: 1, progress: 1, claimed: false };
    expect(missionClaimable(m)).toBe(true);
    expect(missionClaimable({ ...m, claimed: true })).toBe(false);
    expect(missionClaimable({ ...m, progress: 0 })).toBe(false);
  });
});

describe('helpers', () => {
  it('shuffled keeps elements', () => {
    let s = 1;
    const rand = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    expect(shuffled([1, 2, 3, 4], rand).sort()).toEqual([1, 2, 3, 4]);
  });
  it('client keys are unique and valid length', () => {
    const a = newClientKey();
    expect(a).toMatch(/^att_[a-z0-9]{24}$/);
    expect(a).not.toBe(newClientKey());
  });
});

describe('schemas', () => {
  it('validates a journey payload and computes progress', () => {
    const j = journeyResponse.parse({
      language: 'en',
      course: { id: '00000000-0000-4000-8000-000000000001', title: 'x', cefr: 'A1', is_seed: true },
      next_lesson_id: null,
      worlds: [{ code: 'NOVA', sort_order: 1, levels: [{ id: '00000000-0000-4000-8000-000000000002', title: 'L', description: null, sort_order: 1,
        lessons: [
          { id: '00000000-0000-4000-8000-000000000003', sort_order: 1, title: 'a', objective: 'o', xp_reward: 10, coin_reward: 5, state: 'completed', best_score: 1 },
          { id: '00000000-0000-4000-8000-000000000004', sort_order: 2, title: 'b', objective: 'o', xp_reward: 10, coin_reward: 5, state: 'available', best_score: null },
        ] }] }],
    });
    expect(journeyProgress(j)).toEqual({ completed: 1, total: 2 });
  });
  it('rejects multiple choice with one option', () => {
    expect(promptSchemaByType.multiple_choice.safeParse({ question: 'q', options: [{ id: 'a', text: 'x' }] }).success).toBe(false);
  });
  it('rejects unknown world codes', () => {
    expect(journeyResponse.safeParse({ language: 'en', course: null, worlds: [{ code: 'ATLANTIS', sort_order: 1, levels: [] }] }).success).toBe(false);
  });
});

describe('previewGrade (mirror of SQL private.grade, admin preview only)', () => {
  it('grades choice by option id', () => {
    expect(previewGrade('multiple_choice', { choice: 'b' }, ['b'])).toBe(true);
    expect(previewGrade('listening_choice', { choice: 'a' }, ['b'])).toBe(false);
  });
  it('normalises text and word order like the server', () => {
    expect(previewGrade('text_input', { text: '  I AM Arman! ' }, ['I am Arman'])).toBe(true);
    expect(previewGrade('text_input', { text: '   ' }, [''])).toBe(false);
    expect(previewGrade('word_order', { tokens: ['Nice', 'to', 'meet', 'you'] }, ['nice to meet you.'])).toBe(true);
    expect(previewGrade('word_order', { tokens: ['you', 'meet'] }, ['meet you'])).toBe(false);
  });
  it('never accepts mismatched answer shapes or unsupported types', () => {
    expect(previewGrade('text_input', { choice: 'a' }, ['a'])).toBe(false);
    expect(previewGrade('speaking', { choice: 'a' }, ['a'])).toBe(false);
    expect(previewGrade('unknown_type', { text: 'hello' }, ['hello'])).toBe(false);
  });
  it('grades speaking by any recognised alternative, or by typed text', () => {
    expect(previewGrade('speaking', { mode: 'voice', texts: ['my name is on', 'My name is Anna.'] }, ['my name is Anna'])).toBe(true);
    expect(previewGrade('speaking', { mode: 'voice', texts: ['hello there'] }, ['my name is Anna'])).toBe(false);
    expect(previewGrade('speaking', { mode: 'typed', text: 'MY NAME IS ANNA' }, ['my name is Anna'])).toBe(true);
  });
});
