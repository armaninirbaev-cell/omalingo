/**
 * FIRST STEPS canonical import (D35): dry run, idempotency by lesson.id + content_version, conflicts,
 * learner-safe DTO (no answers/feedback in prompts), server-only bundle store, rollback.
 */
import { checkBundle, loadLessonBundles } from '@omalingo/content';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { beforeAll, describe, expect, it } from 'vitest';
import { execSync } from 'node:child_process';

const st = JSON.parse(execSync('supabase status -o json', { cwd: '../..', stdio: ['ignore', 'pipe', 'ignore'] }).toString());
const admin = createClient(st.API_URL, st.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const run = Date.now().toString(36);

async function user(tag: string, role?: string) {
  const c = createClient(st.API_URL, st.ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await c.auth.signUp({ email: `${tag}.${run}@test.omalingo.local`, password: 'Secret-pass-123' });
  if (error) throw error;
  if (role) {
    const r = await admin.from('staff_roles').insert({ user_id: data.user!.id, role });
    if (r.error) throw r.error;
  }
  return { c, id: data.user!.id };
}
async function rpc<T>(c: SupabaseClient, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await c.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}${error.details ? ' / ' + error.details : ''}`);
  return data as T;
}
type Report = { lesson: string; outcome: string; lesson_version_id: string | null; exercises?: number; dry_run?: boolean; reason?: string };

let editor: Awaited<ReturnType<typeof user>>;
let learner: Awaited<ReturnType<typeof user>>;
const bundles = loadLessonBundles() as Array<{ content_version: number; lesson: { id: string; exercise_ids: string[] }; exercises: Array<{ id: string; answer: unknown; feedback: unknown }> }>;

beforeAll(async () => {
  editor = await user('fs-editor', 'content_editor');
  learner = await user('fs-learner');
  // Re-runnability on a non-reset local DB: detach FIRST STEPS rows of earlier runs (local test DB only).
  execSync(`docker exec -i supabase_db_omalingo psql -U postgres -q -c "
    delete from private.content_bundles where lesson_external_id like 'EN-PREA1-%';
    update public.exercises set external_id = null where external_id like 'EN-PREA1-%';
    update public.lessons set external_id = null where external_id like 'EN-PREA1-%';
    update public.levels set external_id = null where external_id like 'EN-PREA1-%';
    update public.courses set external_id = null, status = 'archived' where external_id = 'EN-PREA1-FIRST-STEPS';"`);
});

describe('import_canonical_lesson', () => {
  it('all 20 bundles validate locally', () => {
    expect(bundles.map(checkBundle).every((r) => r.ok)).toBe(true);
  });

  it('learners cannot import', async () => {
    await expect(rpc(learner.c, 'import_canonical_lesson', { p_bundle: bundles[8], p_dry_run: true })).rejects.toThrow(/forbidden/);
  });

  it('dry run reports and changes nothing', async () => {
    const r = await rpc<Report>(editor.c, 'import_canonical_lesson', { p_bundle: bundles[8], p_dry_run: true });
    expect(r).toMatchObject({ lesson: 'EN-PREA1-M02-L09', outcome: 'created', dry_run: true, lesson_version_id: null, exercises: 10 });
    const { count } = await admin.from('lessons').select('*', { count: 'exact', head: true }).eq('external_id', 'EN-PREA1-M02-L09');
    expect(count).toBe(0);
    const { data: log } = await admin.from('content_imports').select('dry_run, outcome').eq('lesson_external_id', 'EN-PREA1-M02-L09').order('created_at', { ascending: false }).limit(1);
    expect(log![0]).toEqual({ dry_run: true, outcome: 'created' });
  });

  it('imports all 20 lessons as drafts; prompts carry no answers or feedback', async () => {
    for (const b of bundles) {
      const r = await rpc<Report>(editor.c, 'import_canonical_lesson', { p_bundle: b, p_dry_run: false });
      expect(r.outcome).toBe('created');
    }
    const { data: course } = await admin.from('courses').select('id, cefr, status').eq('external_id', 'EN-PREA1-FIRST-STEPS').single();
    expect(course).toMatchObject({ cefr: 'Pre-A1', status: 'draft' });
    const { data: levels } = await admin.from('levels').select('external_id, sort_order').eq('course_id', course!.id).order('sort_order');
    expect(levels!.map((l) => l.external_id)).toEqual(['EN-PREA1-M01', 'EN-PREA1-M02', 'EN-PREA1-M03', 'EN-PREA1-M04']);

    const { data: ex } = await admin.from('exercises').select('external_id, type, prompt, lesson_versions!inner(status, content_version)')
      .like('external_id', 'EN-PREA1-%').eq('lesson_versions.status', 'draft');
    expect(ex).toHaveLength(200);
    const allPrompts = JSON.stringify(ex!.map((e) => e.prompt));
    for (const leak of ['"answer"', '"option_id"', '"token_ids"', '"pairs"', '"accepted_patterns"', '"criteria"', '"feedback"', '"value"']) {
      expect(allPrompts).not.toContain(leak);
    }
    const l09 = ex!.filter((e) => (e.external_id as string).startsWith('EN-PREA1-M02-L09-'));
    const expected = bundles[8]!.exercises.filter((e) => bundles[8]!.lesson.exercise_ids.includes(e.id)).map((e) => (e as unknown as { type: string }).type);
    expect(l09.map((e) => e.type).sort()).toEqual(expected.sort());
    expect(l09.map((e) => e.type)).toEqual(expect.arrayContaining(['match', 'fill_gap', 'true_false', 'order', 'writing', 'speaking']));
  });

  it('re-import of the same content is "unchanged"; changed content with the same version is a conflict', async () => {
    const same = await rpc<Report>(editor.c, 'import_canonical_lesson', { p_bundle: bundles[8], p_dry_run: false });
    expect(same.outcome).toBe('unchanged');
    const changed = structuredClone(bundles[8]);
    (changed.exercises[0] as { feedback: { ru: string } }).feedback.ru = 'изменено';
    const conflict = await rpc<Report>(editor.c, 'import_canonical_lesson', { p_bundle: changed, p_dry_run: false });
    expect(conflict).toMatchObject({ outcome: 'conflict' });
    expect(conflict.reason).toMatch(/increase content_version/);
    const older = { ...structuredClone(bundles[8]), content_version: 0 };
    expect((await rpc<Report>(editor.c, 'import_canonical_lesson', { p_bundle: older, p_dry_run: false })).outcome).toBe('conflict');
  });

  it('a newer content_version supersedes the previous draft; rollback archives it', async () => {
    const v2 = { ...structuredClone(bundles[8]), content_version: bundles[8]!.content_version + 1 };
    const r = await rpc<Report>(editor.c, 'import_canonical_lesson', { p_bundle: v2, p_dry_run: false });
    expect(r.outcome).toBe('created');
    const { data: les } = await admin.from('lessons').select('id').eq('external_id', 'EN-PREA1-M02-L09').single();
    const { data: vers } = await admin.from('lesson_versions').select('status, content_version').eq('lesson_id', les!.id).order('version');
    expect(vers!.map((v) => [v.content_version, v.status])).toEqual([[1, 'archived'], [2, 'draft']]);

    const { data: imp } = await admin.from('content_imports').select('id').eq('lesson_version_id', r.lesson_version_id!).eq('outcome', 'created').single();
    await rpc(editor.c, 'rollback_content_import', { p_import_id: imp!.id });
    const { data: after } = await admin.from('lesson_versions').select('status').eq('id', r.lesson_version_id!).single();
    expect(after!.status).toBe('archived');
    await expect(rpc(editor.c, 'rollback_content_import', { p_import_id: imp!.id })).rejects.toThrow(/import_not_reversible/);
  });

  it('learners cannot read the import log or answer keys of drafts', async () => {
    const { data: log } = await learner.c.from('content_imports').select('id').limit(1);
    expect(log).toEqual([]);
    const { data: ex } = await learner.c.from('exercises').select('id').like('external_id', 'EN-PREA1-%').limit(1);
    expect(ex).toEqual([]);
  });

  it('rejects a bundle whose answer does not match its options', async () => {
    const bad = { ...structuredClone(bundles[0]), content_version: 99 };
    const e = bad.exercises.find((x) => (x as unknown as { type: string }).type === 'single_choice') as unknown as { answer: { option_id: string } };
    e.answer.option_id = 'zz';
    await expect(rpc(editor.c, 'import_canonical_lesson', { p_bundle: bad, p_dry_run: true })).rejects.toThrow(/invalid_import.*not one of the options/);
  });
});
