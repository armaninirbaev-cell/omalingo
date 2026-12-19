import { describe, expect, it } from 'vitest';

import { checkAssessment, loadAssessments } from './assessments.ts';
import { checkBundle, loadLessonBundles } from './validate.ts';

describe('FIRST STEPS canonical bundles', () => {
  const bundles = loadLessonBundles();
  it('has 20 lessons that pass lesson_schema.json and cross-reference checks', () => {
    expect(bundles).toHaveLength(20);
    const bad = bundles.map(checkBundle).filter((r) => !r.ok);
    expect(bad).toEqual([]);
  });
  it('rejects schema violations and broken references', () => {
    const b = structuredClone(bundles[8]) as { lesson: { exercise_ids: string[] }; exercises: Array<{ type: string }>; content_version: unknown };
    b.lesson.exercise_ids.push('EN-PREA1-M02-L09-E99');
    expect(checkBundle(b).errors.join()).toMatch(/E99 not found/);
    const c = structuredClone(bundles[8]) as { content_version: unknown };
    c.content_version = 0;
    expect(checkBundle(c).ok).toBe(false);
  });
});

describe('FIRST STEPS tests (assessments.json)', () => {
  const tests = loadAssessments();
  it('has 4 module tests and 1 final test that pass the checks', () => {
    expect(tests.map((t) => t.id)).toEqual(['TEST-PREA1-MODULE-01', 'TEST-PREA1-MODULE-02', 'TEST-PREA1-MODULE-03', 'TEST-PREA1-MODULE-04', 'TEST-PREA1-FINAL']);
    expect(tests.map(checkAssessment).filter((r) => !r.ok)).toEqual([]);
  });
  it('rejects a wrong answer key and unsupported types', () => {
    const t = structuredClone(tests[0]!);
    t.questions[0]!.answer.option_id = '99';
    t.questions[1]!.type = 'dictation';
    expect(checkAssessment(t).errors).toEqual([`${t.questions[0]!.id}: answer.option_id`, `${t.questions[1]!.id}: unsupported type dictation`]);
  });
});

describe('answer keys stay server-side', () => {
  it('no mobile source file references the canonical content folder or this package', async () => {
    const { execSync } = await import('node:child_process');
    const out = execSync(`grep -rlE "content/first-steps|@omalingo/content" ../../apps/mobile/src ../../apps/mobile/app.json ../../apps/mobile/package.json || true`).toString().trim();
    expect(out).toBe('');
  });
});
