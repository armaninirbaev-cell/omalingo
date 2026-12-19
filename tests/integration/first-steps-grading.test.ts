/**
 * FIRST STEPS grading (D37): server-side checks of all 8 types, no key leaks before answering,
 * mastery rule (7/8 closed + both open tasks), typed speaking = practice only, no double XP on replay.
 */
import { loadLessonBundles } from '@omalingo/content';
import { completeLessonResponse, startLessonResponse } from '@omalingo/domain';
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

type Ex = { id: string; type: string; answer: Record<string, unknown>; payload: Record<string, unknown> };
const bundles = loadLessonBundles() as Array<{ lesson: { id: string; exercise_ids: string[] }; exercises: Ex[] }>;
const L01 = bundles[0]!;
const keyOf = new Map(L01.exercises.map((e) => [e.id, e]));

/** A correct answer in the client's wire format, built from the canonical key (test-only knowledge). */
function correct(e: Ex): unknown {
  switch (e.type) {
    case 'single_choice': case 'fill_gap': return { option_id: e.answer.option_id };
    case 'true_false': return { value: e.answer.value };
    case 'order': case 'word_builder': return { token_ids: e.answer.token_ids };
    case 'match': return { pairs: e.answer.pairs };
    case 'writing': return { text: String(e.answer.model) };
    case 'speaking': return { mode: 'voice', texts: ['something else', String(e.answer.model)] };
    default: throw new Error(e.type);
  }
}
function wrong(e: Ex): unknown {
  switch (e.type) {
    case 'single_choice': case 'fill_gap': return { option_id: 'nope' };
    case 'true_false': return { value: !e.answer.value };
    case 'order': case 'word_builder': return { token_ids: [...(e.answer.token_ids as string[])].reverse() };
    case 'match': return { pairs: (e.answer.pairs as string[][]).map(([l], i, a) => [l, a[(i + 1) % a.length]![1]]) };
    default: return { text: 'zzz' };
  }
}

let editor: Awaited<ReturnType<typeof user>>;
let courseId = '';

let lessonId = '';

async function learnerOnFirstSteps(tag: string) {
  const u = await user(tag);
  await rpc(u.c, 'complete_onboarding', { p_language: 'en', p_display_name: tag, p_avatar_name: 'B', p_timezone: 'UTC' });
  await rpc(editor.c, 'set_tester', { p_email: `${tag}.${run}@test.omalingo.local`, p_enabled: true });
  await rpc(u.c, 'set_test_course', { p_course_external_id: 'EN-PREA1-FIRST-STEPS' });
  return u;
}
async function start(u: { c: SupabaseClient }, key: string) {
  return startLessonResponse.parse(await rpc(u.c, 'start_lesson', { p_lesson_id: lessonId, p_client_key: key }));
}
const extOf = new Map<string, string>();

beforeAll(async () => {
  editor = await user('fsg-admin', 'admin');
  execSync(`docker exec -i supabase_db_omalingo psql -U postgres -q -c "
    delete from private.content_bundles where lesson_external_id like 'EN-PREA1-%';
    update public.exercises set external_id = null where external_id like 'EN-PREA1-%';
    update public.lessons set external_id = null where external_id like 'EN-PREA1-%';
    update public.levels set external_id = null where external_id like 'EN-PREA1-%';
    update public.courses set external_id = null, status = 'archived' where external_id = 'EN-PREA1-FIRST-STEPS';"`);
  await rpc(editor.c, 'import_canonical_lesson', { p_bundle: L01, p_dry_run: false });
  const { data: les } = await admin.from('lessons').select('id, level_id, levels(course_id)').eq('external_id', L01.lesson.id).single();
  lessonId = les!.id; courseId = (les!.levels as unknown as { course_id: string }).course_id;
  const { data: ver } = await admin.from('lesson_versions').select('id').eq('lesson_id', lessonId).eq('status', 'draft').single();
  await rpc(editor.c, 'submit_for_review', { p_version_id: ver!.id });
  await rpc(editor.c, 'publish_lesson_version', { p_version_id: ver!.id });
  await rpc(editor.c, 'set_level_status', { p_level_id: les!.level_id, p_status: 'published' });
  await rpc(editor.c, 'set_course_status', { p_course_id: courseId, p_status: 'published' });
  const { data: exs } = await admin.from('exercises').select('id, external_id').eq('lesson_version_id', ver!.id);
  for (const e of exs!) extOf.set(e.id, e.external_id as string);
});

describe('FIRST STEPS grading', () => {
  it('learner gets DTOs without keys; every type is graded on the server', async () => {
    const u = await learnerOnFirstSteps('fsg-a');
    const s = await start(u, `fsg_a_${run}`);
    expect(s.exercises).toHaveLength(10);
    expect(JSON.stringify(s)).not.toMatch(/option_id|token_ids|"pairs"|accepted_patterns|criteria|feedback/);
    for (const e of s.exercises) {
      const k = keyOf.get(extOf.get(e.id)!)!;
      const r = await rpc<{ is_correct: boolean; correct_answer: unknown; explanation: string }>(u.c, 'submit_answer',
        { p_attempt_id: s.attempt_id, p_exercise_id: e.id, p_answer: correct(k) });
      expect([k.type, r.is_correct]).toEqual([k.type, true]);
      expect(r.explanation).toBeTruthy();
      if (k.type === 'writing' || k.type === 'speaking') expect(r.correct_answer).toEqual({ model: k.answer.model });
    }
    const done = completeLessonResponse.parse(await rpc(u.c, 'complete_lesson', { p_attempt_id: s.attempt_id }));
    expect(done.passed).toBe(true);
    const raw = await rpc<{ mastered: boolean; pending_skills: string[]; xp_awarded: number }>(u.c, 'complete_lesson', { p_attempt_id: s.attempt_id });
    expect(raw).toMatchObject({ mastered: true, pending_skills: [] });
    expect(raw.xp_awarded).toBe(done.xp_awarded); // replay: same result, no second grant
    const { count } = await admin.from('transactions').select('*', { count: 'exact', head: true }).eq('user_id', u.id).eq('reason', 'lesson_completed').eq('currency', 'xp');
    expect(count).toBe(1);
  });

  it('wrong answers of every type are rejected, malformed ones too', async () => {
    const u = await learnerOnFirstSteps('fsg-b');
    const s = await start(u, `fsg_b_${run}`);
    for (const e of s.exercises) {
      const k = keyOf.get(extOf.get(e.id)!)!;
      const r = await rpc<{ is_correct: boolean }>(u.c, 'submit_answer', { p_attempt_id: s.attempt_id, p_exercise_id: e.id, p_answer: wrong(k) });
      expect([k.type, r.is_correct]).toEqual([k.type, false]);
    }
    const done = await rpc<{ passed: boolean; xp_awarded: number }>(u.c, 'complete_lesson', { p_attempt_id: s.attempt_id });
    expect(done).toMatchObject({ passed: false, xp_awarded: 0 });
  });

  it('7 of 8 closed + both open tasks passes; typed speaking passes the lesson but is not speaking mastery', async () => {
    const u = await learnerOnFirstSteps('fsg-c');
    const s = await start(u, `fsg_c_${run}`);
    let wrongOnce = false;
    for (const e of s.exercises) {
      const k = keyOf.get(extOf.get(e.id)!)!;
      let ans = correct(k);
      if (!wrongOnce && !['writing', 'speaking'].includes(k.type)) { ans = wrong(k); wrongOnce = true; }
      if (k.type === 'speaking') ans = { mode: 'typed', text: String(k.answer.model) };
      await rpc(u.c, 'submit_answer', { p_attempt_id: s.attempt_id, p_exercise_id: e.id, p_answer: ans });
    }
    const r = await rpc<{ passed: boolean; mastered: boolean; pending_skills: string[] }>(u.c, 'complete_lesson', { p_attempt_id: s.attempt_id });
    expect(r).toMatchObject({ passed: true, mastered: false, pending_skills: ['speaking'] });
    const { data: ev } = await admin.from('exercise_attempts').select('evidence').eq('attempt_id', s.attempt_id).not('evidence', 'is', null);
    // listening tasks record 'audio' since D39; open tasks record text / text_fallback
    expect(ev!.map((x) => x.evidence).filter((e) => e !== 'audio').sort()).toEqual(['text', 'text_fallback']);
  });

  it('6 of 8 closed fails even with both open tasks', async () => {
    const u = await learnerOnFirstSteps('fsg-d');
    const s = await start(u, `fsg_d_${run}`);
    let wrongs = 0;
    for (const e of s.exercises) {
      const k = keyOf.get(extOf.get(e.id)!)!;
      const ans = wrongs < 2 && !['writing', 'speaking'].includes(k.type) ? (wrongs++, wrong(k)) : correct(k);
      await rpc(u.c, 'submit_answer', { p_attempt_id: s.attempt_id, p_exercise_id: e.id, p_answer: ans });
    }
    expect((await rpc<{ passed: boolean }>(u.c, 'complete_lesson', { p_attempt_id: s.attempt_id })).passed).toBe(false);
  });

  it('order/word_builder accepts the same visible letters in another id order; rejects reused tokens', async () => {
    const sql = (q: string) => execSync(`docker exec -i supabase_db_omalingo psql -U postgres -tA -c "${q}"`).toString().trim();
    const prompt = `{\\"tokens\\":[{\\"id\\":\\"t0\\",\\"text\\":\\"L\\"},{\\"id\\":\\"t1\\",\\"text\\":\\"O\\"},{\\"id\\":\\"t2\\",\\"text\\":\\"O\\"},{\\"id\\":\\"t3\\",\\"text\\":\\"K\\"}]}`;
    const key = `{\\"token_ids\\":[\\"t0\\",\\"t1\\",\\"t2\\",\\"t3\\"]}`;
    expect(sql(`select private.grade_structured('word_builder', '{\\"token_ids\\":[\\"t0\\",\\"t2\\",\\"t1\\",\\"t3\\"]}', '${key}', '${prompt}')`)).toBe('t');
    expect(sql(`select private.grade_structured('word_builder', '{\\"token_ids\\":[\\"t0\\",\\"t1\\",\\"t1\\",\\"t3\\"]}', '${key}', '${prompt}')`)).toBe('f');
    expect(sql(`select private.grade_structured('true_false', '{\\"value\\":\\"true\\"}', '{\\"value\\":true}', '{}')`)).toBe('f');
  });
});
