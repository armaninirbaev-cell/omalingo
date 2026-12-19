/**
 * Multiple language profiles (spec §3 CORE): one account, one hero, separate progress per language,
 * account XP shared. Only 'available' languages with a published course can be added.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { homeResponse, journeyResponse, flattenLessons } from '@omalingo/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execSync } from 'node:child_process';

const st = JSON.parse(execSync('supabase status -o json', { cwd: '../..', stdio: ['ignore', 'pipe', 'ignore'] }).toString());
const admin = createClient(st.API_URL, st.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const run = Date.now().toString(36);

async function user(tag: string, role?: string) {
  const c = createClient(st.API_URL, st.ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await c.auth.signUp({ email: `${tag}.${run}@test.omalingo.local`, password: 'Secret-pass-123' });
  if (error) throw error;
  if (role) await admin.from('staff_roles').insert({ user_id: data.user!.id, role });
  return { c, id: data.user!.id };
}
async function rpc<T>(c: SupabaseClient, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await c.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

/** Builds and publishes a tiny Spanish course through the real staff workflow. */
async function publishSpanishCourse(staff: SupabaseClient): Promise<void> {
  const course = await rpc<string>(staff, 'create_course', { p_language: 'pt-BR', p_cefr: 'A1', p_title: `Portuguese A1 ${run}` });
  const level = await rpc<string>(staff, 'create_level', { p_course_id: course, p_world: 'NOVA', p_title: 'Hola', p_description: '' });
  const lesson = await rpc<string>(staff, 'create_lesson', { p_level_id: level, p_title: 'Saludos', p_objective: 'Greet' });
  const { data: v } = await admin.from('lesson_versions').select('id').eq('lesson_id', lesson).single();
  const { data: ex } = await staff.from('exercises').insert({
    lesson_version_id: v!.id, sort_order: 1, type: 'multiple_choice', skill: 'vocabulary',
    prompt: { question: 'Hola =', options: [{ id: 'a', text: 'Hello' }, { id: 'b', text: 'Bye' }] }, hint: null,
  }).select('id').single();
  await staff.from('exercise_keys').insert({ exercise_id: ex!.id, accepted_answers: ['a'], explanation: null });
  await rpc(staff, 'submit_for_review', { p_version_id: v!.id });
  await rpc(staff, 'publish_lesson_version', { p_version_id: v!.id });
  await rpc(staff, 'set_level_status', { p_level_id: level, p_status: 'published' });
  await rpc(staff, 'set_course_status', { p_course_id: course, p_status: 'published' });
  await rpc(staff, 'set_language_status', { p_code: 'pt-BR', p_status: 'available' });
}

async function addedEvents(): Promise<number> {
  const { count } = await admin.from('analytics_events').select('*', { count: 'exact', head: true })
    .eq('event_name', 'language_added').contains('props', { language: 'pt-BR' });
  return count ?? 0;
}

let L: Awaited<ReturnType<typeof user>>;
let fresh: Awaited<ReturnType<typeof user>>;

beforeAll(async () => {
  const owner = await user('lang-admin', 'admin');
  // Re-runnability: retire courses created by earlier runs so this run's course is the one learners get.
  await admin.from('courses').update({ status: 'archived' }).eq('target_language_code', 'pt-BR');
  L = await user('lang-learner');
  fresh = await user('lang-fresh');
  await rpc(L.c, 'complete_onboarding', { p_language: 'en', p_display_name: 'L', p_avatar_name: 'B', p_timezone: 'UTC' });
  await publishSpanishCourse(owner.c);
});

afterAll(async () => {
  await admin.from('languages').update({ status: 'coming_soon' }).eq('code', 'pt-BR');
});

describe('language profiles', () => {
  it('cannot add a language that is not available', async () => {
    await expect(rpc(L.c, 'set_active_language', { p_language: 'kk' })).rejects.toThrow(/language_not_available/);
    await expect(rpc(L.c, 'set_active_language', { p_language: 'zz' })).rejects.toThrow(/language_not_available/);
  });

  it('requires completed onboarding', async () => {
    await expect(rpc(fresh.c, 'set_active_language', { p_language: 'pt-BR' })).rejects.toThrow(/onboarding_required/);
  });

  it('adds a second language with its own course and unassessed CEFR; account XP is shared', async () => {
    const before = homeResponse.parse(await rpc(L.c, 'get_home'));
    const eventsBefore = await addedEvents();
    const r = await rpc<{ added: boolean }>(L.c, 'set_active_language', { p_language: 'pt-BR' });
    expect(r.added).toBe(true);
    expect(await addedEvents()).toBe(eventsBefore + 1);
    const home = homeResponse.parse(await rpc(L.c, 'get_home'));
    expect(home.profile.active_language).toBe('pt-BR');
    expect(home.languages.map((l) => l.code).sort()).toEqual(['en', 'pt-BR']);
    expect(home.languages.find((l) => l.code === 'pt-BR')).toMatchObject({ cefr: null, xp: 0 });
    expect(home.wallet).toEqual(before.wallet);
    expect(home.avatar).toEqual(before.avatar);
    const j = journeyResponse.parse(await rpc(L.c, 'get_journey'));
    expect(j.course?.title).toBe(`Portuguese A1 ${run}`);
    expect(flattenLessons(j)[0]!.state).toBe('available');
  });

  it('switching back keeps progress and does not log language_added twice', async () => {
    const addedAfterFirst = await addedEvents();
    const again = await rpc<{ added: boolean }>(L.c, 'set_active_language', { p_language: 'en' });
    expect(again.added).toBe(false);
    const j = journeyResponse.parse(await rpc(L.c, 'get_journey'));
    expect(j.course?.title).toMatch(/English/);
    const back = await rpc<{ added: boolean }>(L.c, 'set_active_language', { p_language: 'pt-BR' });
    expect(back.added).toBe(false);
    expect(await addedEvents()).toBe(addedAfterFirst);
  });
});
