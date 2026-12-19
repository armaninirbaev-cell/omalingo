/** Mistakes review (spec §6): wrong lesson answers become reviewable; review is server-graded and rewards once. */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { completeLessonResponse, completeReviewResponse, journeyResponse, flattenLessons, startLessonResponse, startReviewResponse } from '@omalingo/domain';
import { beforeAll, describe, expect, it } from 'vitest';
import { execSync } from 'node:child_process';

const st = JSON.parse(execSync('supabase status -o json', { cwd: '../..', stdio: ['ignore', 'pipe', 'ignore'] }).toString());
const admin = createClient(st.API_URL, st.SERVICE_ROLE_KEY, { auth: { persistSession: false } });

async function user(tag: string) {
  const c = createClient(st.API_URL, st.ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await c.auth.signUp({ email: `${tag}.${Date.now()}@test.omalingo.local`, password: 'Secret-pass-123' });
  if (error) throw error;
  await c.rpc('complete_onboarding', { p_language: 'en', p_display_name: tag, p_avatar_name: 'B', p_timezone: 'UTC' });
  return { c, id: data.user!.id };
}
async function rpc<T>(c: SupabaseClient, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await c.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}
async function key(id: string): Promise<string> {
  const { data } = await admin.from('exercise_keys').select('accepted_answers').eq('exercise_id', id).single();
  return String((data!.accepted_answers as string[])[0]);
}
function answer(type: string, k: string, prompt: Record<string, unknown>, correct: boolean) {
  if (type === 'multiple_choice' || type === 'listening_choice') {
    return { choice: correct ? k : (prompt.options as Array<{ id: string }>).find((o) => o.id !== k)!.id };
  }
  if (type === 'word_order') return { tokens: correct ? k.split(' ') : k.split(' ').reverse() };
  return { text: correct ? k : 'nope' };
}

let A: Awaited<ReturnType<typeof user>>;
let B: Awaited<ReturnType<typeof user>>;
let wrongIds: string[] = [];

beforeAll(async () => {
  A = await user('rev-a');
  B = await user('rev-b');
});

describe('mistakes review', () => {
  it('no mistakes → honest error, summary 0', async () => {
    expect(await rpc(A.c, 'get_review_summary')).toMatchObject({ open_mistakes: 0 });
    await expect(rpc(A.c, 'start_review', { p_client_key: 'rev_empty_0001' })).rejects.toThrow(/no_mistakes_to_review/);
  });

  it('wrong answers in a lesson are recorded as mistakes', async () => {
    const j = journeyResponse.parse(await rpc(A.c, 'get_journey'));
    const first = flattenLessons(j)[0]!;
    const s = startLessonResponse.parse(await rpc(A.c, 'start_lesson', { p_lesson_id: first.id, p_client_key: 'rev_lesson_0001' }));
    // 1 wrong, rest correct → passes (≥60%) and leaves exactly one mistake.
    for (const [i, e] of s.exercises.entries()) {
      const k = await key(e.id);
      await rpc(A.c, 'submit_answer', { p_attempt_id: s.attempt_id, p_exercise_id: e.id, p_answer: answer(e.type, k, e.prompt, i !== 0) });
    }
    wrongIds = [s.exercises[0]!.id];
    completeLessonResponse.parse(await rpc(A.c, 'complete_lesson', { p_attempt_id: s.attempt_id }));
    expect(await rpc(A.c, 'get_review_summary')).toMatchObject({ open_mistakes: 1 });
  });

  it('B cannot see A mistakes or review A session', async () => {
    const { data } = await B.c.from('user_mistakes').select('*').eq('user_id', A.id);
    expect(data ?? []).toHaveLength(0);
    await expect(rpc(B.c, 'start_review', { p_client_key: 'rev_b_0000001' })).rejects.toThrow(/no_mistakes_to_review/);
  });

  it('review: idempotent start, wrong answer keeps mistake open, nothing rewarded for wrong', async () => {
    const s1 = startReviewResponse.parse(await rpc(A.c, 'start_review', { p_client_key: 'rev_session_01' }));
    const s2 = startReviewResponse.parse(await rpc(A.c, 'start_review', { p_client_key: 'rev_session_01' }));
    expect(s1.session_id).toBe(s2.session_id);
    expect(s1.exercises.map((e) => e.id)).toEqual(wrongIds);
    expect(JSON.stringify(s1.exercises)).not.toMatch(/accepted_answers/);
    const e = s1.exercises[0]!;
    const r = await rpc<{ is_correct: boolean }>(A.c, 'submit_review_answer', { p_session_id: s1.session_id, p_exercise_id: e.id, p_answer: answer(e.type, await key(e.id), e.prompt, false) });
    expect(r.is_correct).toBe(false);
    const done = completeReviewResponse.parse(await rpc(A.c, 'complete_review', { p_session_id: s1.session_id }));
    expect(done).toMatchObject({ correct: 0, total: 1, xp_awarded: 0, open_mistakes: 1 });
  });

  it('B cannot answer A review session', async () => {
    const { data } = await admin.from('review_sessions').select('id').eq('user_id', A.id).limit(1).single();
    await expect(rpc(B.c, 'complete_review', { p_session_id: data!.id })).rejects.toThrow(/attempt_not_found/);
  });

  it('correct review resolves the mistake, rewards XP exactly once', async () => {
    const before = await rpc<{ wallet: { xp: number } }>(A.c, 'get_home');
    const s = startReviewResponse.parse(await rpc(A.c, 'start_review', { p_client_key: 'rev_session_02' }));
    const e = s.exercises[0]!;
    await rpc(A.c, 'submit_review_answer', { p_session_id: s.session_id, p_exercise_id: e.id, p_answer: answer(e.type, await key(e.id), e.prompt, true) });
    await Promise.all([1, 2, 3].map(() => rpc(A.c, 'complete_review', { p_session_id: s.session_id })));
    const done = completeReviewResponse.parse(await rpc(A.c, 'complete_review', { p_session_id: s.session_id }));
    expect(done).toMatchObject({ correct: 1, xp_awarded: 1, open_mistakes: 0 });
    const after = await rpc<{ wallet: { xp: number } }>(A.c, 'get_home');
    expect(after.wallet.xp - before.wallet.xp).toBe(1);
    await expect(rpc(A.c, 'start_review', { p_client_key: 'rev_session_03' })).rejects.toThrow(/no_mistakes_to_review/);
  });

  it('cannot submit an exercise that is not part of the session', async () => {
    const { data } = await admin.from('review_sessions').select('id').eq('user_id', A.id).limit(1).single();
    const { data: other } = await admin.from('exercises').select('id').neq('id', wrongIds[0]!).limit(1).single();
    await expect(rpc(A.c, 'submit_review_answer', { p_session_id: data!.id, p_exercise_id: other!.id, p_answer: { choice: 'a' } }))
      .rejects.toThrow(/exercise_not_found/);
  });
});
