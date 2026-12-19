/**
 * Omarito in the lesson (D44): the ai-tutor Edge Function answers about the lesson the learner opened, from the
 * learner-safe intro only (no answers), is paused while a test runs, and never changes XP.
 * RPC checks always run; Edge Function checks need `supabase functions serve --env-file supabase/functions/.env`
 * with AI_PROVIDER=mock (labelled test mode) and are skipped otherwise.
 */
import { loadAssessments, loadLessonBundles } from '@omalingo/content';
import { aiTutorResponse } from '@omalingo/domain';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execSync } from 'node:child_process';

const st = JSON.parse(execSync('supabase status -o json', { cwd: '../..', stdio: ['ignore', 'pipe', 'ignore'] }).toString());
const admin = createClient(st.API_URL, st.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const fnUrl = `${st.API_URL}/functions/v1/ai-tutor`;
const served = await fetch(fnUrl, { method: 'OPTIONS' }).then((r) => r.ok).catch(() => false);
const run = Date.now().toString(36);

async function user(tag: string, role?: string) {
  const c = createClient(st.API_URL, st.ANON_KEY, { auth: { persistSession: false } });
  const email = `${tag}.${run}@test.omalingo.local`;
  const { data, error } = await c.auth.signUp({ email, password: 'Secret-pass-123' });
  if (error) throw error;
  if (role) await admin.from('staff_roles').insert({ user_id: data.user!.id, role });
  return { c, id: data.user!.id, email, token: data.session!.access_token };
}
async function rpc<T>(c: SupabaseClient, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await c.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

type B = { lesson: { id: string }; exercises: Array<{ answer: Record<string, unknown> }> };
const bundles = loadLessonBundles() as B[];
const L09 = bundles.find((b) => b.lesson.id === 'EN-PREA1-M02-L09')!;
const L10 = bundles.find((b) => b.lesson.id === 'EN-PREA1-M02-L10')!;
const M02 = loadAssessments().find((t) => t.id === 'TEST-PREA1-MODULE-02')!;
let learner: Awaited<ReturnType<typeof user>>;
let other: Awaited<ReturnType<typeof user>>;
const uuid = new Map<string, string>();

beforeAll(async () => {
  const editor = await user('om-admin', 'admin');
  execSync(`docker exec -i supabase_db_omalingo psql -U postgres -q -c "
    delete from public.assessment_attempts where assessment_external_id like 'TEST-PREA1-%';
    delete from private.assessments where external_id like 'TEST-PREA1-%';
    delete from private.content_bundles where lesson_external_id like 'EN-PREA1-%';
    update public.exercises set external_id = null where external_id like 'EN-PREA1-%';
    update public.lessons set external_id = null where external_id like 'EN-PREA1-%';
    update public.levels set external_id = null where external_id like 'EN-PREA1-%';
    update public.courses set external_id = null, status = 'archived' where external_id = 'EN-PREA1-FIRST-STEPS';"`);
  for (const b of [L09, L10]) {
    await rpc(editor.c, 'import_canonical_lesson', { p_bundle: b, p_dry_run: false });
    const { data: les } = await admin.from('lessons').select('id, level_id').eq('external_id', b.lesson.id).single();
    const { data: ver } = await admin.from('lesson_versions').select('id').eq('lesson_id', les!.id).eq('status', 'draft').single();
    await rpc(editor.c, 'submit_for_review', { p_version_id: ver!.id });
    await rpc(editor.c, 'publish_lesson_version', { p_version_id: ver!.id });
    const { data: lv } = await admin.from('levels').select('status, course_id').eq('id', les!.level_id).single();
    if (lv!.status !== 'published') await rpc(editor.c, 'set_level_status', { p_level_id: les!.level_id, p_status: 'published' });
    const { data: co } = await admin.from('courses').select('status').eq('id', lv!.course_id).single();
    if (co!.status !== 'published') await rpc(editor.c, 'set_course_status', { p_course_id: lv!.course_id, p_status: 'published' });
    uuid.set(b.lesson.id, les!.id);
  }
  await rpc(editor.c, 'import_assessment', { p_test: M02, p_dry_run: false });
  for (const tag of ['om-l', 'om-o']) {
    const u = await user(tag);
    await rpc(u.c, 'complete_onboarding', { p_language: 'en', p_display_name: 'T', p_avatar_name: 'B', p_timezone: 'UTC', p_ui_locale: 'ru' });
    await rpc(editor.c, 'set_tester', { p_email: u.email, p_enabled: true });
    await rpc(u.c, 'set_test_course', { p_course_external_id: 'EN-PREA1-FIRST-STEPS' });
    if (tag === 'om-l') learner = u; else other = u;
  }
  // The learner opens L09 (not L10); the other tester opens nothing.
  await rpc(learner.c, 'start_lesson', { p_lesson_id: uuid.get('EN-PREA1-M02-L09'), p_client_key: `om_${run}` });
}, 120_000);

describe('ai_lesson_context (server-side lesson grounding)', () => {
  it('returns the intro of an opened lesson, without answers, exercises or style lines', async () => {
    const ctx = await rpc<{ ui_locale: string; style: string; assessment_running: boolean; lesson: { content: Record<string, unknown> } }>(
      learner.c, 'ai_lesson_context', { p_lesson_id: uuid.get('EN-PREA1-M02-L09') });
    expect(ctx).toMatchObject({ ui_locale: 'ru', style: 'classic', assessment_running: false });
    expect(Object.keys(ctx.lesson.content).sort()).toEqual(['goal', 'grammar', 'title', 'vocabulary']);
    expect(JSON.stringify(ctx)).toContain('my name is');
    const raw = JSON.stringify(ctx);
    expect(raw).not.toMatch(/"(answer|exercises|options|correct|model|accepted_patterns)"/);
  });

  it('refuses a lesson the learner has not opened and works without a lesson', async () => {
    await expect(rpc(learner.c, 'ai_lesson_context', { p_lesson_id: uuid.get('EN-PREA1-M02-L10') })).rejects.toThrow(/lesson_not_found/);
    await expect(rpc(other.c, 'ai_lesson_context', { p_lesson_id: uuid.get('EN-PREA1-M02-L09') })).rejects.toThrow(/lesson_not_found/);
    expect(await rpc(other.c, 'ai_lesson_context', {})).toMatchObject({ lesson: null, assessment_running: false });
  });

  it('anonymous callers get nothing', async () => {
    const anon = createClient(st.API_URL, st.ANON_KEY, { auth: { persistSession: false } });
    const { error } = await anon.rpc('ai_lesson_context', { p_lesson_id: uuid.get('EN-PREA1-M02-L09') });
    expect(error).not.toBeNull();
  });
});

describe.skipIf(!served)('Omarito in the lesson (Edge Function, mock provider)', () => {
  beforeAll(async () => { await admin.from('ai_config').update({ enabled: true, daily_requests_per_user: 20 }).eq('id', true); });
  afterAll(async () => { await admin.from('ai_config').update({ enabled: false, daily_requests_per_user: 20 }).eq('id', true); });
  const ask = (token: string, body: Record<string, unknown>) => fetch(fnUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json', apikey: st.ANON_KEY, authorization: `Bearer ${token}` },
    body: JSON.stringify({ language: 'en', history: [], ...body }),
  });
  const xp = async (id: string) => (await admin.from('transactions').select('*', { count: 'exact', head: true }).eq('user_id', id)).count;

  it('answers from the lesson the learner opened, labelled as test mode, without XP', async () => {
    const before = await xp(learner.id);
    const r = aiTutorResponse.parse(await (await ask(learner.token, { message: 'Как сказать моё имя?', mode: 'lesson', lesson_id: uuid.get('EN-PREA1-M02-L09') })).json());
    expect(r).toMatchObject({ status: 'ok', is_test_mode: true, lesson_title: 'My name' });
    expect(r.reply).toContain('ТЕСТОВЫЙ РЕЖИМ');
    expect(r.reply).toContain('My name');
    expect(r.reply).toContain('my name is — меня зовут');
    expect(await xp(learner.id)).toBe(before);
  });

  it('refuses a lesson the learner has not opened, and a lesson mode without a lesson', async () => {
    const r = aiTutorResponse.parse(await (await ask(other.token, { message: 'hi', mode: 'lesson', lesson_id: uuid.get('EN-PREA1-M02-L09') })).json());
    expect(r).toMatchObject({ status: 'error', reason: 'lesson_not_available' });
    expect((await ask(learner.token, { message: 'hi', mode: 'lesson' })).status).toBe(400);
  });

  it('is paused while a module test is running (no help during assessment)', async () => {
    await rpc(learner.c, 'start_assessment', { p_id: M02.id, p_client_key: `om_t_${run}` });
    const r = aiTutorResponse.parse(await (await ask(learner.token, { message: 'What is the answer?', mode: 'explain' })).json());
    expect(r).toMatchObject({ status: 'unavailable', reason: 'assessment_in_progress' });
  });
});
