/**
 * FIRST STEPS delivery (D39) and games (D40): L09 "My name" vertical slice on the server.
 * Intro content without keys, private media with signed URLs, test mode, resume, listening fallback = practice only,
 * lesson style, Sentence Puzzle and the other game graders, no XP from games, no double XP.
 */
import { loadAudioRecords, loadCinemaRecords, loadLessonBundles, uploadMedia } from '@omalingo/content';
import { completeLessonResponse, startLessonResponse, startVideoResponse } from '@omalingo/domain';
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

type Ex = { id: string; type: string; answer: Record<string, unknown> };
type Game = { id: string; type: string; rounds: Array<Record<string, unknown>> };
type B = { lesson: { id: string }; exercises: Ex[]; games: Game[] };
const bundles = loadLessonBundles() as B[];
const byId = (id: string) => bundles.find((b) => b.lesson.id === id)!;
const L09 = byId('EN-PREA1-M02-L09');
const keyOf = new Map(L09.exercises.map((e) => [e.id, e]));

function correct(e: Ex): unknown {
  switch (e.type) {
    case 'single_choice': case 'fill_gap': return { option_id: e.answer.option_id };
    case 'true_false': return { value: e.answer.value };
    case 'order': case 'word_builder': return { token_ids: e.answer.token_ids };
    case 'match': return { pairs: e.answer.pairs };
    case 'writing': return { text: 'My name is Aigerim.' };
    case 'speaking': return { mode: 'voice', texts: ["I'm Aigerim"] };
    default: throw new Error(e.type);
  }
}

let editor: Awaited<ReturnType<typeof user>>;
const lessonIds = new Map<string, string>();
const extOf = new Map<string, string>();

async function publish(b: B) {
  await rpc(editor.c, 'import_canonical_lesson', { p_bundle: b, p_dry_run: false });
  const { data: les } = await admin.from('lessons').select('id, level_id, levels(course_id)').eq('external_id', b.lesson.id).single();
  const { data: ver } = await admin.from('lesson_versions').select('id').eq('lesson_id', les!.id).eq('status', 'draft').single();
  await rpc(editor.c, 'submit_for_review', { p_version_id: ver!.id });
  await rpc(editor.c, 'publish_lesson_version', { p_version_id: ver!.id });
  const courseId = (les!.levels as unknown as { course_id: string }).course_id;
  const { data: lv } = await admin.from('levels').select('status').eq('id', les!.level_id).single();
  if (lv!.status !== 'published') await rpc(editor.c, 'set_level_status', { p_level_id: les!.level_id, p_status: 'published' });
  const { data: co } = await admin.from('courses').select('status').eq('id', courseId).single();
  if (co!.status !== 'published') await rpc(editor.c, 'set_course_status', { p_course_id: courseId, p_status: 'published' });
  const { data: exs } = await admin.from('exercises').select('id, external_id').eq('lesson_version_id', ver!.id);
  for (const e of exs!) extOf.set(e.id, e.external_id as string);
  lessonIds.set(b.lesson.id, les!.id);
}

async function tester(tag: string) {
  const u = await user(tag);
  await rpc(u.c, 'complete_onboarding', { p_language: 'en', p_display_name: tag, p_avatar_name: 'B', p_timezone: 'UTC' });
  await rpc(editor.c, 'set_tester', { p_email: `${tag}.${run}@test.omalingo.local`, p_enabled: true });
  await rpc(u.c, 'set_test_course', { p_course_external_id: 'EN-PREA1-FIRST-STEPS' });
  return u;
}
const startL09 = async (u: { c: SupabaseClient }, key: string) =>
  startLessonResponse.parse(await rpc(u.c, 'start_lesson', { p_lesson_id: lessonIds.get(L09.lesson.id), p_client_key: key }));

beforeAll(async () => {
  editor = await user('fsd-admin', 'admin');
  execSync(`docker exec -i supabase_db_omalingo psql -U postgres -q -c "
    delete from private.content_bundles where lesson_external_id like 'EN-PREA1-%';
    update public.exercises set external_id = null where external_id like 'EN-PREA1-%';
    update public.lessons set external_id = null where external_id like 'EN-PREA1-%';
    update public.levels set external_id = null where external_id like 'EN-PREA1-%';
    update public.courses set external_id = null, status = 'archived' where external_id = 'EN-PREA1-FIRST-STEPS';"`);
  // L09 is the slice; L01/L05/L07 bring the other game types (quick_quiz, memory, true_false).
  for (const id of ['EN-PREA1-M02-L09', 'EN-PREA1-M01-L01', 'EN-PREA1-M01-L05', 'EN-PREA1-M02-L07', 'EN-PREA1-M02-L10']) await publish(byId(id));
  await uploadMedia(editor.c, [...loadAudioRecords(['EN-PREA1-M02-L09']), ...loadCinemaRecords(['EN-PREA1-M02-L10'])]);
}, 60_000);

describe('FIRST STEPS L09 delivery', () => {
  it('intro content, style, test mode and media refs — without keys or transcripts', async () => {
    const u = await tester('fsd-a');
    const s = await startL09(u, `fsd_a_${run}`);
    const raw = JSON.stringify(s);
    expect(raw).not.toMatch(/option_id|token_ids|"pairs"|accepted_patterns|criteria|feedback|correct_order|transcript/);
    expect(s.lesson.test_mode).toBe(true);
    expect(s.lesson.style).toBe('classic');
    expect(s.lesson.content?.vocabulary?.map((v) => v.text.en)).toContain('my name is');
    expect(s.lesson.content?.styles?.map((x) => x.id)).toEqual(['classic', 'fun', 'focus']);
    const e04 = s.exercises.find((e) => extOf.get(e.id) === 'EN-PREA1-M02-L09-E04')!;
    expect(e04.media).toEqual([expect.objectContaining({ id: 'AUD-PREA1-09-01', kind: 'audio', synthetic: true, approved: false })]);
    // tester can sign and download the private file; the bucket is not public
    const path = e04.media![0]!.path;
    const signed = await u.c.storage.from('lesson-media').createSignedUrl(path, 60);
    expect(signed.error).toBeNull();
    const res = await fetch(signed.data!.signedUrl);
    expect(res.status).toBe(200);
    expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(1000);
    const pub = await fetch(`${st.API_URL}/storage/v1/object/public/lesson-media/${path}`);
    expect(pub.status).toBeGreaterThanOrEqual(400);

    // journey: test mode opens L09 although earlier lessons are not done
    const j = await rpc<{ course: { test_mode: boolean }; worlds: Array<{ levels: Array<{ lessons: Array<{ id: string; state: string }> }> }> }>(u.c, 'get_journey');
    expect(j.course.test_mode).toBe(true);
    const states = j.worlds.flatMap((w) => w.levels.flatMap((l) => l.lessons)).filter((l) => l.id === lessonIds.get(L09.lesson.id));
    expect(states[0]!.state).toBe('available');

    // style preference
    const up = await u.c.from('profiles').update({ lesson_style: 'fun' }).eq('id', u.id);
    expect(up.error).toBeNull();
    expect((await startL09(u, `fsd_a2_${run}`)).lesson.style).toBe('fun');
    const badStyle = await u.c.from('profiles').update({ lesson_style: 'loud' }).eq('id', u.id);
    expect(badStyle.error).not.toBeNull();
  });

  it('non-testers cannot open the lesson or sign its media', async () => {
    const u = await user('fsd-out');
    await rpc(u.c, 'complete_onboarding', { p_language: 'en', p_display_name: 'x', p_avatar_name: 'B', p_timezone: 'UTC' });
    await expect(startL09(u, `fsd_out_${run}`)).rejects.toThrow(/course_not_enrolled|lesson_not_found/);
    const path = loadAudioRecords(['EN-PREA1-M02-L09'])[0]!.storage_path;
    const signed = await u.c.storage.from('lesson-media').createSignedUrl(path, 60);
    expect(signed.error).not.toBeNull();
    await expect(rpc(u.c, 'reveal_listening_text', { p_attempt_id: crypto.randomUUID(), p_exercise_id: crypto.randomUUID() }))
      .rejects.toThrow(/attempt_not_found/);
  });

  it('resumes an interrupted lesson; listening from revealed text is practice only', async () => {
    const u = await tester('fsd-b');
    const s1 = await startL09(u, `fsd_b1_${run}`);
    const [first, second] = s1.exercises;
    await rpc(u.c, 'submit_answer', { p_attempt_id: s1.attempt_id, p_exercise_id: first!.id, p_answer: correct(keyOf.get(extOf.get(first!.id)!)!) });
    await rpc(u.c, 'submit_answer', { p_attempt_id: s1.attempt_id, p_exercise_id: second!.id, p_answer: correct(keyOf.get(extOf.get(second!.id)!)!) });

    const s2 = await startL09(u, `fsd_b2_${run}`); // new screen visit, new key
    expect(s2.attempt_id).toBe(s1.attempt_id);
    expect(s2.resumed).toBe(true);
    expect(s2.exercises.filter((e) => e.answered)).toHaveLength(2);

    const e04 = s2.exercises.find((e) => extOf.get(e.id) === 'EN-PREA1-M02-L09-E04')!;
    const rev = await rpc<{ text: string }>(u.c, 'reveal_listening_text', { p_attempt_id: s2.attempt_id, p_exercise_id: e04.id });
    expect(rev.text).toBe("what's your name?");
    const nonListening = s2.exercises.find((e) => e.skill !== 'listening' && !e.answered)!;
    await expect(rpc(u.c, 'reveal_listening_text', { p_attempt_id: s2.attempt_id, p_exercise_id: nonListening.id }))
      .rejects.toThrow(/exercise_not_found/);
    expect((await startL09(u, `fsd_b3_${run}`)).exercises.find((e) => e.id === e04.id)!.text_fallback).toBe(true);

    for (const e of s2.exercises.filter((x) => !x.answered)) {
      const r = await rpc<{ is_correct: boolean }>(u.c, 'submit_answer', { p_attempt_id: s2.attempt_id, p_exercise_id: e.id, p_answer: correct(keyOf.get(extOf.get(e.id)!)!) });
      expect(r.is_correct).toBe(true);
    }
    const { data: ev } = await admin.from('exercise_attempts').select('evidence').eq('attempt_id', s2.attempt_id).eq('exercise_id', e04.id).single();
    expect(ev!.evidence).toBe('text_fallback');
    const done = completeLessonResponse.parse(await rpc(u.c, 'complete_lesson', { p_attempt_id: s2.attempt_id }));
    expect(done.passed).toBe(true);
    expect(done.mastered).toBe(false);
    expect(done.pending_skills).toEqual(['listening']);
    expect(done.xp_awarded).toBeGreaterThan(0); // server reward (package reward_xp is not applied: OPEN)
  });

  it('all real evidence → mastered; replay gives no double XP', async () => {
    const u = await tester('fsd-c');
    const s = await startL09(u, `fsd_c_${run}`);
    for (const e of s.exercises) {
      await rpc(u.c, 'submit_answer', { p_attempt_id: s.attempt_id, p_exercise_id: e.id, p_answer: correct(keyOf.get(extOf.get(e.id)!)!) });
    }
    const { data: ev } = await admin.from('exercise_attempts').select('evidence, exercises(skill)').eq('attempt_id', s.attempt_id);
    expect(ev!.filter((r) => (r.exercises as unknown as { skill: string }).skill === 'listening').map((r) => r.evidence)).toEqual(['audio', 'audio']);
    const done = completeLessonResponse.parse(await rpc(u.c, 'complete_lesson', { p_attempt_id: s.attempt_id }));
    expect(done.mastered).toBe(true);
    expect(done.pending_skills).toEqual([]);
    const again = completeLessonResponse.parse(await rpc(u.c, 'complete_lesson', { p_attempt_id: s.attempt_id }));
    expect(again.xp_awarded).toBe(done.xp_awarded);
    const { count } = await admin.from('transactions').select('*', { count: 'exact', head: true })
      .eq('user_id', u.id).eq('reason', 'lesson_completed').eq('currency', 'xp');
    expect(count).toBe(1);
  });
});

type GameDto = { attempt_id: string; game: { id: string; type: string; skill: string; rounds: Array<Record<string, unknown> & { index: number; answered: boolean }> } };
const startGame = async (u: { c: SupabaseClient }, lesson: string, key: string) =>
  rpc<GameDto>(u.c, 'start_game', { p_lesson_id: lessonIds.get(lesson), p_client_key: key });

describe('FIRST STEPS games', () => {
  it('Sentence Puzzle (L09): tokens only, server grading, idempotent, no XP', async () => {
    const u = await tester('fsd-g');
    const wallet0 = (await u.c.from('wallets').select('xp_total').single()).data!.xp_total;
    const g = await startGame(u, 'EN-PREA1-M02-L09', `fsd_g_${run}`);
    expect(g.game.type).toBe('sentence_puzzle');
    expect(g.game.skill).toBe('grammar');
    expect(JSON.stringify(g)).not.toMatch(/correct_order|correct_option_id|"correct"/);
    expect(g.game.rounds[0]!.tokens).toEqual([{ id: '0', text: 'name' }, { id: '1', text: 'My' }, { id: '2', text: 'is' }, { id: '3', text: 'Omar.' }]);

    const ok = await rpc<{ is_correct: boolean; correct_answer: { text: string } }>(u.c, 'submit_game_round', { p_attempt_id: g.attempt_id, p_round: 0, p_answer: { order: ['1', '0', '2', '3'] } });
    expect(ok).toEqual({ is_correct: true, correct_answer: { text: 'My name is Omar.' } });
    const bad = await rpc<{ is_correct: boolean }>(u.c, 'submit_game_round', { p_attempt_id: g.attempt_id, p_round: 1, p_answer: { order: ['0', '1', '2'] } });
    expect(bad.is_correct).toBe(false);
    // replay: first answer counts
    expect((await rpc<{ is_correct: boolean }>(u.c, 'submit_game_round', { p_attempt_id: g.attempt_id, p_round: 1, p_answer: { order: ['2', '0', '1'] } })).is_correct).toBe(false);
    await expect(rpc(u.c, 'submit_game_round', { p_attempt_id: g.attempt_id, p_round: 7, p_answer: { order: [] } })).rejects.toThrow(/round_not_found/);
    const done = await rpc<{ correct: number; total: number; xp_awarded: number }>(u.c, 'complete_game', { p_attempt_id: g.attempt_id });
    expect(done).toEqual({ attempt_id: g.attempt_id, correct: 1, total: 2, xp_awarded: 0 });
    expect((await u.c.from('wallets').select('xp_total').single()).data!.xp_total).toBe(wallet0);
    // resume by key returns answered rounds
    const again = await startGame(u, 'EN-PREA1-M02-L09', `fsd_g_${run}`);
    expect(again.game.rounds.every((r) => r.answered)).toBe(true);
  });

  it('quick_quiz, memory and true_false are graded on the server', async () => {
    const u = await tester('fsd-h');
    const play = async (lesson: string, answer: (dto: Record<string, unknown>, key: Record<string, unknown>) => unknown) => {
      const g = await startGame(u, lesson, `fsd_h_${lesson}_${run}`);
      const key = byId(lesson).games[0]!;
      expect(g.game.type).toBe(key.type);
      for (const r of g.game.rounds) {
        const res = await rpc<{ is_correct: boolean }>(u.c, 'submit_game_round', { p_attempt_id: g.attempt_id, p_round: r.index, p_answer: answer(r, key.rounds[r.index]!) });
        expect(res.is_correct).toBe(true);
      }
      return g;
    };
    await play('EN-PREA1-M01-L01', (_d, k) => ({ option_id: k.correct_option_id }));
    await play('EN-PREA1-M02-L07', (_d, k) => ({ value: k.correct }));
    const mem = await play('EN-PREA1-M01-L05', (d, k) => {
      const right = d.right as Array<{ id: string; text: unknown }>;
      return { pairs: (k.pairs as Array<{ right: unknown }>).map((p, i) => [`l${i}`, right.find((x) => (x.text as { ru: string }).ru === (p.right as { ru: string }).ru)!.id]) };
    });
    // the pairing is not guessable from ids or order
    const right = mem.game.rounds[0]!.right as Array<{ id: string }>;
    expect(right.map((r) => r.id).every((id) => /^r[0-9a-f]{8}$/.test(id))).toBe(true);
  });
});

describe('FIRST STEPS cinema (L10 "A New Friend")', () => {
  type V = { id: string; exercises: Ex[]; videos: Array<{ id: string; exercise_ids: string[] }> };
  const L10 = byId('EN-PREA1-M02-L10') as unknown as V & B;
  const videoQ = (i: number) => L10.exercises.find((e) => e.id === L10.videos[0]!.exercise_ids[i])!;

  it('map links the video on its canonical lesson; questions come without answers; subtitles en/ru/kk are private', async () => {
    const u = await tester('fsd-v');
    const j = await rpc<{ worlds: Array<{ levels: Array<{ lessons: Array<{ id: string; videos?: Array<{ id: string; title: string }> }> }> }> }>(u.c, 'get_journey');
    const nodes = j.worlds.flatMap((w) => w.levels.flatMap((l) => l.lessons));
    expect(nodes.find((n) => n.id === lessonIds.get('EN-PREA1-M02-L10'))!.videos).toEqual([{ id: 'VID-PREA1-02', title: 'A New Friend', duration_seconds: 24 }]);
    expect(nodes.find((n) => n.id === lessonIds.get('EN-PREA1-M02-L09'))!.videos).toEqual([]);

    const v = startVideoResponse.parse(await rpc(u.c, 'start_video', { p_lesson_id: lessonIds.get('EN-PREA1-M02-L10'), p_video_id: 'VID-PREA1-02', p_client_key: `fsd_v_${run}` }));
    expect(v.questions).toHaveLength(5);
    expect(JSON.stringify(v.questions)).not.toMatch(/option_id|feedback|"answer"/);
    expect(v.video.file).toMatchObject({ synthetic: true, approved: false });
    expect(v.video.subtitles.map((x) => x.locale)).toEqual(['en', 'kk', 'ru']);
    const sub = await u.c.storage.from('lesson-media').createSignedUrl(v.video.subtitles.find((x) => x.locale === 'kk')!.path, 60);
    expect(await (await fetch(sub.data!.signedUrl)).text()).toContain('Менің есімім Алекс');
    const vid = await u.c.storage.from('lesson-media').createSignedUrl(v.video.file!.path, 60);
    expect(vid.error).toBeNull();
    expect((await fetch(vid.data!.signedUrl, { headers: { Range: 'bytes=0-15' } })).status).toBeLessThan(300);

    // questions: server-graded, first answer counts, subtitles choice recorded, practice only
    const wallet0 = (await u.c.from('wallets').select('xp_total').single()).data!.xp_total;
    for (let i = 0; i < 5; i++) {
      const r = await rpc<{ is_correct: boolean; explanation: string }>(u.c, 'submit_video_answer', {
        p_attempt_id: v.attempt_id, p_index: i, p_answer: { option_id: videoQ(i).answer.option_id }, p_subtitles: i === 0 ? 'ru' : null });
      expect(r.is_correct).toBe(true);
      if (i === 0) expect(r.explanation).toBe('В сцене звучит: Alex');
    }
    expect((await rpc<{ is_correct: boolean }>(u.c, 'submit_video_answer', { p_attempt_id: v.attempt_id, p_index: 0, p_answer: { option_id: 'nope' } })).is_correct).toBe(true);
    await expect(rpc(u.c, 'submit_video_answer', { p_attempt_id: v.attempt_id, p_index: 1, p_answer: { option_id: '1' }, p_subtitles: 'de' })).rejects.toThrow(/invalid_answer/);
    expect(await rpc(u.c, 'complete_video', { p_attempt_id: v.attempt_id })).toEqual({ attempt_id: v.attempt_id, correct: 5, total: 5, xp_awarded: 0 });
    expect((await u.c.from('wallets').select('xp_total').single()).data!.xp_total).toBe(wallet0);
  });

  it('non-testers cannot start the video or sign its files', async () => {
    const u = await user('fsd-vout');
    await rpc(u.c, 'complete_onboarding', { p_language: 'en', p_display_name: 'x', p_avatar_name: 'B', p_timezone: 'UTC' });
    await expect(rpc(u.c, 'start_video', { p_lesson_id: lessonIds.get('EN-PREA1-M02-L10'), p_video_id: 'VID-PREA1-02', p_client_key: `fsd_vo_${run}` }))
      .rejects.toThrow(/lesson_not_found/);
    const path = loadCinemaRecords(['EN-PREA1-M02-L10']).find((r) => r.kind === 'video')!.storage_path;
    expect((await u.c.storage.from('lesson-media').createSignedUrl(path, 60)).error).not.toBeNull();
  });
});
