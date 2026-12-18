/**
 * Course & level management (spec §14 admin, §17 roles, §19 authorization).
 * Structural writes go only through audited RPCs; editors cannot publish; integrity rules
 * prevent empty published courses/levels and languages left without a course.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

let learner: Awaited<ReturnType<typeof user>>;
let editor: Awaited<ReturnType<typeof user>>;
let reviewer: Awaited<ReturnType<typeof user>>;
let owner: Awaited<ReturnType<typeof user>>;
let courseId = '';
let levelId = '';
let level2Id = '';
let lessonId = '';

beforeAll(async () => {
  learner = await user('st-learner');
  editor = await user('st-editor', 'content_editor');
  reviewer = await user('st-reviewer', 'reviewer');
  owner = await user('st-admin', 'admin');
  // Re-runnability: retire Spanish courses from earlier runs (integrity checks count published courses).
  await admin.from('courses').update({ status: 'archived' }).eq('target_language_code', 'es');
});

afterAll(async () => {
  // Leave shared reference data as the other suites expect it.
  await admin.from('languages').update({ status: 'coming_soon' }).eq('code', 'es');
});

describe('course structure management', () => {
  it('learners cannot create courses', async () => {
    await expect(rpc(learner.c, 'create_course', { p_language: 'es', p_cefr: 'A2', p_title: 'x course' })).rejects.toThrow(/forbidden/);
  });

  it('editor creates a draft course, level and lesson; lesson inherits course CEFR', async () => {
    courseId = await rpc<string>(editor.c, 'create_course', { p_language: 'es', p_cefr: 'A2', p_title: `Spanish A2 test ${run}` });
    const { data: course } = await admin.from('courses').select('status, is_seed, cefr').eq('id', courseId).single();
    expect(course).toMatchObject({ status: 'draft', is_seed: false, cefr: 'A2' });

    levelId = await rpc<string>(editor.c, 'create_level', { p_course_id: courseId, p_world: 'NOVA', p_title: 'Level one', p_description: 'Greetings' });
    lessonId = await rpc<string>(editor.c, 'create_lesson', { p_level_id: levelId, p_title: 'Hola', p_objective: 'Say hello' });
    const { data: v } = await admin.from('lesson_versions').select('cefr, status').eq('lesson_id', lessonId).single();
    expect(v).toMatchObject({ cefr: 'A2', status: 'draft' });
  });

  it('rejects invalid input', async () => {
    await expect(rpc(editor.c, 'create_course', { p_language: 'xx', p_cefr: 'A1', p_title: 'Bad lang' })).rejects.toThrow(/language_not_found/);
    await expect(rpc(editor.c, 'create_level', { p_course_id: courseId, p_world: 'NOVA', p_title: ' ', p_description: '' })).rejects.toThrow(/invalid_title/);
    await expect(rpc(editor.c, 'create_lesson', { p_level_id: levelId, p_title: 'Ok title', p_objective: '' })).rejects.toThrow(/invalid_objective/);
  });

  it('direct table writes are blocked even for staff', async () => {
    const ins = await editor.c.from('courses').insert({ target_language_code: 'es', cefr: 'A1', title: 'direct', status: 'published' });
    expect(ins.error).toBeTruthy();
    const upd = await editor.c.from('levels').update({ status: 'published' }).eq('id', levelId).select();
    expect(upd.error ?? (upd.data?.length === 0 ? 'no rows' : null)).toBeTruthy();
    const { data } = await admin.from('levels').select('status').eq('id', levelId).single();
    expect(data!.status).toBe('draft');
  });

  it('nothing empty can be published, and editors cannot publish', async () => {
    await expect(rpc(editor.c, 'set_level_status', { p_level_id: levelId, p_status: 'published' })).rejects.toThrow(/forbidden/);
    await expect(rpc(reviewer.c, 'set_level_status', { p_level_id: levelId, p_status: 'published' })).rejects.toThrow(/level_has_no_published_lessons/);
    await expect(rpc(reviewer.c, 'set_course_status', { p_course_id: courseId, p_status: 'published' })).rejects.toThrow(/course_has_no_published_content/);
  });

  it('draft levels are invisible to learners; full publish chain works', async () => {
    const hidden = await learner.c.from('levels').select('id').eq('id', levelId);
    expect(hidden.data).toEqual([]);

    const { data: ver } = await admin.from('lesson_versions').select('id').eq('lesson_id', lessonId).single();
    const ex = await editor.c.from('exercises').insert({
      lesson_version_id: ver!.id, sort_order: 1, type: 'multiple_choice', skill: 'vocabulary',
      prompt: { question: '“Hola” means…', options: [{ id: 'a', text: 'Hello' }, { id: 'b', text: 'Bye' }] }, hint: null,
    }).select('id').single();
    expect(ex.error).toBeNull();
    expect((await editor.c.from('exercise_keys').insert({ exercise_id: ex.data!.id, accepted_answers: ['a'], explanation: null })).error).toBeNull();
    await rpc(editor.c, 'submit_for_review', { p_version_id: ver!.id });
    await rpc(reviewer.c, 'publish_lesson_version', { p_version_id: ver!.id });

    await rpc(reviewer.c, 'set_level_status', { p_level_id: levelId, p_status: 'published' });
    await rpc(reviewer.c, 'set_course_status', { p_course_id: courseId, p_status: 'published' });
    const visible = await learner.c.from('levels').select('id').eq('id', levelId);
    expect(visible.data).toHaveLength(1);
  });

  it('published structure: editors cannot edit, admins can', async () => {
    await expect(rpc(editor.c, 'update_course', { p_course_id: courseId, p_title: 'Renamed', p_cefr: 'A2' })).rejects.toThrow(/not_draft/);
    await expect(rpc(editor.c, 'update_level', { p_level_id: levelId, p_world: 'NOVA', p_title: 'Renamed', p_description: '' })).rejects.toThrow(/not_draft/);
    await rpc(owner.c, 'update_course', { p_course_id: courseId, p_title: `Spanish A2 (${run})`, p_cefr: 'A2' });
    const { data } = await admin.from('courses').select('title').eq('id', courseId).single();
    expect(data!.title).toBe(`Spanish A2 (${run})`);
  });

  it('reordering: editors move only draft levels; admin can swap', async () => {
    level2Id = await rpc<string>(editor.c, 'create_level', { p_course_id: courseId, p_world: 'LEXORA', p_title: 'Level two', p_description: '' });
    await expect(rpc(editor.c, 'move_level', { p_level_id: level2Id, p_direction: -1 })).rejects.toThrow(/not_draft/);
    await rpc(owner.c, 'move_level', { p_level_id: level2Id, p_direction: -1 });
    const { data } = await admin.from('levels').select('id, sort_order').eq('course_id', courseId).order('sort_order');
    expect(data!.map((l) => l.id)).toEqual([level2Id, levelId]);
    await rpc(owner.c, 'move_level', { p_level_id: level2Id, p_direction: -1 }); // already first: no-op
    await rpc(owner.c, 'move_level', { p_level_id: level2Id, p_direction: 1 });
    const { data: after } = await admin.from('levels').select('id').eq('course_id', courseId).order('sort_order');
    expect(after!.map((l) => l.id)).toEqual([levelId, level2Id]);
  });

  it('archiving keeps integrity: only admins, never leaving published course or available language empty', async () => {
    await expect(rpc(reviewer.c, 'set_level_status', { p_level_id: levelId, p_status: 'archived' })).rejects.toThrow(/forbidden/);
    await expect(rpc(owner.c, 'set_level_status', { p_level_id: levelId, p_status: 'archived' })).rejects.toThrow(/course_needs_content/);

    await rpc(owner.c, 'set_language_status', { p_code: 'es', p_status: 'available' });
    await expect(rpc(owner.c, 'set_course_status', { p_course_id: courseId, p_status: 'archived' })).rejects.toThrow(/language_needs_course/);
    await rpc(owner.c, 'set_language_status', { p_code: 'es', p_status: 'coming_soon' });

    await rpc(owner.c, 'set_course_status', { p_course_id: courseId, p_status: 'archived' });
    await rpc(owner.c, 'set_level_status', { p_level_id: levelId, p_status: 'archived' });
    await rpc(owner.c, 'set_level_status', { p_level_id: levelId, p_status: 'draft' });
    await expect(rpc(owner.c, 'set_level_status', { p_level_id: levelId, p_status: 'review' })).rejects.toThrow(/invalid_transition/);
  });

  it('every structural change is audited', async () => {
    const { data } = await admin.from('audit_logs').select('action').in('entity_id', [courseId, levelId, level2Id]);
    expect(data!.map((a) => a.action)).toEqual(expect.arrayContaining([
      'create_course', 'update_course', 'set_course_status', 'create_level', 'move_level', 'set_level_status',
    ]));
  });
});
