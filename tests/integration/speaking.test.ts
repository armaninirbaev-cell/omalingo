/**
 * «Скажи вслух» (D34): recognition runs on the learner's phone, the server grades text only.
 * - voice answers carry up to 5 recognised alternatives; any matching one counts;
 * - typed fallback (no microphone / Expo Go) is graded too but earns no VOICE points;
 * - speaking lessons can now be published and imported.
 */
import { LESSON_IMPORT_FORMAT, startLessonResponse, validateLessonImport } from '@omalingo/domain';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execSync } from 'node:child_process';

const st = JSON.parse(execSync('supabase status -o json', { cwd: '../..', stdio: ['ignore', 'pipe', 'ignore'] }).toString());
const admin = createClient(st.API_URL, st.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const run = Date.now().toString(36);
const LANG = 'ru';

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
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

const say = (target: string) => ({
  type: 'speaking', skill: 'speaking',
  prompt: { question: 'Скажите вслух', target_text: target, speech_lang: 'ru-RU' },
  answers: [target],
});
const mc = { type: 'multiple_choice', skill: 'vocabulary', prompt: { question: 'Привет = ?', options: [{ id: 'a', text: 'Hello' }, { id: 'b', text: 'Bye' }] }, answers: ['a'] };

let owner: Awaited<ReturnType<typeof user>>;
let A: Awaited<ReturnType<typeof user>>;
let B: Awaited<ReturnType<typeof user>>;
let lessonId = '';

beforeAll(async () => {
  owner = await user('spk-admin', 'admin');
  await admin.from('courses').update({ status: 'archived' }).eq('target_language_code', LANG);
  const course = await rpc<string>(owner.c, 'create_course', { p_language: LANG, p_cefr: 'A1', p_title: `Speaking test ${run}` });
  const level = await rpc<string>(owner.c, 'create_level', { p_course_id: course, p_world: 'NOVA', p_title: 'Say it', p_description: '' });
  const file = JSON.stringify({ format: LESSON_IMPORT_FORMAT, lessons: [{ title: `Speak ${run}`, objective: 'Говорить', exercises: [say('Добрый день'), say('Меня зовут Анна'), mc] }] });
  const v = validateLessonImport(file);
  if (!v.ok) throw new Error(v.errors.join('\n'));
  const res = await rpc<{ lesson_ids: string[] }>(owner.c, 'import_lessons', { p_level_id: level, p_lessons: v.lessons, p_source: 'manual' });
  lessonId = res.lesson_ids[0]!;
  const { data: ver } = await admin.from('lesson_versions').select('id').eq('lesson_id', lessonId).single();
  await rpc(owner.c, 'submit_for_review', { p_version_id: ver!.id });
  await rpc(owner.c, 'publish_lesson_version', { p_version_id: ver!.id });
  await rpc(owner.c, 'set_level_status', { p_level_id: level, p_status: 'published' });
  await rpc(owner.c, 'set_course_status', { p_course_id: course, p_status: 'published' });
  await rpc(owner.c, 'set_language_status', { p_code: LANG, p_status: 'available' });

  for (const [tag, set] of [['spk-a', (u: typeof A) => (A = u)], ['spk-b', (u: typeof B) => (B = u)]] as const) {
    const u = await user(tag);
    await rpc(u.c, 'complete_onboarding', { p_language: LANG, p_display_name: tag, p_avatar_name: 'B', p_timezone: 'UTC' });
    set(u);
  }
});

afterAll(async () => {
  await admin.from('languages').update({ status: 'coming_soon' }).eq('code', LANG);
  await admin.from('courses').update({ status: 'archived' }).eq('target_language_code', LANG);
});

async function playLesson(u: typeof A, speakingAnswer: (target: string, i: number) => unknown) {
  const s = startLessonResponse.parse(await rpc(u.c, 'start_lesson', { p_lesson_id: lessonId, p_client_key: `spk_${u.id.slice(0, 8)}_0001` }));
  const results: boolean[] = [];
  let i = 0;
  for (const e of s.exercises) {
    const answer = e.type === 'speaking' ? speakingAnswer(String(e.prompt.target_text), i++) : { choice: 'a' };
    const r = await rpc<{ is_correct: boolean }>(u.c, 'submit_answer', { p_attempt_id: s.attempt_id, p_exercise_id: e.id, p_answer: answer });
    results.push(r.is_correct);
  }
  await rpc(u.c, 'complete_lesson', { p_attempt_id: s.attempt_id });
  const { data } = await admin.from('language_profiles').select('speaking_points').eq('user_id', u.id).eq('language_code', LANG).single();
  return { results, speaking: data!.speaking_points as number, exercises: s.exercises };
}

describe('speaking exercises', () => {
  it('learner sees the speaking prompt but never the answer key', async () => {
    const s = startLessonResponse.parse(await rpc(A.c, 'start_lesson', { p_lesson_id: lessonId, p_client_key: `spk_peek_${run}` }));
    const sp = s.exercises.filter((e) => e.type === 'speaking');
    expect(sp).toHaveLength(2);
    expect(sp[0]!.prompt).toMatchObject({ target_text: 'Добрый день', speech_lang: 'ru-RU' });
    expect(JSON.stringify(s)).not.toContain('accepted_answers');
  });

  it('voice: any recognised alternative may match; VOICE points granted', async () => {
    const r = await playLesson(A, (target, i) => i === 0
      ? { mode: 'voice', texts: ['добрый пень', `${target.toUpperCase()}!`] }
      : { mode: 'voice', texts: ['совсем другое'] });
    expect(r.results).toEqual([true, false, true]);
    expect(r.speaking).toBe(1);
  });

  it('typed fallback is graded but earns no VOICE points', async () => {
    const r = await playLesson(B, (target) => ({ mode: 'typed', text: target }));
    expect(r.results).toEqual([true, true, true]);
    expect(r.speaking).toBe(0);
  });

  it('rejects malformed voice answers', async () => {
    const s = startLessonResponse.parse(await rpc(A.c, 'start_lesson', { p_lesson_id: lessonId, p_client_key: `spk_bad_${run}` }));
    const sp = s.exercises.find((e) => e.type === 'speaking')!;
    const six = Array.from({ length: 6 }, () => 'Добрый день');
    const r = await rpc<{ is_correct: boolean }>(A.c, 'submit_answer', { p_attempt_id: s.attempt_id, p_exercise_id: sp.id, p_answer: { mode: 'voice', texts: six } });
    expect(r.is_correct).toBe(false);
  });
});
