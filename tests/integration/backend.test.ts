/**
 * End-to-end backend checks against the LOCAL Supabase stack (`supabase start` + `supabase db reset`).
 * Covers MVP acceptance criteria (spec §14) and threat model items (spec §19):
 * isolation between users, double rewards, unlock rules, answer-key secrecy,
 * publishing workflow, mission claims, streak, evolution, account deletion.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { completeLessonResponse, homeResponse, journeyResponse, normalizeAnswer, startLessonResponse, flattenLessons } from '@omalingo/domain';
import { beforeAll, describe, expect, it } from 'vitest';
import { execSync } from 'node:child_process';

function localEnv(): { url: string; anon: string; service: string } {
  const url = process.env.SUPABASE_URL;
  const anon = process.env.SUPABASE_ANON_KEY;
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (url && anon && service) return { url, anon, service };
  // Local dev convenience: read from the running local stack (never production).
  const st = JSON.parse(execSync('supabase status -o json', { cwd: '../..', stdio: ['ignore', 'pipe', 'ignore'] }).toString());
  return { url: st.API_URL, anon: st.ANON_KEY, service: st.SERVICE_ROLE_KEY };
}

const env = localEnv();
const admin = createClient(env.url, env.service, { auth: { persistSession: false } });
const run = Date.now().toString(36);

async function newUser(tag: string): Promise<{ client: SupabaseClient; id: string; email: string; password: string }> {
  const email = `${tag}.${run}@test.omalingo.local`;
  const password = `Pw-${run}-${tag}-123!`;
  const client = createClient(env.url, env.anon, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email, password });
  if (error) throw error;
  if (!data.session) {
    const r = await client.auth.signInWithPassword({ email, password });
    if (r.error) throw r.error;
  }
  return { client, id: data.user!.id, email, password };
}

async function rpc<T = unknown>(c: SupabaseClient, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await c.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

async function keyFor(exerciseId: string): Promise<unknown[]> {
  const { data, error } = await admin.from('exercise_keys').select('accepted_answers').eq('exercise_id', exerciseId).single();
  if (error) throw error;
  return data.accepted_answers as unknown[];
}

function answerFor(type: string, accepted: unknown[], prompt: Record<string, unknown>, correct = true): Record<string, unknown> {
  const first = String(accepted[0]);
  if (type === 'multiple_choice' || type === 'listening_choice') {
    if (correct) return { choice: first };
    const opts = prompt.options as Array<{ id: string }>;
    return { choice: opts.find((o) => o.id !== first)!.id };
  }
  if (type === 'word_order') return { tokens: correct ? first.split(' ') : first.split(' ').reverse() };
  return { text: correct ? first : 'definitely wrong' };
}

async function playLesson(c: SupabaseClient, lessonId: string, opts: { wrong?: number } = {}) {
  const key = `att_${Math.random().toString(36).slice(2)}${Date.now()}`;
  const started = startLessonResponse.parse(await rpc(c, 'start_lesson', { p_lesson_id: lessonId, p_client_key: key }));
  let wrongLeft = opts.wrong ?? 0;
  for (const ex of started.exercises) {
    const acc = await keyFor(ex.id);
    const correct = wrongLeft-- <= 0;
    await rpc(c, 'submit_answer', { p_attempt_id: started.attempt_id, p_exercise_id: ex.id, p_answer: answerFor(ex.type, acc, ex.prompt, correct) });
  }
  const done = completeLessonResponse.parse(await rpc(c, 'complete_lesson', { p_attempt_id: started.attempt_id }));
  return { started, done, key };
}

let A: Awaited<ReturnType<typeof newUser>>;
let B: Awaited<ReturnType<typeof newUser>>;
let lessonIds: string[] = [];

beforeAll(async () => {
  A = await newUser('alice');
  B = await newUser('bob');
});

describe('onboarding & language profiles', () => {
  it('new account starts with an empty wallet, CUB hero and not-started onboarding', async () => {
    const home = homeResponse.parse(await rpc(A.client, 'get_home'));
    expect(home.wallet).toEqual({ xp: 0, lingo: 0, tickets: 0 });
    expect(home.avatar.stage).toBe('CUB');
    expect(home.profile.onboarding_status).toBe('not_started');
  });

  it('rejects languages that are not available yet (no fake courses)', async () => {
    await expect(rpc(A.client, 'complete_onboarding', {
      p_language: 'es', p_display_name: 'A', p_avatar_name: 'Snow', p_timezone: 'Asia/Almaty',
    })).rejects.toThrow(/language_not_available/);
  });

  it('rejects an invalid timezone', async () => {
    await expect(rpc(A.client, 'complete_onboarding', {
      p_language: 'en', p_display_name: 'A', p_avatar_name: 'Snow', p_timezone: 'Mars/Olympus',
    })).rejects.toThrow(/invalid_timezone/);
  });

  it('completes onboarding with English and Start from zero (CEFR not assessed)', async () => {
    await rpc(A.client, 'complete_onboarding', {
      p_language: 'en', p_display_name: 'Alice', p_avatar_name: 'Snowy', p_timezone: 'Asia/Almaty', p_learning_goal: 'travel',
    });
    await rpc(B.client, 'complete_onboarding', {
      p_language: 'en', p_display_name: 'Bob', p_avatar_name: 'Ice', p_timezone: 'America/New_York',
    });
    const home = homeResponse.parse(await rpc(A.client, 'get_home'));
    expect(home.profile.onboarding_status).toBe('completed');
    expect(home.avatar.name).toBe('Snowy');
    expect(home.languages).toEqual([{ code: 'en', cefr: null, cefr_source: 'start_from_zero', xp: 0 }]);
  });
});

describe('journey map & unlock rules', () => {
  it('shows NOVA with the first lesson available and the rest locked', async () => {
    const j = journeyResponse.parse(await rpc(A.client, 'get_journey', { p_language: 'en' }));
    expect(j.course?.is_seed).toBe(true);
    expect(j.worlds.map((w) => w.code)).toEqual(['NOVA', 'LEXORA', 'SONARA', 'VERBIA', 'DIALOGA', 'VIVORA', 'FLUENTA', 'OMNIA']);
    const lessons = flattenLessons(j);
    lessonIds = lessons.map((l) => l.id);
    expect(lessons.length).toBeGreaterThanOrEqual(5);
    expect(lessons[0]!.state).toBe('available');
    expect(lessons.slice(1).every((l) => l.state === 'locked')).toBe(true);
  });

  it('refuses to start a locked lesson (server-side check)', async () => {
    await expect(rpc(A.client, 'start_lesson', { p_lesson_id: lessonIds[1], p_client_key: 'att_locked_attempt_1' }))
      .rejects.toThrow(/lesson_locked/);
  });
});

describe('answer keys are secret', () => {
  it('learner cannot read exercise_keys', async () => {
    const { data } = await A.client.from('exercise_keys').select('*');
    expect(data ?? []).toHaveLength(0);
  });
  it('exercise payload does not contain accepted answers', async () => {
    const s = startLessonResponse.parse(await rpc(A.client, 'start_lesson', { p_lesson_id: lessonIds[0], p_client_key: 'att_peek_key_0001' }));
    expect(JSON.stringify(s.exercises)).not.toMatch(/accepted_answers|explanation/);
  });
});

describe('lesson completion, rewards and idempotency', () => {
  let attemptId = '';
  it('start_lesson is idempotent for the same client key', async () => {
    const a = startLessonResponse.parse(await rpc(A.client, 'start_lesson', { p_lesson_id: lessonIds[0], p_client_key: 'att_same_key_0001' }));
    const b = startLessonResponse.parse(await rpc(A.client, 'start_lesson', { p_lesson_id: lessonIds[0], p_client_key: 'att_same_key_0001' }));
    expect(a.attempt_id).toBe(b.attempt_id);
    attemptId = a.attempt_id;
  });

  it('cannot complete before answering every exercise', async () => {
    await expect(rpc(A.client, 'complete_lesson', { p_attempt_id: attemptId })).rejects.toThrow(/lesson_incomplete/);
  });

  it('grades on the server, first answer counts, gives feedback', async () => {
    const s = startLessonResponse.parse(await rpc(A.client, 'start_lesson', { p_lesson_id: lessonIds[0], p_client_key: 'att_same_key_0001' }));
    const ex = s.exercises[0]!;
    const acc = await keyFor(ex.id);
    const wrong = await rpc<{ is_correct: boolean; explanation: string }>(A.client, 'submit_answer', {
      p_attempt_id: attemptId, p_exercise_id: ex.id, p_answer: answerFor(ex.type, acc, ex.prompt, false) });
    expect(wrong.is_correct).toBe(false);
    expect(wrong.explanation).toBeTruthy();
    const retry = await rpc<{ is_correct: boolean }>(A.client, 'submit_answer', {
      p_attempt_id: attemptId, p_exercise_id: ex.id, p_answer: answerFor(ex.type, acc, ex.prompt, true) });
    expect(retry.is_correct).toBe(false); // replay can't flip the first result
    for (const e of s.exercises.slice(1)) {
      const k = await keyFor(e.id);
      const r = await rpc<{ is_correct: boolean }>(A.client, 'submit_answer', {
        p_attempt_id: attemptId, p_exercise_id: e.id, p_answer: answerFor(e.type, k, e.prompt, true) });
      expect(r.is_correct).toBe(true);
    }
  });

  it('completing awards XP + Lingo exactly once (retry does not duplicate)', async () => {
    const first = completeLessonResponse.parse(await rpc(A.client, 'complete_lesson', { p_attempt_id: attemptId }));
    expect(first.passed).toBe(true);
    expect(first.first_completion).toBe(true);
    expect(first.xp_awarded).toBe(10);
    expect(first.coins_awarded).toBe(5);
    expect(first.streak).toBe(1);
    const again = completeLessonResponse.parse(await rpc(A.client, 'complete_lesson', { p_attempt_id: attemptId }));
    expect(again.xp_awarded).toBe(10);
    expect(again.wallet).toEqual({ xp: 10, lingo: 5 });
    const { data: tx } = await A.client.from('transactions').select('currency, amount');
    expect(tx).toHaveLength(2);
  });

  it('concurrent completion requests still reward once', async () => {
    const s = startLessonResponse.parse(await rpc(A.client, 'start_lesson', { p_lesson_id: lessonIds[1], p_client_key: 'att_concurrent_01' }));
    for (const e of s.exercises) {
      const k = await keyFor(e.id);
      await rpc(A.client, 'submit_answer', { p_attempt_id: s.attempt_id, p_exercise_id: e.id, p_answer: answerFor(e.type, k, e.prompt) });
    }
    await Promise.all([1, 2, 3, 4].map(() => rpc(A.client, 'complete_lesson', { p_attempt_id: s.attempt_id })));
    const home = homeResponse.parse(await rpc(A.client, 'get_home'));
    expect(home.wallet.xp).toBe(20);
    expect(home.wallet.lingo).toBe(10);
  });

  it('map is updated and progress persists for a fresh session (restart)', async () => {
    const fresh = createClient(env.url, env.anon, { auth: { persistSession: false } });
    await fresh.auth.signInWithPassword({ email: A.email, password: A.password });
    const j = journeyResponse.parse(await rpc(fresh, 'get_journey'));
    const l = flattenLessons(j);
    expect(l[0]!.state).toBe('completed');
    expect(l[1]!.state).toBe('completed');
    expect(l[2]!.state).toBe('available');
    const home = homeResponse.parse(await rpc(fresh, 'get_home'));
    expect(home.stats.ear).toBeGreaterThan(0);
    expect(home.languages[0]!.xp).toBe(20);
  });

  it('a failed lesson gives no reward and does not unlock', async () => {
    const { done } = await playLesson(B.client, lessonIds[0]!, { wrong: 3 });
    expect(done.passed).toBe(false);
    expect(done.xp_awarded).toBe(0);
    const j = journeyResponse.parse(await rpc(B.client, 'get_journey'));
    expect(flattenLessons(j)[0]!.state).toBe('available');
  });

  it('repeating a completed lesson gives only the small repeat XP and no coins', async () => {
    const { done } = await playLesson(A.client, lessonIds[0]!);
    expect(done.first_completion).toBe(false);
    expect(done.xp_awarded).toBe(2);
    expect(done.coins_awarded).toBe(0);
  });
});

describe('evolution', () => {
  it('hero evolves CUB → SCOUT after 3 lessons and 30 XP (placeholder thresholds)', async () => {
    const { done } = await playLesson(A.client, lessonIds[2]!);
    expect(done.stage_before).toBe('CUB');
    expect(done.stage).toBe('SCOUT');
  });
});

describe('streak (local calendar day)', () => {
  it('extends when the previous learning day was yesterday, resets after a gap', async () => {
    // Simulate "yesterday" via service role (time travel for test only).
    const home = homeResponse.parse(await rpc(A.client, 'get_home'));
    const y = new Date(`${home.today}T00:00:00Z`); y.setUTCDate(y.getUTCDate() - 1);
    await admin.from('streaks').update({ current_count: 4, last_activity_date: y.toISOString().slice(0, 10) }).eq('user_id', A.id);
    const r1 = await playLesson(A.client, lessonIds[0]!);
    expect(r1.done.streak).toBe(5);
    expect(r1.done.streak_extended).toBe(true);
    const old = new Date(y); old.setUTCDate(old.getUTCDate() - 3);
    await admin.from('streaks').update({ current_count: 9, last_activity_date: old.toISOString().slice(0, 10) }).eq('user_id', A.id);
    const shown = homeResponse.parse(await rpc(A.client, 'get_home'));
    expect(shown.streak.current).toBe(0); // broken streak is shown honestly, no punishment beyond reset
    const r2 = await playLesson(A.client, lessonIds[0]!);
    expect(r2.done.streak).toBe(1);
  });
});

describe('daily missions', () => {
  it('claims a completed mission once; unmet missions cannot be claimed', async () => {
    const before = homeResponse.parse(await rpc(A.client, 'get_home'));
    const first = await rpc<{ newly_claimed: boolean; coins_awarded: number }>(A.client, 'claim_mission_reward', { p_mission_code: 'daily_one_lesson' });
    expect(first.newly_claimed).toBe(true);
    const again = await rpc<{ newly_claimed: boolean; coins_awarded: number }>(A.client, 'claim_mission_reward', { p_mission_code: 'daily_one_lesson' });
    expect(again.newly_claimed).toBe(false);
    expect(again.coins_awarded).toBe(0);
    const after = homeResponse.parse(await rpc(A.client, 'get_home'));
    expect(after.wallet.lingo - before.wallet.lingo).toBe(5);
    await expect(rpc(B.client, 'claim_mission_reward', { p_mission_code: 'daily_one_lesson' })).rejects.toThrow(/mission_not_completed/);
  });
});

describe('isolation between users & privilege escalation', () => {
  it('B cannot read A private rows', async () => {
    for (const table of ['wallets', 'transactions', 'lesson_attempts', 'language_profiles', 'streaks', 'avatars']) {
      const { data } = await B.client.from(table).select('*').eq('user_id', A.id);
      expect(data ?? [], table).toHaveLength(0);
    }
    const { data: p } = await B.client.from('profiles').select('*').eq('id', A.id);
    expect(p ?? []).toHaveLength(0);
  });

  it("B cannot answer or complete A's attempt", async () => {
    const { data: att } = await admin.from('lesson_attempts').select('id').eq('user_id', A.id).limit(1).single();
    await expect(rpc(B.client, 'complete_lesson', { p_attempt_id: att!.id })).rejects.toThrow(/attempt_not_found/);
  });

  it('A cannot modify own wallet, XP, onboarding status, stage or grant staff roles', async () => {
    const w = await A.client.from('wallets').update({ lingo_coins: 999999 }).eq('user_id', A.id).select();
    expect(w.error ?? (w.data?.length === 0 ? 'no rows' : null)).toBeTruthy();
    const p = await A.client.from('profiles').update({ onboarding_status: 'not_started' }).eq('id', A.id).select();
    expect(p.error).toBeTruthy();
    const a = await A.client.from('avatars').update({ stage: 'LEGEND' }).eq('user_id', A.id).select();
    expect(a.error).toBeTruthy();
    const s = await A.client.from('staff_roles').insert({ user_id: A.id, role: 'owner' });
    expect(s.error).toBeTruthy();
    const t = await A.client.from('transactions').insert({ user_id: A.id, currency: 'xp', amount: 100, balance_after: 100, reason: 'x', source_type: 'x', idempotency_key: 'hack' });
    expect(t.error).toBeTruthy();
    await expect(rpc(A.client, 'grant_staff_role', { p_user: A.id, p_role: 'admin' })).rejects.toThrow(/forbidden/);
    await expect(rpc(A.client, 'ai_reserve_request', { p_user: A.id, p_input_chars: 10 })).rejects.toThrow();
  });

  it('A can rename the hero and update allowed profile fields', async () => {
    const r = await A.client.from('avatars').update({ name: 'Ayaz' }).eq('user_id', A.id).select('name');
    expect(r.data?.[0]?.name).toBe('Ayaz');
    const p = await A.client.from('profiles').update({ display_name: 'Alice K' }).eq('id', A.id).select('display_name');
    expect(p.data?.[0]?.display_name).toBe('Alice K');
  });

  it('ledger is append-only even for the service role', async () => {
    const { error } = await admin.from('transactions').update({ amount: 1 }).eq('user_id', A.id);
    expect(error?.message).toMatch(/append-only/);
  });
});

describe('admin content workflow (draft → review → publish)', () => {
  let editor: Awaited<ReturnType<typeof newUser>>;
  let reviewer: Awaited<ReturnType<typeof newUser>>;
  let draftId = '';
  let baseVersion = 0;
  let draftVersion = 0;

  beforeAll(async () => {
    editor = await newUser('editor');
    reviewer = await newUser('reviewer');
    await admin.from('staff_roles').insert([
      { user_id: editor.id, role: 'content_editor' },
      { user_id: reviewer.id, role: 'reviewer' },
    ]);
    // Re-runnability: archive unfinished drafts left by an earlier interrupted run.
    await admin.from('lesson_versions').update({ status: 'archived' }).eq('lesson_id', lessonIds[0]!).in('status', ['draft', 'review']);
  });

  it('learners cannot create drafts', async () => {
    await expect(rpc(A.client, 'create_lesson_draft', { p_lesson_id: lessonIds[0] })).rejects.toThrow(/forbidden/);
  });

  it('editor creates a draft copy with exercises and keys, edits it and submits for review', async () => {
    const cur = startLessonResponse.parse(await rpc(A.client, 'start_lesson', { p_lesson_id: lessonIds[0], p_client_key: `att_base_${run}` }));
    baseVersion = cur.lesson.version;
    draftId = await rpc<string>(editor.client, 'create_lesson_draft', { p_lesson_id: lessonIds[0] });
    const upd = await editor.client.from('lesson_versions').update({ title: `Hello! (${run})` }).eq('id', draftId).select('title, version');
    expect(upd.error).toBeNull();
    expect(upd.data?.[0]?.title).toBe(`Hello! (${run})`);
    draftVersion = upd.data![0]!.version as number;
    expect(draftVersion).toBeGreaterThan(baseVersion);
    const { data: ex } = await editor.client.from('exercises').select('id').eq('lesson_version_id', draftId);
    expect(ex!.length).toBeGreaterThan(0);
    const { data: keys } = await editor.client.from('exercise_keys').select('exercise_id').in('exercise_id', ex!.map((e) => e.id));
    expect(keys!.length).toBe(ex!.length);
    // Editor may not change status directly.
    const direct = await editor.client.from('lesson_versions').update({ status: 'published' }).eq('id', draftId);
    expect(direct.error).toBeTruthy();
    await rpc(editor.client, 'submit_for_review', { p_version_id: draftId });
  });

  it('editor cannot publish; reviewer can; learner receives the published version', async () => {
    await expect(rpc(editor.client, 'publish_lesson_version', { p_version_id: draftId })).rejects.toThrow(/forbidden/);
    const before = startLessonResponse.parse(await rpc(B.client, 'start_lesson', { p_lesson_id: lessonIds[0], p_client_key: 'att_before_publish' }));
    expect(before.lesson.version).toBe(baseVersion);
    await rpc(reviewer.client, 'publish_lesson_version', { p_version_id: draftId });
    const after = startLessonResponse.parse(await rpc(B.client, 'start_lesson', { p_lesson_id: lessonIds[0], p_client_key: 'att_after_publish' }));
    expect(after.lesson.version).toBe(draftVersion);
    expect(after.lesson.title).toBe(`Hello! (${run})`);
    // in-flight attempt keeps its original version
    const resumed = startLessonResponse.parse(await rpc(B.client, 'start_lesson', { p_lesson_id: lessonIds[0], p_client_key: 'att_before_publish' }));
    expect(resumed.lesson.version).toBe(baseVersion);
    const { data: audit } = await admin.from('audit_logs').select('action').eq('entity_id', draftId);
    expect(audit!.map((a) => a.action)).toEqual(expect.arrayContaining(['submit_for_review', 'publish']));
  });

  it('published versions are immutable', async () => {
    const r = await editor.client.from('lesson_versions').update({ title: 'hack' }).eq('id', draftId).select();
    expect(r.data ?? []).toHaveLength(0);
  });

  it('learners and editors cannot read aggregated analytics; raw events are not readable', async () => {
    await expect(rpc(editor.client, 'analytics_summary', { p_days: 7 })).rejects.toThrow(/forbidden/);
    const { data } = await A.client.from('analytics_events').select('*');
    expect(data ?? []).toHaveLength(0);
  });
});

describe('analytics', () => {
  it('track_event accepts allow-listed client events only', async () => {
    await rpc(A.client, 'track_event', { p_name: 'app_open', p_props: { platform: 'test' } });
    await expect(rpc(A.client, 'track_event', { p_name: 'lesson_completed' })).rejects.toThrow(/event_not_allowed/);
    const { data } = await admin.from('analytics_events').select('pseudo_user_id').eq('event_name', 'app_open').limit(1);
    expect(data?.[0]?.pseudo_user_id).toMatch(/^[0-9a-f]{64}$/);
    expect(data?.[0]?.pseudo_user_id).not.toContain(A.id);
  });
});

describe('answer normalisation parity (SQL vs TS)', () => {
  it.each(['  Hello,   WORLD! ', 'I’m Anna.', '¿Dónde está?', 'My  name is  Tom', '«Привет»'])('%s', async (s) => {
    const sql = await rpc<string>(A.client, 'normalize_answer', { p: s });
    expect(sql).toBe(normalizeAnswer(s));
  });
});

describe('account deletion', () => {
  it('requires explicit confirmation and removes all user data', async () => {
    await expect(rpc(B.client, 'delete_my_account', { p_confirm: 'yes' })).rejects.toThrow(/confirmation_required/);
    const marker = `del-${run}`;
    await rpc(B.client, 'track_event', { p_name: 'app_open', p_props: { platform: marker } });
    await rpc(B.client, 'delete_my_account', { p_confirm: 'DELETE' });
    const analytics = await admin.from('analytics_events').select('id', { count: 'exact', head: true }).eq('props->>platform', marker);
    expect(analytics.count, 'pseudonymous analytics of the deleted account').toBe(0);
    for (const table of ['wallets', 'lesson_attempts', 'exercise_attempts', 'language_profiles', 'streaks', 'avatars',
      'transactions', 'daily_activity', 'user_mission_claims', 'user_lesson_progress', 'user_mistakes', 'review_sessions', 'ai_usage', 'staff_roles']) {
      const { count } = await admin.from(table).select('*', { count: 'exact', head: true }).eq('user_id', B.id);
      expect(count, table).toBe(0);
    }
    const relog = await createClient(env.url, env.anon, { auth: { persistSession: false } })
      .auth.signInWithPassword({ email: B.email, password: B.password });
    expect(relog.error).toBeTruthy();
  });

  it('staff with audit history can delete their account; the audit entry stays, anonymised', async () => {
    const S = await newUser('staffdel');
    expect((await admin.from('staff_roles').insert({ user_id: S.id, role: 'content_editor' })).error).toBeNull();
    const ins = await admin.from('audit_logs').insert({ actor_id: S.id, action: 'probe_delete', entity_type: 'test', entity_id: run })
      .select('id').single();
    expect(ins.error).toBeNull();
    await rpc(S.client, 'delete_my_account', { p_confirm: 'DELETE' });
    const row = await admin.from('audit_logs').select('actor_id, action').eq('id', ins.data!.id).single();
    expect(row.data).toEqual({ actor_id: null, action: 'probe_delete' });
    const roles = await admin.from('staff_roles').select('*', { count: 'exact', head: true }).eq('user_id', S.id);
    expect(roles.count).toBe(0);
  });

  it('audit log stays append-only outside account deletion', async () => {
    const { data } = await admin.from('audit_logs').select('id').limit(1).single();
    const upd = await admin.from('audit_logs').update({ action: 'tampered' }).eq('id', data!.id);
    expect(upd.error?.message).toMatch(/append-only/);
    const nulling = await admin.from('audit_logs').update({ actor_id: null }).eq('id', data!.id);
    expect(nulling.error?.message).toMatch(/append-only/);
  });

  it('the owner cannot delete themselves', async () => {
    const O = await newUser('ownerdel');
    expect((await admin.from('staff_roles').insert({ user_id: O.id, role: 'owner' })).error).toBeNull();
    await expect(rpc(O.client, 'delete_my_account', { p_confirm: 'DELETE' })).rejects.toThrow(/owner_cannot_self_delete/);
  });
});
