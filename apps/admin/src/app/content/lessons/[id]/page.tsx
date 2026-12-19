import { CEFR_LEVELS, EXERCISE_TYPES, SKILLS, AUTHORING_EXERCISE_TYPES } from '@omalingo/domain';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { hasRole, requireUser } from '@/lib/auth';
import { type ExerciseFormInput, toForm } from '@/lib/exerciseForm';

import { NoAccess } from '../../../no-access';
import { createDraft, deleteExercise, saveExercise, saveVersion, workflow } from '../../actions';

const EMPTY: ExerciseFormInput = { type: 'multiple_choice', skill: 'vocabulary', question: '', options: 'a|\nb|\nc|', tokens: '', audioText: '', audioLang: 'en-US', targetText: '', placeholder: '', hint: '', answers: '', explanation: '' };

export default async function LessonEditor({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; err?: string }> }) {
  const ctx = await requireUser();
  if (ctx.roles.length === 0) return <NoAccess />;
  const { id } = await params;
  const { ok, err } = await searchParams;
  const canEdit = hasRole(ctx, 'admin', 'content_editor');
  const canReview = hasRole(ctx, 'admin', 'reviewer');

  const { data: lesson } = await ctx.supabase.from('lessons').select('id, published_version_id, levels(title, world_code)').eq('id', id).maybeSingle();
  if (!lesson) notFound();
  const { data: versions } = await ctx.supabase.from('lesson_versions').select('*').eq('lesson_id', id).order('version', { ascending: false });
  const current = versions?.find((v) => v.status === 'draft' || v.status === 'review') ?? versions?.find((v) => v.id === lesson.published_version_id) ?? versions?.[0];
  const { data: exercises } = current
    ? await ctx.supabase.from('exercises').select('id, sort_order, type, skill, prompt, hint, exercise_keys(accepted_answers, explanation)').eq('lesson_version_id', current.id).order('sort_order')
    : { data: [] };
  const editable = canEdit && current?.status === 'draft';
  const level = lesson.levels as unknown as { title: string; world_code: string } | null;

  return (
    <>
      <p className="row"><Link href="/content">← Контент</Link><Link href={`/content/lessons/${id}/preview${current ? `?v=${current.id}` : ''}`}>Предпросмотр урока</Link></p>
      <h1>{current?.title ?? 'Урок'} <span className="muted">· {level?.world_code} · {level?.title}</span></h1>
      {current?.source === 'ai_generated' ? <p className="muted"><span className="badge">ИИ</span> Урок создан с помощью ИИ: перед публикацией проверьте ответы и переводы в предпросмотре.</p> : null}
      {ok ? <p className="ok" role="status">{ok}</p> : null}
      {err ? <p className="error" role="alert">{err}</p> : null}

      <div className="card">
        <h2>Версии</h2>
        <table>
          <thead><tr><th>Версия</th><th>Статус</th><th>Название</th><th>Опубликована</th></tr></thead>
          <tbody>{(versions ?? []).map((v) => (
            <tr key={v.id}><td>v{v.version}{v.id === current?.id ? ' ◀' : ''}</td><td><span className={`badge ${v.status}`}>{v.status}</span></td><td>{v.title}</td><td>{v.published_at ? new Date(v.published_at).toLocaleString('ru-RU') : '—'}</td></tr>
          ))}</tbody>
        </table>
        <div className="row">
          {canEdit && !versions?.some((v) => v.status === 'draft' || v.status === 'review') ? (
            <form action={createDraft}><input type="hidden" name="lesson_id" value={id} /><button type="submit">Создать новый черновик</button></form>
          ) : null}
          {current?.status === 'draft' && canEdit ? (
            <form action={workflow}><input type="hidden" name="lesson_id" value={id} /><input type="hidden" name="version_id" value={current.id} />
              <input type="hidden" name="action" value="submit" /><button type="submit">Отправить на проверку</button></form>
          ) : null}
          {current?.status === 'review' && canReview ? (
            <>
              <form action={workflow}><input type="hidden" name="lesson_id" value={id} /><input type="hidden" name="version_id" value={current.id} />
                <input type="hidden" name="action" value="publish" /><button type="submit">Опубликовать</button></form>
              <form action={workflow}><input type="hidden" name="lesson_id" value={id} /><input type="hidden" name="version_id" value={current.id} />
                <input type="hidden" name="action" value="return" /><button className="secondary" type="submit">Вернуть в черновик</button></form>
            </>
          ) : null}
          {current?.status === 'review' && !canReview ? <span className="muted">Ожидает рецензента (reviewer).</span> : null}
        </div>
      </div>

      {current ? (
        <form action={saveVersion} className="card">
          <h2>Параметры версии v{current.version}</h2>
          <input type="hidden" name="lesson_id" value={id} /><input type="hidden" name="version_id" value={current.id} />
          <fieldset disabled={!editable} style={{ border: 0, padding: 0, display: 'grid', gap: 10 }}>
            <label>Название<input name="title" defaultValue={current.title} required maxLength={120} /></label>
            <label>Учебная цель<textarea name="objective" defaultValue={current.objective} required maxLength={400} /></label>
            <div className="grid2">
              <label>CEFR<select name="cefr" defaultValue={current.cefr}>{CEFR_LEVELS.map((c) => <option key={c}>{c}</option>)}</select></label>
              <label>Источник / автор<input name="source" defaultValue={current.source ?? ''} /></label>
              <label>XP за первое прохождение<input name="xp_reward" type="number" min={0} max={1000} defaultValue={current.xp_reward} /></label>
              <label>Lingo за первое прохождение<input name="coin_reward" type="number" min={0} max={1000} defaultValue={current.coin_reward} /></label>
            </div>
            {editable ? <button type="submit">Сохранить</button> : <p className="muted">Редактировать можно только черновик. Опубликованные версии неизменяемы.</p>}
          </fieldset>
        </form>
      ) : null}

      <div className="card">
        <h2>Задания ({exercises?.length ?? 0})</h2>
        {(exercises ?? []).map((e) => {
          const key = (e.exercise_keys as unknown as { accepted_answers: string[]; explanation: string | null } | null);
          return (
            <ExerciseForm key={e.id} lessonId={id} versionId={current!.id} exerciseId={e.id} editable={!!editable}
              title={`#${e.sort_order} · ${e.type} · ${e.skill}`}
              value={toForm(e as never, key?.accepted_answers ?? [], key?.explanation ?? null)} />
          );
        })}
        {editable ? <ExerciseForm lessonId={id} versionId={current!.id} editable title="Новое задание" value={EMPTY} /> : null}
      </div>
    </>
  );
}

function ExerciseForm({ lessonId, versionId, exerciseId, editable, title, value }: {
  lessonId: string; versionId: string; exerciseId?: string; editable: boolean; title: string; value: ExerciseFormInput;
}) {
  return (
    <details className="card" style={{ background: 'var(--raised)' }} open={!exerciseId}>
      <summary><strong>{title}</strong> <span className="muted">{value.question}</span></summary>
      <form action={saveExercise} style={{ display: 'grid', gap: 10, marginTop: 10 }}>
        <input type="hidden" name="lesson_id" value={lessonId} /><input type="hidden" name="version_id" value={versionId} />
        {exerciseId ? <input type="hidden" name="exercise_id" value={exerciseId} /> : null}
        <fieldset disabled={!editable} style={{ border: 0, padding: 0, display: 'grid', gap: 10 }}>
          <div className="grid2">
            <label>Тип<select name="type" defaultValue={value.type}>{EXERCISE_TYPES.map((t) => <option key={t} value={t} disabled={!AUTHORING_EXERCISE_TYPES.includes(t)}>{t}{AUTHORING_EXERCISE_TYPES.includes(t) ? '' : ' (недоступно)'}</option>)}</select></label>
            <label>Навык<select name="skill" defaultValue={value.skill}>{SKILLS.map((s) => <option key={s}>{s}</option>)}</select></label>
          </div>
          <label>Вопрос / инструкция<input name="question" defaultValue={value.question} required maxLength={300} /></label>
          <label>Варианты (для choice/listening), по одному в строке: id|текст<textarea name="options" rows={3} defaultValue={value.options} /></label>
          <label>Слова (для word_order), через пробел<input name="tokens" defaultValue={value.tokens} /></label>
          <div className="grid2">
            <label>Текст для озвучки (listening)<input name="audio_text" defaultValue={value.audioText} /></label>
            <label>Язык озвучки / распознавания (например en-US)<input name="audio_lang" defaultValue={value.audioLang} /></label>
          </div>
          <label>Фраза, которую ученик говорит вслух (speaking). Добавьте её и в правильные ответы.<input name="target_text" defaultValue={value.targetText} maxLength={300} /></label>
          <label>Подсказка в поле ввода (text_input)<input name="placeholder" defaultValue={value.placeholder} /></label>
          <label>Подсказка (hint)<input name="hint" defaultValue={value.hint} /></label>
          <label>Правильные ответы, по одному в строке (для choice — id варианта). Не видны ученикам до ответа.<textarea name="answers" rows={2} defaultValue={value.answers} required /></label>
          <label>Объяснение ошибки<input name="explanation" defaultValue={value.explanation} /></label>
          {editable ? <div className="row"><button type="submit">Сохранить задание</button></div> : null}
        </fieldset>
      </form>
      {editable && exerciseId ? (
        <form action={deleteExercise}><input type="hidden" name="lesson_id" value={lessonId} /><input type="hidden" name="exercise_id" value={exerciseId} />
          <button className="danger" type="submit">Удалить задание</button></form>
      ) : null}
    </details>
  );
}
