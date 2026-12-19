/**
 * Validation of FIRST STEPS canonical lesson bundles against the package's own lesson_schema.json (draft 2020-12)
 * plus the cross-reference checks the server relies on. Runs before any import (admin page, CLI, tests).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Ajv2020 } from 'ajv/dist/2020.js';

const here = dirname(fileURLToPath(import.meta.url));
/**
 * The canonical folder. Bundlers (the admin's Next.js server) may move this file, so also look from the working
 * directory (repo root or apps/admin); OMALINGO_CONTENT_DIR overrides everything.
 */
export const CONTENT_DIR = [
  process.env.OMALINGO_CONTENT_DIR,
  join(here, '../../../content/first-steps/v1'),
  join(process.cwd(), 'content/first-steps/v1'),
  join(process.cwd(), '../../content/first-steps/v1'),
].find((d): d is string => !!d && existsSync(join(d, 'lesson_schema.json'))) ?? join(here, '../../../content/first-steps/v1');
const schema = JSON.parse(readFileSync(join(CONTENT_DIR, 'lesson_schema.json'), 'utf8')) as object;

const ajv = new Ajv2020({ allErrors: true, strict: false });
const validateSchema = ajv.compile(schema);

export interface BundleCheck { id: string; ok: boolean; errors: string[] }

interface Bundle {
  content_version: number;
  lesson: { id: string; exercise_ids: string[]; game_ids: string[]; video_ids: string[]; prerequisite_ids: string[];
    assessment?: { open_required_ids?: string[] } };
  exercises: Array<{ id: string; type: string }>;
  games: Array<{ id: string }>;
  videos: Array<{ id: string; exercise_ids?: string[] }>;
}

/** Types the app can deliver now. dictation / picture_choice exist in the schema but are not supported yet. */
export const DELIVERABLE_TYPES = ['single_choice', 'fill_gap', 'match', 'order', 'true_false', 'writing', 'speaking', 'word_builder'] as const;

export function checkBundle(raw: unknown): BundleCheck {
  const id = (raw as Bundle | null)?.lesson?.id ?? '(unknown)';
  const errors: string[] = [];
  if (!validateSchema(raw)) {
    for (const e of validateSchema.errors ?? []) errors.push(`schema ${e.instancePath || '/'} ${e.message ?? ''}`.trim());
    return { id, ok: false, errors };
  }
  const b = raw as Bundle;
  const ex = new Map(b.exercises.map((e) => [e.id, e]));
  if (ex.size !== b.exercises.length) errors.push('duplicate exercise ids');
  for (const eid of b.lesson.exercise_ids) {
    const e = ex.get(eid);
    if (!e) errors.push(`lesson.exercise_ids: ${eid} not found`);
    else if (!(DELIVERABLE_TYPES as readonly string[]).includes(e.type)) errors.push(`${eid}: type ${e.type} is not supported yet`);
  }
  for (const o of b.lesson.assessment?.open_required_ids ?? []) if (!b.lesson.exercise_ids.includes(o)) errors.push(`open_required_ids: ${o} is not a lesson exercise`);
  for (const g of b.lesson.game_ids) if (!b.games.some((x) => x.id === g)) errors.push(`game ${g} not found`);
  for (const v of b.lesson.video_ids) if (!b.videos.some((x) => x.id === v)) errors.push(`video ${v} not found`);
  for (const v of b.videos) for (const q of v.exercise_ids ?? []) if (!ex.has(q)) errors.push(`video ${v.id}: question ${q} not found`);
  return { id, ok: errors.length === 0, errors };
}

/** Loads lessons/*.json sorted by id (L01…L20). */
export function loadLessonBundles(dir = join(CONTENT_DIR, 'lessons')): unknown[] {
  return readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as unknown);
}
