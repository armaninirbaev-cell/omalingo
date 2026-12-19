/**
 * Lesson import (D32): validated file → drafts in one transaction, source recorded, audited.
 * Only admin/content_editor; nothing is visible to learners until published.
 */
import { LESSON_IMPORT_FORMAT, validateLessonImport } from '@omalingo/domain';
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
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

const mc = { type: 'multiple_choice', skill: 'vocabulary', prompt: { question: 'Selamat pagi = ?', options: [{ id: 'a', text: 'Доброе утро' }, { id: 'b', text: 'Пока' }] }, answers: ['a'], explanation: 'Selamat pagi — доброе утро.' };
const order = { type: 'word_order', skill: 'grammar', prompt: { question: 'Соберите', tokens: ['nama', 'saya', 'Budi'] }, answers: ['nama saya Budi'] };
const text = { type: 'text_input', skill: 'writing', prompt: { question: 'Переведите «спасибо»' }, answers: ['terima kasih'] };
const fileText = (n: number) => JSON.stringify({ format: LESSON_IMPORT_FORMAT, lessons: Array.from({ length: n }, (_, i) => ({ title: `Import ${run} #${i + 1}`, objective: 'Тест импорта', exercises: [mc, order, text] })) });
function lessons(n: number) {
  const r = validateLessonImport(fileText(n));
  if (!r.ok) throw new Error(r.errors.join('\n'));
  return r.lessons;
}

let editor: Awaited<ReturnType<typeof user>>;
let reviewer: Awaited<ReturnType<typeof user>>;
let learner: Awaited<ReturnType<typeof user>>;
let levelId = '';

beforeAll(async () => {
  editor = await user('imp-editor', 'content_editor');
  reviewer = await user('imp-reviewer', 'reviewer');
  learner = await user('imp-learner');
  const courseId = await rpc<string>(editor.c, 'create_course', { p_language: 'id', p_cefr: 'A1', p_title: `Import test ${run}` });
  levelId = await rpc<string>(editor.c, 'create_level', { p_course_id: courseId, p_world: 'NOVA', p_title: 'Import level', p_description: '' });
});

describe('import_lessons', () => {
  it('editor imports drafts with exercises, keys, source and audit', async () => {
    const res = await rpc<{ lesson_ids: string[]; lessons: number; exercises: number }>(editor.c, 'import_lessons',
      { p_level_id: levelId, p_lessons: lessons(2), p_source: 'ai_generated' });
    expect(res).toMatchObject({ lessons: 2, exercises: 6 });
    const { data: vers } = await admin.from('lesson_versions').select('lesson_id, status, source, cefr, title, exercises(sort_order, type, exercise_keys(accepted_answers))')
      .in('lesson_id', res.lesson_ids);
    expect(vers).toHaveLength(2);
    for (const v of vers!) {
      expect(v).toMatchObject({ status: 'draft', source: 'ai_generated', cefr: 'A1' });
      const ex = [...v.exercises].sort((a, b) => a.sort_order - b.sort_order);
      expect(ex.map((e) => e.type)).toEqual(['multiple_choice', 'word_order', 'text_input']);
      expect((ex[0]!.exercise_keys as unknown as { accepted_answers: string[] }).accepted_answers).toEqual(['a']);
    }
    const { data: order1 } = await admin.from('lessons').select('sort_order').in('id', res.lesson_ids).order('sort_order');
    expect(order1!.map((l) => l.sort_order)).toEqual([1, 2]);
    const { data: audit } = await admin.from('audit_logs').select('details').eq('action', 'import_lessons').eq('entity_id', levelId);
    expect(audit![0]!.details).toMatchObject({ lessons: 2, exercises: 6, source: 'ai_generated' });

    // Imported lessons go through the normal workflow and can be published.
    const ver = await admin.from('lesson_versions').select('id').eq('lesson_id', res.lesson_ids[0]!).single();
    await rpc(editor.c, 'submit_for_review', { p_version_id: ver.data!.id });
    await rpc(reviewer.c, 'publish_lesson_version', { p_version_id: ver.data!.id });
  });

  it('appends after existing lessons', async () => {
    const res = await rpc<{ lesson_ids: string[] }>(editor.c, 'import_lessons', { p_level_id: levelId, p_lessons: lessons(1), p_source: 'manual' });
    const { data } = await admin.from('lessons').select('sort_order').eq('id', res.lesson_ids[0]!).single();
    expect(data!.sort_order).toBe(3);
  });

  it('is all or nothing: one bad exercise stores nothing', async () => {
    const bad = lessons(2);
    bad[1]!.exercises[0]!.answers = ['z'];
    const before = await admin.from('lessons').select('*', { count: 'exact', head: true }).eq('level_id', levelId);
    await expect(rpc(editor.c, 'import_lessons', { p_level_id: levelId, p_lessons: bad, p_source: 'ai_generated' })).rejects.toThrow(/invalid_import/);
    const after = await admin.from('lessons').select('*', { count: 'exact', head: true }).eq('level_id', levelId);
    expect(after.count).toBe(before.count);
  });

  it('rejects malformed speaking, too few exercises and unknown source', async () => {
    const sp = lessons(1);
    sp[0]!.exercises[2] = { ...sp[0]!.exercises[2]!, type: 'speaking' }; // no target_text / speech_lang
    await expect(rpc(editor.c, 'import_lessons', { p_level_id: levelId, p_lessons: sp, p_source: 'manual' })).rejects.toThrow(/invalid_import/);
    const few = lessons(1);
    few[0]!.exercises = few[0]!.exercises.slice(0, 2);
    await expect(rpc(editor.c, 'import_lessons', { p_level_id: levelId, p_lessons: few, p_source: 'manual' })).rejects.toThrow(/invalid_import/);
    await expect(rpc(editor.c, 'import_lessons', { p_level_id: levelId, p_lessons: lessons(1), p_source: 'gpt' })).rejects.toThrow(/invalid_source/);
  });

  it('only admin/content_editor may import', async () => {
    await expect(rpc(learner.c, 'import_lessons', { p_level_id: levelId, p_lessons: lessons(1), p_source: 'manual' })).rejects.toThrow(/forbidden/);
    await expect(rpc(reviewer.c, 'import_lessons', { p_level_id: levelId, p_lessons: lessons(1), p_source: 'manual' })).rejects.toThrow(/forbidden/);
  });

  it('learners cannot read imported drafts or their answer keys', async () => {
    const { data: drafts } = await learner.c.from('lesson_versions').select('id').eq('status', 'draft').eq('source', 'ai_generated');
    expect(drafts).toEqual([]);
    const { data: keys } = await learner.c.from('exercise_keys').select('exercise_id').limit(1);
    expect(keys ?? []).toEqual([]);
  });
});
