import Link from 'next/link';
import { notFound } from 'next/navigation';

import { requireUser } from '@/lib/auth';

import { NoAccess } from '../../../../no-access';
import { LessonPreview, type PreviewExercise } from './LessonPreview';

/** Staff-only preview of a lesson version as a learner would see it (spec §17: preview). */
export default async function PreviewPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ v?: string }> }) {
  const ctx = await requireUser();
  if (ctx.roles.length === 0) return <NoAccess />;
  const { id } = await params;
  const { v } = await searchParams;

  const { data: lesson } = await ctx.supabase.from('lessons').select('id, published_version_id').eq('id', id).maybeSingle();
  if (!lesson) notFound();
  const { data: versions } = await ctx.supabase.from('lesson_versions')
    .select('id, version, status, title, objective, xp_reward, coin_reward').eq('lesson_id', id).order('version', { ascending: false });
  const list = versions ?? [];
  const current = list.find((x) => x.id === v)
    ?? list.find((x) => x.status === 'draft' || x.status === 'review')
    ?? list.find((x) => x.id === lesson.published_version_id) ?? list[0];
  if (!current) notFound();

  const { data: rows } = await ctx.supabase.from('exercises')
    .select('id, sort_order, type, skill, prompt, hint, exercise_keys(accepted_answers, explanation)')
    .eq('lesson_version_id', current.id).order('sort_order');
  const exercises: PreviewExercise[] = (rows ?? []).map((e) => {
    const key = e.exercise_keys as unknown as { accepted_answers: string[]; explanation: string | null } | null;
    return {
      id: e.id, type: e.type, skill: e.skill, prompt: e.prompt as Record<string, unknown>, hint: e.hint,
      accepted: key?.accepted_answers ?? [], explanation: key?.explanation ?? null,
    };
  });

  return (
    <>
      <p><Link href={`/content/lessons/${id}`}>← Редактор урока</Link></p>
      <h1>Предпросмотр: {current.title} <span className={`badge ${current.status}`}>v{current.version} · {current.status}</span></h1>
      <p className="muted">Так урок увидит ученик. Здесь ответы проверяются в браузере сотрудника, чтобы можно было пройти урок до публикации.
        У учеников проверка идёт только на сервере, ключи им не передаются. Предпросмотр ничего не начисляет и не сохраняет.</p>
      {list.length > 1 ? (
        <nav className="row" aria-label="Версии">
          {list.map((x) => (
            <Link key={x.id} href={`/content/lessons/${id}/preview?v=${x.id}`} aria-current={x.id === current.id ? 'page' : undefined}>
              v{x.version} ({x.status})
            </Link>
          ))}
        </nav>
      ) : null}
      <div className="card">
        <p style={{ margin: 0 }}><strong>Цель:</strong> {current.objective}</p>
        <p className="muted" style={{ margin: 0 }}>Награда за первое прохождение: ✦ {current.xp_reward} XP · {current.coin_reward} Lingo</p>
      </div>
      <LessonPreview key={current.id} exercises={exercises} />
    </>
  );
}
