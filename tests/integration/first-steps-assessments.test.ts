/**
 * FIRST STEPS tests (D42): 4 module tests + final as separate entities. Idempotent import with dry run and rollback,
 * questions without answers, no feedback before the end, server grading, independent review of open answers,
 * tester-only drafts, module lock, no XP.
 */
import { loadAssessments, loadLessonBundles } from '@omalingo/content';
import { assessmentResult, assessmentSummaries, startAssessmentResponse } from '@omalingo/domain';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { beforeAll, describe, expect, it } from 'vitest';
import { execSync } from 'node:child_process';

const st = JSON.parse(execSync('supabase status -o json', { cwd: '../..', stdio: ['ignore', 'pipe', 'ignore'] }).toString());
const admin = createClient(st.API_URL, st.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const run = Date.now().toString(36);
const psql = (sql: string) => execSync(`docker exec -i supabase_db_omalingo psql -U postgres -q -c "${sql}"`);

async function user(tag: string, role?: string) {
  const c = createClient(st.API_URL, st.ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await c.auth.signUp({ email: `${tag}.${run}@test.omalingo.local`, password: 'Secret-pass-123' });
  if (error) throw error;
  if (role) {
    const r = await admin.from('staff_roles').insert({ user_id: data.user!.id, role });
    if (r.error) throw r.error;
  }
  return { c, id: data.user!.id, email: `${tag}.${run}@test.omalingo.local` };
}
async function rpc<T>(c: SupabaseClient, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await c.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}${error.details ? ' / ' + error.details : ''}`);
  return data as T;
}

type B = { lesson: { id: string }; exercises: Array<{ id: string; type: string; answer: Record<string, unknown> }> };
const bundles = loadLessonBundles() as B[];
const byId = (id: string) => bundles.find((b) => b.lesson.id === id)!;
const tests = loadAssessments();
const M02 = tests.find((t) => t.id === 'TEST-PREA1-MODULE-02')!;
let editor: Awaited<ReturnType<typeof user>>;
let reviewer: Awaited<ReturnType<typeof user>>;

async function onboard(u: Awaited<ReturnType<typeof user>>, testerMode: boolean) {
  await rpc(u.c, 'complete_onboarding', { p_language: 'en', p_display_name: 'T', p_avatar_name: 'B', p_timezone: 'UTC' });
  if (testerMode) {
    await rpc(editor.c, 'set_tester', { p_email: u.email, p_enabled: true });
    await rpc(u.c, 'set_test_course', { p_course_external_id: 'EN-PREA1-FIRST-STEPS' });
  }
  return u;
}
const correctAnswer = (q: (typeof M02.questions)[number]) =>
  q.type === 'single_choice' ? { option_id: q.answer.option_id } : q.type === 'writing' ? { text: q.answer.model } : { mode: 'voice', texts: [q.answer.model] };
async function take(u: { c: SupabaseClient }, key: string, answer: (q: (typeof M02.questions)[number]) => unknown = correctAnswer) {
  const s = startAssessmentResponse.parse(await rpc(u.c, 'start_assessment', { p_id: M02.id, p_client_key: key }));
  for (const q of M02.questions) {
    await rpc(u.c, 'submit_assessment_answer', { p_attempt_id: s.attempt_id, p_question_id: q.id, p_answer: answer(q) });
  }
  return { s, result: assessmentResult.parse(await rpc(u.c, 'finish_assessment', { p_attempt_id: s.attempt_id })) };
}

beforeAll(async () => {
  editor = await user('fsa-admin', 'admin');
  reviewer = await user('fsa-rev', 'reviewer');
  psql(`delete from public.assessment_attempts where assessment_external_id like 'TEST-PREA1-%';
    delete from private.assessments where external_id like 'TEST-PREA1-%';
    delete from private.content_bundles where lesson_external_id like 'EN-PREA1-%';
    update public.exercises set external_id = null where external_id like 'EN-PREA1-%';
    update public.lessons set external_id = null where external_id like 'EN-PREA1-%';
    update public.levels set external_id = null where external_id like 'EN-PREA1-%';
    update public.courses set external_id = null, status = 'archived' where external_id = 'EN-PREA1-FIRST-STEPS';`);
  // One lesson per module creates the four modules; only L09 (module 2) is published.
  for (const id of ['EN-PREA1-M01-L01', 'EN-PREA1-M02-L09', 'EN-PREA1-M03-L11', 'EN-PREA1-M04-L16']) {
    await rpc(editor.c, 'import_canonical_lesson', { p_bundle: byId(id), p_dry_run: false });
  }
  const { data: les } = await admin.from('lessons').select('id, level_id, levels(course_id)').eq('external_id', 'EN-PREA1-M02-L09').single();
  const { data: ver } = await admin.from('lesson_versions').select('id').eq('lesson_id', les!.id).eq('status', 'draft').single();
  await rpc(editor.c, 'submit_for_review', { p_version_id: ver!.id });
  await rpc(editor.c, 'publish_lesson_version', { p_version_id: ver!.id });
  await rpc(editor.c, 'set_level_status', { p_level_id: les!.level_id, p_status: 'published' });
  await rpc(editor.c, 'set_course_status', { p_course_id: (les!.levels as unknown as { course_id: string }).course_id, p_status: 'published' });
}, 60_000);

describe('FIRST STEPS tests: import', () => {
  it('dry run stores nothing; apply is idempotent; bad keys and non-staff are refused; unused versions roll back', async () => {
    const dry = await rpc<{ outcome: string; dry_run: boolean }>(editor.c, 'import_assessment', { p_test: M02, p_dry_run: true });
    expect(dry).toMatchObject({ outcome: 'created', dry_run: true });
    const { data: none } = await admin.rpc('get_assessments'); // service role has no learner profile
    expect(none ?? []).toEqual([]);
    for (const t of tests) {
      expect(await rpc(editor.c, 'import_assessment', { p_test: t, p_dry_run: false })).toMatchObject({ outcome: 'created', version: 1 });
    }
    expect(await rpc(editor.c, 'import_assessment', { p_test: M02, p_dry_run: false })).toMatchObject({ outcome: 'unchanged', version: 1 });

    const broken = structuredClone(M02);
    broken.questions[0]!.answer.option_id = '99';
    await expect(rpc(editor.c, 'import_assessment', { p_test: broken, p_dry_run: false })).rejects.toThrow(/invalid_import.*answer\.option_id/);
    const learner = await user('fsa-nostaff');
    await expect(rpc(learner.c, 'import_assessment', { p_test: M02, p_dry_run: true })).rejects.toThrow();

    const v2 = structuredClone(M02);
    v2.questions[0]!.prompt.ru += ' (v2)';
    expect(await rpc(editor.c, 'import_assessment', { p_test: v2, p_dry_run: false })).toMatchObject({ outcome: 'created', version: 2 });
    expect(await rpc(editor.c, 'rollback_assessment_import', { p_id: M02.id, p_version: 2 })).toMatchObject({ outcome: 'rolled_back' });
    const { data: log } = await admin.from('content_imports').select('outcome').eq('lesson_external_id', M02.id).eq('dry_run', false);
    expect(log!.map((r) => r.outcome)).toEqual(expect.arrayContaining(['created', 'unchanged', 'rolled_back']));
  });
});

describe('FIRST STEPS tests: taking a test', () => {
  it('draft tests are listed only in tester mode; questions carry no answers and saving gives no feedback', async () => {
    const outsider = await onboard(await user('fsa-out'), false);
    expect(await rpc(outsider.c, 'get_assessments')).toEqual([]);
    await expect(rpc(outsider.c, 'start_assessment', { p_id: M02.id, p_client_key: `o_${run}` })).rejects.toThrow(/assessment_not_found/);

    const u = await onboard(await user('fsa-a'), true);
    const list = assessmentSummaries.parse(await rpc(u.c, 'get_assessments'));
    expect(list.map((t) => t.id)).toEqual(tests.map((t) => t.id));
    const m2 = list.find((t) => t.id === M02.id)!;
    expect(m2).toMatchObject({ kind: 'module', module: 2, available: true, questions: 7, open_questions: 1, listening_planned: 2 });
    expect(m2.level_id).not.toBeNull();

    const s = startAssessmentResponse.parse(await rpc(u.c, 'start_assessment', { p_id: M02.id, p_client_key: `a_${run}` }));
    const raw = JSON.stringify(s);
    expect(raw).not.toMatch(/option_id|"answer"|feedback|rubric|model|accepted_patterns/);
    expect(raw).not.toContain(M02.questions[6]!.answer.model!);
    const saved = await rpc<Record<string, unknown>>(u.c, 'submit_assessment_answer', {
      p_attempt_id: s.attempt_id, p_question_id: M02.questions[0]!.id, p_answer: { option_id: '1' } });
    expect(saved).toEqual({ saved: true, answered: 1, total: 7 });
    const { data: own } = await u.c.from('assessment_answers').select('is_correct').eq('attempt_id', s.attempt_id);
    expect(own).toEqual([{ is_correct: null }]);
    await expect(rpc(u.c, 'finish_assessment', { p_attempt_id: s.attempt_id })).rejects.toThrow(/assessment_incomplete/);
    await expect(rpc(u.c, 'submit_assessment_answer', { p_attempt_id: s.attempt_id, p_question_id: M02.questions[1]!.id, p_answer: { text: 'x' } }))
      .rejects.toThrow(/invalid_answer/);

    // resume: a new start returns the same attempt with saved answers marked
    const again = startAssessmentResponse.parse(await rpc(u.c, 'start_assessment', { p_id: M02.id, p_client_key: `a2_${run}` }));
    expect(again.attempt_id).toBe(s.attempt_id);
    expect(again.questions.map((q) => q.answered)).toEqual([true, false, false, false, false, false, false]);

    // another learner cannot use this attempt
    const other = await onboard(await user('fsa-b'), true);
    await expect(rpc(other.c, 'submit_assessment_answer', { p_attempt_id: s.attempt_id, p_question_id: M02.questions[0]!.id, p_answer: { option_id: '1' } }))
      .rejects.toThrow(/attempt_not_found/);
    const { data: foreign } = await other.c.from('assessment_answers').select('*').eq('attempt_id', s.attempt_id);
    expect(foreign).toEqual([]);
  });

  it('all correct with the model answer spoken → passed, no XP; replaying finish changes nothing', async () => {
    const u = await onboard(await user('fsa-c'), true);
    const { s, result } = await take(u, `c_${run}`);
    expect(result).toMatchObject({ result: 'passed', closed_correct: 6, closed_total: 6, open_pending: 0, xp_awarded: 0 });
    expect(result.pending_skills).toEqual(['listening']); // listening items are still planned
    expect(result.review.find((r) => r.id === M02.questions[6]!.id)).toMatchObject({ review_status: 'auto_accepted', is_correct: true });
    const again = assessmentResult.parse(await rpc(u.c, 'finish_assessment', { p_attempt_id: s.attempt_id }));
    expect(again).toEqual(result);
    const { data: w } = await admin.from('wallets').select('xp_total, lingo_coins').eq('user_id', u.id).maybeSingle();
    expect(Number(w?.xp_total ?? 0)).toBe(0);
    expect(Number(w?.lingo_coins ?? 0)).toBe(0);
    await expect(rpc(u.c, 'submit_assessment_answer', { p_attempt_id: s.attempt_id, p_question_id: M02.questions[0]!.id, p_answer: { option_id: '2' } }))
      .rejects.toThrow(/attempt_closed/);
  });

  it('below 80% closed → failed, with the correct answers shown after the end', async () => {
    const u = await onboard(await user('fsa-d'), true);
    const wrong = new Set([M02.questions[0]!.id, M02.questions[1]!.id]);
    const { result } = await take(u, `d_${run}`, (q) =>
      wrong.has(q.id) ? { option_id: q.options!.find((o) => o.id !== q.answer.option_id)!.id } : correctAnswer(q));
    expect(result).toMatchObject({ result: 'failed', closed_correct: 4, closed_total: 6 });
    const r0 = result.review.find((r) => r.id === M02.questions[0]!.id)!;
    expect(r0.is_correct).toBe(false);
    expect(r0.correct).toBeTruthy();
    expect(r0.feedback).toBeTruthy();
  });

  it('typed speaking that differs from the model waits for an independent review', async () => {
    const u = await onboard(await user('fsa-e'), true);
    const open = M02.questions[6]!;
    const { s, result } = await take(u, `e_${run}`, (q) => (q.id === open.id ? { mode: 'typed', text: 'Hi! I am Dana.' } : correctAnswer(q)));
    expect(result).toMatchObject({ result: 'pending_review', open_pending: 1 });
    expect(result.pending_skills).toEqual(['speaking', 'listening']);

    const list = await rpc<Array<Record<string, unknown>>>(reviewer.c, 'list_assessment_reviews');
    const item = list.find((x) => x.attempt_id === s.attempt_id)!;
    expect(item).toMatchObject({ question_id: open.id, evidence: 'text_fallback', given: ['Hi! I am Dana.'], model: open.answer.model });
    expect(JSON.stringify(item)).not.toMatch(/user_id|email|fsa-e/);
    await expect(rpc(u.c, 'list_assessment_reviews')).rejects.toThrow();
    await expect(rpc(u.c, 'review_assessment_answer', { p_attempt_id: s.attempt_id, p_question_id: open.id, p_accept: true })).rejects.toThrow();

    expect(await rpc(reviewer.c, 'review_assessment_answer', { p_attempt_id: s.attempt_id, p_question_id: open.id, p_accept: true }))
      .toMatchObject({ result: 'passed', open_pending: 0 });
    await expect(rpc(reviewer.c, 'review_assessment_answer', { p_attempt_id: s.attempt_id, p_question_id: open.id, p_accept: false }))
      .rejects.toThrow(/review_not_pending/);
    const after = assessmentResult.parse(await rpc(u.c, 'get_assessment_result', { p_attempt_id: s.attempt_id }));
    expect(after.result).toBe('passed');
    const { data: audit } = await admin.from('audit_logs').select('action').eq('entity_id', s.attempt_id);
    expect(audit!.map((a) => a.action)).toContain('review_assessment_answer');
  });

  it('staff cannot review their own answers (independent check)', async () => {
    const self = await onboard(await user('fsa-self', 'reviewer'), true);
    const open = M02.questions[6]!;
    const { s } = await take(self, `f_${run}`, (q) => (q.id === open.id ? { mode: 'typed', text: 'Hello, I am Zed' } : correctAnswer(q)));
    const mine = await rpc<Array<{ attempt_id: string }>>(self.c, 'list_assessment_reviews');
    expect(mine.some((x) => x.attempt_id === s.attempt_id)).toBe(false);
    await expect(rpc(self.c, 'review_assessment_answer', { p_attempt_id: s.attempt_id, p_question_id: open.id, p_accept: true }))
      .rejects.toThrow(/not_independent/);
    expect(await rpc(reviewer.c, 'review_assessment_answer', { p_attempt_id: s.attempt_id, p_question_id: open.id, p_accept: false }))
      .toMatchObject({ result: 'failed' });
  });
});

describe('FIRST STEPS tests: lock outside tester mode', () => {
  it('an approved module test opens only after every published lesson of the module is done', async () => {
    psql(`update private.assessments set status = 'approved' where external_id = '${M02.id}';
      update public.courses set audience = 'everyone' where external_id = 'EN-PREA1-FIRST-STEPS';`);
    try {
      const u = await user('fsa-lock');
      await rpc(u.c, 'complete_onboarding', { p_language: 'en', p_display_name: 'T', p_avatar_name: 'B', p_timezone: 'UTC' });
      await rpc(u.c, 'set_test_course', { p_course_external_id: 'EN-PREA1-FIRST-STEPS' }).catch(() => undefined);
      const { data: les } = await admin.from('lessons').select('id').eq('external_id', 'EN-PREA1-M02-L09').single();
      await admin.from('language_profiles').update({ course_id: (await admin.from('courses').select('id').eq('external_id', 'EN-PREA1-FIRST-STEPS').single()).data!.id })
        .eq('user_id', u.id).eq('language_code', 'en');
      const list = assessmentSummaries.parse(await rpc(u.c, 'get_assessments'));
      expect(list.map((t) => t.id)).toEqual([M02.id]); // drafts stay hidden
      expect(list[0]!.available).toBe(false);
      await expect(rpc(u.c, 'start_assessment', { p_id: M02.id, p_client_key: `l_${run}` })).rejects.toThrow(/assessment_locked/);
      await admin.from('user_lesson_progress').insert({ user_id: u.id, lesson_id: les!.id, best_score: 1 });
      expect(assessmentSummaries.parse(await rpc(u.c, 'get_assessments'))[0]!.available).toBe(true);
    } finally {
      psql(`update private.assessments set status = 'draft' where external_id = '${M02.id}';
        update public.courses set audience = 'testers' where external_id = 'EN-PREA1-FIRST-STEPS';`);
    }
  });
});
