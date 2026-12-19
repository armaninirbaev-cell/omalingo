/**
 * FIRST STEPS, all 20 lessons (D43): every lesson, every game (8 types, incl. Guess the Picture and Sound Hunter
 * with their media) and every video can be played to the end on the server with the canonical answers, and every
 * referenced media file is registered and signable for a tester. Sound Hunter works without sound (server reveal).
 */
import { loadAudioRecords, loadCinemaRecords, loadImageRecords, loadLessonBundles, uploadMedia } from '@omalingo/content';
import { completeLessonResponse, startGameResponse, startLessonResponse, startVideoResponse } from '@omalingo/domain';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { beforeAll, describe, expect, it } from 'vitest';
import { execSync } from 'node:child_process';

const st = JSON.parse(execSync('supabase status -o json', { cwd: '../..', stdio: ['ignore', 'pipe', 'ignore'] }).toString());
const admin = createClient(st.API_URL, st.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const run = Date.now().toString(36);

async function user(tag: string, role?: string) {
  const c = createClient(st.API_URL, st.ANON_KEY, { auth: { persistSession: false } });
  const email = `${tag}.${run}@test.omalingo.local`;
  const { data, error } = await c.auth.signUp({ email, password: 'Secret-pass-123' });
  if (error) throw error;
  if (role) await admin.from('staff_roles').insert({ user_id: data.user!.id, role });
  return { c, id: data.user!.id, email };
}
async function rpc<T>(c: SupabaseClient, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await c.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}${error.details ? ' / ' + error.details : ''}`);
  return data as T;
}

type Ex = { id: string; type: string; answer: Record<string, unknown> };
type Round = Record<string, unknown>;
type B = { lesson: { id: string }; exercises: Ex[]; games: Array<{ id: string; type: string; rounds: Round[] }>;
  videos: Array<{ id: string; exercise_ids: string[] }> };
const bundles = loadLessonBundles() as B[];
const ids = bundles.map((b) => b.lesson.id);
let editor: Awaited<ReturnType<typeof user>>;
let learner: Awaited<ReturnType<typeof user>>;
const lessonUuid = new Map<string, string>();
const extOf = new Map<string, string>();

function correct(e: Ex): unknown {
  switch (e.type) {
    case 'single_choice': case 'fill_gap': return { option_id: e.answer.option_id };
    case 'true_false': return { value: e.answer.value };
    case 'order': case 'word_builder': return { token_ids: e.answer.token_ids };
    case 'match': return { pairs: e.answer.pairs };
    case 'writing': return { text: e.answer.model };
    case 'speaking': return { mode: 'voice', texts: [e.answer.model] };
    default: throw new Error(`exercise type ${e.type}`);
  }
}
const textKey = (t: unknown) => JSON.stringify(t);
function gameAnswer(type: string, dto: Round, key: Round): unknown {
  switch (type) {
    case 'quick_quiz': case 'sound_hunter': case 'guess_the_picture': return { option_id: key.correct_option_id };
    case 'true_false': return { value: key.correct };
    case 'word_puzzle': case 'sentence_puzzle': return { order: (key.correct_order as number[]).map(String) };
    case 'memory': case 'word_match': {
      const right = dto.right as Array<{ id: string; text: unknown }>;
      return { pairs: (key.pairs as Array<{ right: unknown }>).map((p, i) => [`l${i}`, right.find((x) => textKey(x.text) === textKey(p.right))!.id]) };
    }
    default: throw new Error(`game type ${type}`);
  }
}

beforeAll(async () => {
  editor = await user('fsall-admin', 'admin');
  execSync(`docker exec -i supabase_db_omalingo psql -U postgres -q -c "
    delete from public.assessment_attempts where assessment_external_id like 'TEST-PREA1-%';
    delete from private.assessments where external_id like 'TEST-PREA1-%';
    delete from private.content_bundles where lesson_external_id like 'EN-PREA1-%';
    update public.exercises set external_id = null where external_id like 'EN-PREA1-%';
    update public.lessons set external_id = null where external_id like 'EN-PREA1-%';
    update public.levels set external_id = null where external_id like 'EN-PREA1-%';
    update public.courses set external_id = null, status = 'archived' where external_id = 'EN-PREA1-FIRST-STEPS';"`);
  for (const b of bundles) await rpc(editor.c, 'import_canonical_lesson', { p_bundle: b, p_dry_run: false });
  for (const id of ids) {
    const { data: les } = await admin.from('lessons').select('id, level_id, levels(course_id, status)').eq('external_id', id).single();
    const { data: ver } = await admin.from('lesson_versions').select('id').eq('lesson_id', les!.id).eq('status', 'draft').single();
    await rpc(editor.c, 'submit_for_review', { p_version_id: ver!.id });
    await rpc(editor.c, 'publish_lesson_version', { p_version_id: ver!.id });
    const { data: lv } = await admin.from('levels').select('status, course_id').eq('id', les!.level_id).single();
    if (lv!.status !== 'published') await rpc(editor.c, 'set_level_status', { p_level_id: les!.level_id, p_status: 'published' });
    const { data: co } = await admin.from('courses').select('status').eq('id', lv!.course_id).single();
    if (co!.status !== 'published') await rpc(editor.c, 'set_course_status', { p_course_id: lv!.course_id, p_status: 'published' });
    const { data: exs } = await admin.from('exercises').select('id, external_id').eq('lesson_version_id', ver!.id);
    for (const e of exs!) extOf.set(e.id, e.external_id as string);
    lessonUuid.set(id, les!.id);
  }
  await uploadMedia(editor.c, [...loadAudioRecords(), ...loadCinemaRecords(), ...loadImageRecords()]);
  learner = await user('fsall-l');
  await rpc(learner.c, 'complete_onboarding', { p_language: 'en', p_display_name: 'T', p_avatar_name: 'B', p_timezone: 'UTC' });
  await rpc(editor.c, 'set_tester', { p_email: learner.email, p_enabled: true });
  await rpc(learner.c, 'set_test_course', { p_course_external_id: 'EN-PREA1-FIRST-STEPS' });
}, 180_000);

describe('FIRST STEPS: all 20 lessons end to end', () => {
  it.each(ids)('%s: lesson passes with the canonical answers; its media is signable', async (id) => {
    const b = bundles.find((x) => x.lesson.id === id)!;
    const s = startLessonResponse.parse(await rpc(learner.c, 'start_lesson', { p_lesson_id: lessonUuid.get(id), p_client_key: `all_${id}_${run}` }));
    expect(s.exercises).toHaveLength(10);
    for (const e of s.exercises) {
      for (const m of e.media ?? []) {
        const signed = await learner.c.storage.from('lesson-media').createSignedUrl(m.path, 60);
        expect(signed.error, `${id} ${m.id}`).toBeNull();
      }
      if (e.skill === 'listening') expect(e.media?.length, `${id}: listening audio`).toBeGreaterThan(0);
      const key = b.exercises.find((x) => x.id === extOf.get(e.id))!;
      const r = await rpc<{ is_correct: boolean }>(learner.c, 'submit_answer', { p_attempt_id: s.attempt_id, p_exercise_id: e.id, p_answer: correct(key) });
      expect(r.is_correct, `${id} ${key.id} (${key.type})`).toBe(true);
    }
    const done = completeLessonResponse.parse(await rpc(learner.c, 'complete_lesson', { p_attempt_id: s.attempt_id }));
    expect(done.passed).toBe(true);
    expect(done.xp_awarded).toBe(10); // owner decision: 10 XP per FIRST STEPS lesson
  });

  it.each(ids.filter((id) => bundles.find((b) => b.lesson.id === id)!.games.length))('%s: game plays to the end with media', async (id) => {
    const key = bundles.find((b) => b.lesson.id === id)!.games[0]!;
    const g = startGameResponse.parse(await rpc(learner.c, 'start_game', { p_lesson_id: lessonUuid.get(id), p_client_key: `allg_${id}_${run}` }));
    expect(g.game.type).toBe(key.type);
    for (const r of g.game.rounds) {
      if (key.type === 'sound_hunter' || key.type === 'guess_the_picture') {
        expect(r.media?.length, `${id} round ${r.index} media`).toBe(1);
        expect(r.media![0]!.kind).toBe(key.type === 'sound_hunter' ? 'audio' : 'image');
        const signed = await learner.c.storage.from('lesson-media').createSignedUrl(r.media![0]!.path, 60);
        expect(signed.error, `${id} ${r.media![0]!.id}`).toBeNull();
      }
      const res = await rpc<{ is_correct: boolean }>(learner.c, 'submit_game_round', {
        p_attempt_id: g.attempt_id, p_round: r.index, p_answer: gameAnswer(key.type, r as Round, key.rounds[r.index]!) });
      expect(res.is_correct, `${id} round ${r.index}`).toBe(true);
    }
    const done = await rpc<{ correct: number; total: number; xp_awarded: number }>(learner.c, 'complete_game', { p_attempt_id: g.attempt_id });
    expect(done).toMatchObject({ correct: key.rounds.length, total: key.rounds.length, xp_awarded: 0 });
  });

  it.each(bundles.flatMap((b) => b.videos.map((v) => [b.lesson.id, v.id] as const)))('%s: video %s with questions', async (id, vid) => {
    const b = bundles.find((x) => x.lesson.id === id)!;
    const v = startVideoResponse.parse(await rpc(learner.c, 'start_video', { p_lesson_id: lessonUuid.get(id), p_video_id: vid, p_client_key: `allv_${vid}_${run}` }));
    expect(v.video.file).not.toBeNull();
    expect(v.video.subtitles.map((x) => x.locale)).toEqual(['en', 'kk', 'ru']);
    for (const q of v.questions) {
      const key = b.exercises.find((e) => e.id === b.videos.find((x) => x.id === vid)!.exercise_ids[q.index])!;
      const r = await rpc<{ is_correct: boolean }>(learner.c, 'submit_video_answer', { p_attempt_id: v.attempt_id, p_index: q.index, p_answer: correct(key), p_subtitles: null });
      expect(r.is_correct, `${vid} q${q.index}`).toBe(true);
    }
    expect(await rpc(learner.c, 'complete_video', { p_attempt_id: v.attempt_id })).toMatchObject({ xp_awarded: 0 });
  });

  it('Sound Hunter without sound: the server reveals the word and marks the round as text', async () => {
    const id = bundles.find((b) => b.games[0]?.type === 'sound_hunter')!.lesson.id;
    const key = bundles.find((b) => b.lesson.id === id)!.games[0]!;
    const g = startGameResponse.parse(await rpc(learner.c, 'start_game', { p_lesson_id: lessonUuid.get(id), p_client_key: `allsh_${run}` }));
    expect(JSON.stringify(g)).not.toMatch(/transcript|correct_option_id/);
    const { text } = await rpc<{ text: string }>(learner.c, 'reveal_game_text', { p_attempt_id: g.attempt_id, p_round: 0 });
    const right = (key.rounds[0]!.options as Array<{ id: string; text: string }>).find((o) => o.id === key.rounds[0]!.correct_option_id)!.text;
    expect(text.toLowerCase()).toContain(right.toLowerCase());
    await rpc(learner.c, 'submit_game_round', { p_attempt_id: g.attempt_id, p_round: 0, p_answer: { option_id: key.rounds[0]!.correct_option_id } });
    await rpc(learner.c, 'submit_game_round', { p_attempt_id: g.attempt_id, p_round: 1, p_answer: { option_id: key.rounds[1]!.correct_option_id } });
    const { data: ev } = await admin.from('game_round_answers').select('round_index, evidence').eq('attempt_id', g.attempt_id).order('round_index');
    expect(ev).toEqual([{ round_index: 0, evidence: 'text_fallback' }, { round_index: 1, evidence: null }]);
    // other games have no text to reveal; foreign attempts are refused
    const other = await user('fsall-o');
    await expect(rpc(other.c, 'reveal_game_text', { p_attempt_id: g.attempt_id, p_round: 0 })).rejects.toThrow(/attempt_not_found/);
  });
});
