'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { requireUser } from '@/lib/auth';
import { buildExercise, type ExerciseFormInput } from '@/lib/exerciseForm';

const s = (f: FormData, k: string) => String(f.get(k) ?? '');
const back = (lessonId: string, q: string): never => redirect(`/content/lessons/${lessonId}?${q}`);
const fail = (lessonId: string, msg: string): never => back(lessonId, `err=${encodeURIComponent(msg)}`);
const done = (lessonId: string, msg: string): never => { revalidatePath(`/content/lessons/${lessonId}`); return back(lessonId, `ok=${encodeURIComponent(msg)}`); };

export async function createLesson(form: FormData) {
  const { supabase } = await requireUser();
  const { data, error } = await supabase.rpc('create_lesson', {
    p_level_id: s(form, 'level_id'), p_title: s(form, 'title').trim() || 'New lesson', p_objective: s(form, 'objective').trim() || 'Objective',
  });
  if (error) redirect(`/content?err=${encodeURIComponent(error.message)}`);
  redirect(`/content/lessons/${data}`);
}

export async function createDraft(form: FormData) {
  const lessonId = s(form, 'lesson_id');
  const { supabase } = await requireUser();
  const { error } = await supabase.rpc('create_lesson_draft', { p_lesson_id: lessonId });
  if (error) fail(lessonId, error.message);
  done(lessonId, 'Создан новый черновик');
}

export async function saveVersion(form: FormData) {
  const lessonId = s(form, 'lesson_id');
  const { supabase } = await requireUser();
  const xp = Number(s(form, 'xp_reward'));
  const coins = Number(s(form, 'coin_reward'));
  const { data, error } = await supabase.from('lesson_versions').update({
    title: s(form, 'title').trim(), objective: s(form, 'objective').trim(), cefr: s(form, 'cefr'),
    xp_reward: Number.isFinite(xp) ? xp : 0, coin_reward: Number.isFinite(coins) ? coins : 0, source: s(form, 'source').trim() || null,
  }).eq('id', s(form, 'version_id')).select('id');
  if (error || !data?.length) fail(lessonId, error?.message ?? 'Нельзя изменить: версия не в статусе draft или нет прав');
  done(lessonId, 'Сохранено');
}

function formInput(form: FormData): ExerciseFormInput {
  return {
    type: s(form, 'type'), skill: s(form, 'skill'), question: s(form, 'question'), options: s(form, 'options'),
    tokens: s(form, 'tokens'), audioText: s(form, 'audio_text'), audioLang: s(form, 'audio_lang'),
    placeholder: s(form, 'placeholder'), hint: s(form, 'hint'), answers: s(form, 'answers'), explanation: s(form, 'explanation'),
  };
}

export async function saveExercise(form: FormData) {
  const lessonId = s(form, 'lesson_id');
  const versionId = s(form, 'version_id');
  const exerciseId = s(form, 'exercise_id');
  const built = buildExercise(formInput(form));
  if (!built.ok) fail(lessonId, built.errors.join('; '));
  if (!built.ok) return;
  const { supabase } = await requireUser();
  const e = built.value;
  let id = exerciseId;
  if (exerciseId) {
    const { data, error } = await supabase.from('exercises').update({ type: e.type, skill: e.skill, prompt: e.prompt, hint: e.hint })
      .eq('id', exerciseId).select('id');
    if (error || !data?.length) fail(lessonId, error?.message ?? 'Нет прав или версия не черновик');
  } else {
    const { data: last } = await supabase.from('exercises').select('sort_order').eq('lesson_version_id', versionId)
      .order('sort_order', { ascending: false }).limit(1);
    const { data, error } = await supabase.from('exercises').insert({
      lesson_version_id: versionId, sort_order: (last?.[0]?.sort_order ?? 0) + 1, type: e.type, skill: e.skill, prompt: e.prompt, hint: e.hint,
    }).select('id').single();
    if (error || !data) fail(lessonId, error?.message ?? 'Не удалось добавить');
    id = data!.id;
  }
  const { error: kErr } = await supabase.from('exercise_keys')
    .upsert({ exercise_id: id, accepted_answers: e.acceptedAnswers, explanation: e.explanation });
  if (kErr) fail(lessonId, kErr.message);
  done(lessonId, 'Задание сохранено');
}

export async function deleteExercise(form: FormData) {
  const lessonId = s(form, 'lesson_id');
  const { supabase } = await requireUser();
  const { data, error } = await supabase.from('exercises').delete().eq('id', s(form, 'exercise_id')).select('id');
  if (error || !data?.length) fail(lessonId, error?.message ?? 'Нельзя удалить');
  done(lessonId, 'Задание удалено');
}

export async function workflow(form: FormData) {
  const lessonId = s(form, 'lesson_id');
  const versionId = s(form, 'version_id');
  const action = s(form, 'action');
  const { supabase } = await requireUser();
  const fn = action === 'submit' ? 'submit_for_review' : action === 'return' ? 'return_to_draft' : action === 'publish' ? 'publish_lesson_version' : null;
  if (!fn) fail(lessonId, 'Unknown action');
  const { error } = await supabase.rpc(fn!, { p_version_id: versionId });
  if (error) fail(lessonId, error.message);
  done(lessonId, action === 'publish' ? 'Опубликовано: ученики получат эту версию при следующем запуске миссии' : 'Статус обновлён');
}
