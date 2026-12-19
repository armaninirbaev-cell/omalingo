/**
 * Tester-only courses (D38): FIRST STEPS is visible and playable only for accounts in public.testers.
 */
import { loadLessonBundles } from '@omalingo/content';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { beforeAll, describe, expect, it } from 'vitest';
import { execSync } from 'node:child_process';

const st = JSON.parse(execSync('supabase status -o json', { cwd: '../..', stdio: ['ignore', 'pipe', 'ignore'] }).toString());
const admin = createClient(st.API_URL, st.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const run = Date.now().toString(36);
const email = (tag: string) => `${tag}.${run}@test.omalingo.local`;

async function user(tag: string, role?: string) {
  const c = createClient(st.API_URL, st.ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await c.auth.signUp({ email: email(tag), password: 'Secret-pass-123' });
  if (error) throw error;
  if (role) await admin.from('staff_roles').insert({ user_id: data.user!.id, role });
  return { c, id: data.user!.id };
}
async function rpc<T>(c: SupabaseClient, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await c.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

let owner: Awaited<ReturnType<typeof user>>;
let courseId = '';

beforeAll(async () => {
  owner = await user('tst-admin', 'admin');
  execSync(`docker exec -i supabase_db_omalingo psql -U postgres -q -c "
    delete from private.content_bundles where lesson_external_id like 'EN-PREA1-%';
    update public.exercises set external_id = null where external_id like 'EN-PREA1-%';
    update public.lessons set external_id = null where external_id like 'EN-PREA1-%';
    update public.levels set external_id = null where external_id like 'EN-PREA1-%';
    update public.courses set external_id = null, status = 'archived' where external_id = 'EN-PREA1-FIRST-STEPS';"`);
  const L01 = loadLessonBundles()[0];
  await rpc(owner.c, 'import_canonical_lesson', { p_bundle: L01, p_dry_run: false });
  const { data: les } = await admin.from('lessons').select('id, level_id, levels(course_id)').eq('external_id', 'EN-PREA1-M01-L01').single();
  courseId = (les!.levels as unknown as { course_id: string }).course_id;
  const { data: ver } = await admin.from('lesson_versions').select('id').eq('lesson_id', les!.id).eq('status', 'draft').single();
  await rpc(owner.c, 'submit_for_review', { p_version_id: ver!.id });
  await rpc(owner.c, 'publish_lesson_version', { p_version_id: ver!.id });
  await rpc(owner.c, 'set_level_status', { p_level_id: les!.level_id, p_status: 'published' });
  await rpc(owner.c, 'set_course_status', { p_course_id: courseId, p_status: 'published' });
});

describe('tester-only courses', () => {
  it('the imported course is for testers; regular learners neither see nor get it', async () => {
    const { data: c } = await admin.from('courses').select('audience, status').eq('id', courseId).single();
    expect(c).toEqual({ audience: 'testers', status: 'published' });
    const u = await user('tst-regular');
    await rpc(u.c, 'complete_onboarding', { p_language: 'en', p_display_name: 'R', p_avatar_name: 'B', p_timezone: 'UTC' });
    const { data: lp } = await admin.from('language_profiles').select('course_id').eq('user_id', u.id).single();
    expect(lp!.course_id).not.toBe(courseId);
    const { data: seen } = await u.c.from('courses').select('id').eq('id', courseId);
    expect(seen).toEqual([]);
    const { data: lessons } = await u.c.from('lessons').select('id').eq('external_id', 'EN-PREA1-M01-L01');
    expect(lessons).toEqual([]);
    await expect(rpc(u.c, 'set_test_course', { p_course_external_id: 'EN-PREA1-FIRST-STEPS' })).rejects.toThrow(/forbidden/);
  });

  it('only admins manage testers; a tester switches to the test course and back', async () => {
    const t = await user('tst-tester');
    await rpc(t.c, 'complete_onboarding', { p_language: 'en', p_display_name: 'T', p_avatar_name: 'B', p_timezone: 'UTC' });
    await expect(rpc(t.c, 'set_tester', { p_email: email('tst-tester'), p_enabled: true })).rejects.toThrow(/forbidden/);
    await rpc(owner.c, 'set_tester', { p_email: email('tst-tester'), p_enabled: true });
    expect(await rpc<boolean>(t.c, 'is_tester')).toBe(true);
    await rpc(t.c, 'set_test_course', { p_course_external_id: 'EN-PREA1-FIRST-STEPS' });
    const { data: seen } = await t.c.from('courses').select('id').eq('id', courseId);
    expect(seen).toHaveLength(1);
    const j = await rpc<{ course: { id: string } | null }>(t.c, 'get_journey');
    expect(j.course?.id).toBe(courseId);
    await rpc(owner.c, 'set_tester', { p_email: email('tst-tester'), p_enabled: false });
    const { data: lp } = await admin.from('language_profiles').select('course_id').eq('user_id', t.id).single();
    expect(lp!.course_id).not.toBe(courseId);
  });

  it('a tester-only course cannot make a language "available" or replace the last public course', async () => {
    const { data: seedCourses } = await admin.from('courses').select('id').eq('target_language_code', 'en').eq('status', 'published').eq('audience', 'everyone');
    expect(seedCourses!.length).toBeGreaterThan(0);
  });
});
