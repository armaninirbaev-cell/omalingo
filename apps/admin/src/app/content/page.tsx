import Link from 'next/link';

import { hasRole, requireUser } from '@/lib/auth';

import { NoAccess } from '../no-access';
import { createLesson } from './actions';

export default async function ContentPage({ searchParams }: { searchParams: Promise<{ err?: string }> }) {
  const ctx = await requireUser();
  if (ctx.roles.length === 0) return <NoAccess />;
  const { err } = await searchParams;
  const canEdit = hasRole(ctx, 'admin', 'content_editor');
  const { data: courses } = await ctx.supabase.from('courses')
    .select('id, title, cefr, status, is_seed, target_language_code, levels(id, title, world_code, sort_order, status, lessons(id, sort_order, published_version_id, lesson_versions!lesson_versions_lesson_id_fkey(id, version, title, status)))')
    .order('created_at');

  return (
    <>
      <h1>Контент</h1>
      {err ? <p className="error" role="alert">{err}</p> : null}
      {(courses ?? []).map((c) => (
        <section key={c.id} className="card">
          <h2>{c.title} <span className="badge">{c.target_language_code} · {c.cefr}</span> <span className={`badge ${c.status}`}>{c.status}</span>
            {c.is_seed ? <span className="badge" title="Тестовый контент, не прошёл методическую проверку">SEED</span> : null}</h2>
          {[...(c.levels ?? [])].sort((a, b) => a.sort_order - b.sort_order).map((lv) => (
            <div key={lv.id} className="card" style={{ background: 'var(--raised)' }}>
              <h3>{lv.world_code} · {lv.title}</h3>
              <table>
                <thead><tr><th>#</th><th>Урок (миссия)</th><th>Опубликовано</th><th>В работе</th><th /></tr></thead>
                <tbody>
                  {[...(lv.lessons ?? [])].sort((a, b) => a.sort_order - b.sort_order).map((l) => {
                    const versions = l.lesson_versions ?? [];
                    const pub = versions.find((v) => v.id === l.published_version_id);
                    const wip = versions.find((v) => v.status === 'draft' || v.status === 'review');
                    return (
                      <tr key={l.id}>
                        <td>{l.sort_order}</td>
                        <td>{(wip ?? pub)?.title}</td>
                        <td>{pub ? <span className="badge published">v{pub.version}</span> : <span className="muted">—</span>}</td>
                        <td>{wip ? <span className={`badge ${wip.status}`}>v{wip.version} · {wip.status}</span> : <span className="muted">—</span>}</td>
                        <td><Link href={`/content/lessons/${l.id}`}>Открыть</Link></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {canEdit ? (
                <form action={createLesson} className="row">
                  <input type="hidden" name="level_id" value={lv.id} />
                  <input name="title" placeholder="Название нового урока" aria-label="Название нового урока" style={{ flex: 1 }} required />
                  <input name="objective" placeholder="Учебная цель" aria-label="Учебная цель" style={{ flex: 2 }} required />
                  <button type="submit">Добавить урок</button>
                </form>
              ) : null}
            </div>
          ))}
        </section>
      ))}
    </>
  );
}
