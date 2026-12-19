import { CEFR_LEVELS, type ContentStatus, WORLD_CODES } from '@omalingo/domain';
import Link from 'next/link';

import { hasRole, requireUser } from '@/lib/auth';

import { NoAccess } from '../no-access';
import { createCourse, createLesson, createLevel, moveLevel, setCourseStatus, setLevelStatus, updateCourse, updateLevel } from './actions';

const STATUS_RU: Record<ContentStatus, string> = { draft: 'черновик', review: 'на проверке', published: 'опубликован', archived: 'в архиве' };

/** Which status transitions the current staff member may trigger (mirrors set_*_status rules on the server). */
function transitions(status: ContentStatus, canReview: boolean, isAdmin: boolean): Array<{ to: ContentStatus; label: string; danger?: boolean }> {
  const out: Array<{ to: ContentStatus; label: string; danger?: boolean }> = [];
  if ((status === 'draft' || status === 'review') && canReview) out.push({ to: 'published', label: 'Опубликовать' });
  if (status === 'published' && isAdmin) out.push({ to: 'archived', label: 'В архив', danger: true });
  if (status === 'archived' && isAdmin) out.push({ to: 'draft', label: 'Вернуть в черновик' });
  return out;
}

export default async function ContentPage({ searchParams }: { searchParams: Promise<{ err?: string; ok?: string }> }) {
  const ctx = await requireUser();
  if (ctx.roles.length === 0) return <NoAccess />;
  const { err, ok } = await searchParams;
  const canEdit = hasRole(ctx, 'admin', 'content_editor');
  const canReview = hasRole(ctx, 'admin', 'reviewer');
  const isAdmin = hasRole(ctx, 'admin');
  const [{ data: courses }, { data: languages }] = await Promise.all([
    ctx.supabase.from('courses')
      .select('id, title, cefr, status, is_seed, target_language_code, levels(id, title, description, world_code, sort_order, status, lessons(id, sort_order, published_version_id, lesson_versions!lesson_versions_lesson_id_fkey(id, version, title, status, source)))')
      .order('created_at'),
    ctx.supabase.from('languages').select('code, name_en, status').order('sort_order'),
  ]);

  return (
    <>
      <h1>Контент</h1>
      <p className="muted">Курс → уровни (каждый привязан к миру) → уроки (миссии) → задания. Ученики видят только опубликованное.
        Редактор создаёт черновики, рецензент публикует, администратор архивирует и меняет опубликованное.</p>
      {canEdit ? <p><Link href="/content/import">Импорт уроков из файла (в том числе созданных с ИИ)</Link></p> : null}
      {isAdmin ? <p><Link href="/content/first-steps">FIRST STEPS: подготовить тестовый курс одной кнопкой</Link></p> : null}
      {ok ? <p className="ok" role="status">{ok}</p> : null}
      {err ? <p className="error" role="alert">{err}</p> : null}

      {(courses ?? []).map((c) => {
        const courseEditable = canEdit && (c.status === 'draft' || isAdmin);
        const levels = [...(c.levels ?? [])].sort((a, b) => a.sort_order - b.sort_order);
        return (
          <section key={c.id} className="card" aria-label={`Курс ${c.title}`}>
            <h2>{c.title} <span className="badge">{c.target_language_code} · {c.cefr}</span> <span className={`badge ${c.status}`}>{STATUS_RU[c.status as ContentStatus]}</span>
              {c.is_seed ? <span className="badge" title="Тестовый контент, не прошёл методическую проверку">SEED</span> : null}</h2>
            <div className="row">
              {transitions(c.status as ContentStatus, canReview, isAdmin).map((t) => (
                <form key={t.to} action={setCourseStatus}>
                  <input type="hidden" name="course_id" value={c.id} /><input type="hidden" name="status" value={t.to} />
                  <button className={t.danger ? 'danger' : undefined} type="submit">{t.label} курс</button>
                </form>
              ))}
            </div>
            {courseEditable ? (
              <details>
                <summary>Изменить курс</summary>
                <form action={updateCourse} className="row" style={{ marginTop: 8 }}>
                  <input type="hidden" name="course_id" value={c.id} />
                  <input name="title" defaultValue={c.title} aria-label="Название курса" required minLength={2} maxLength={120} style={{ flex: 2 }} />
                  <select name="cefr" defaultValue={c.cefr} aria-label="CEFR курса" style={{ flex: 0, minWidth: 80 }}>{CEFR_LEVELS.map((x) => <option key={x}>{x}</option>)}</select>
                  <button type="submit">Сохранить курс</button>
                </form>
              </details>
            ) : null}

            {levels.map((lv, i) => {
              const levelEditable = canEdit && (lv.status === 'draft' || isAdmin);
              return (
                <div key={lv.id} className="card" style={{ background: 'var(--raised)' }} aria-label={`Уровень ${lv.title}`}>
                  <div className="row" style={{ justifyContent: 'space-between' }}>
                    <h3 style={{ margin: 0 }}>{lv.sort_order}. {lv.world_code} · {lv.title} <span className={`badge ${lv.status}`}>{STATUS_RU[lv.status as ContentStatus]}</span></h3>
                    <div className="row">
                      {canEdit ? (
                        <>
                          <form action={moveLevel}><input type="hidden" name="level_id" value={lv.id} /><input type="hidden" name="direction" value="-1" />
                            <button className="secondary" type="submit" disabled={i === 0} aria-label={`Поднять уровень ${lv.title}`}>↑</button></form>
                          <form action={moveLevel}><input type="hidden" name="level_id" value={lv.id} /><input type="hidden" name="direction" value="1" />
                            <button className="secondary" type="submit" disabled={i === levels.length - 1} aria-label={`Опустить уровень ${lv.title}`}>↓</button></form>
                        </>
                      ) : null}
                      {transitions(lv.status as ContentStatus, canReview, isAdmin).map((t) => (
                        <form key={t.to} action={setLevelStatus}>
                          <input type="hidden" name="level_id" value={lv.id} /><input type="hidden" name="status" value={t.to} />
                          <button className={t.danger ? 'danger' : undefined} type="submit">{t.label} уровень</button>
                        </form>
                      ))}
                    </div>
                  </div>
                  {lv.description ? <p className="muted" style={{ margin: 0 }}>{lv.description}</p> : null}
                  {levelEditable ? (
                    <details>
                      <summary>Изменить уровень</summary>
                      <form action={updateLevel} className="row" style={{ marginTop: 8 }}>
                        <input type="hidden" name="level_id" value={lv.id} />
                        <select name="world" defaultValue={lv.world_code} aria-label="Мир" style={{ flex: 0, minWidth: 120 }}>{WORLD_CODES.map((w) => <option key={w}>{w}</option>)}</select>
                        <input name="title" defaultValue={lv.title} aria-label="Название уровня" required minLength={2} maxLength={120} style={{ flex: 1 }} />
                        <input name="description" defaultValue={lv.description ?? ''} aria-label="Описание уровня" maxLength={500} style={{ flex: 2 }} />
                        <button type="submit">Сохранить уровень</button>
                      </form>
                    </details>
                  ) : null}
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
                            <td>{(wip ?? pub)?.title}{(wip ?? pub)?.source === 'ai_generated' ? <> <span className="badge" title="Урок создан с помощью ИИ">ИИ</span></> : null}</td>
                            <td>{pub ? <span className="badge published">v{pub.version}</span> : <span className="muted">—</span>}</td>
                            <td>{wip ? <span className={`badge ${wip.status}`}>v{wip.version} · {wip.status}</span> : <span className="muted">—</span>}</td>
                            <td className="row">
                              <Link href={`/content/lessons/${l.id}`}>Открыть</Link>
                              <Link href={`/content/lessons/${l.id}/preview`}>Предпросмотр</Link>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {canEdit ? (
                    <form action={createLesson} className="row">
                      <input type="hidden" name="level_id" value={lv.id} />
                      <input name="title" placeholder="Название нового урока" aria-label={`Название нового урока в уровне ${lv.title}`} style={{ flex: 1 }} required minLength={2} maxLength={120} />
                      <input name="objective" placeholder="Учебная цель" aria-label={`Учебная цель нового урока в уровне ${lv.title}`} style={{ flex: 2 }} required maxLength={400} />
                      <button type="submit">Добавить урок</button>
                    </form>
                  ) : null}
                </div>
              );
            })}

            {canEdit ? (
              <form action={createLevel} className="row">
                <input type="hidden" name="course_id" value={c.id} />
                <select name="world" defaultValue="NOVA" aria-label={`Мир нового уровня курса ${c.title}`} style={{ flex: 0, minWidth: 120 }}>{WORLD_CODES.map((w) => <option key={w}>{w}</option>)}</select>
                <input name="title" placeholder="Название нового уровня" aria-label={`Название нового уровня курса ${c.title}`} required minLength={2} maxLength={120} style={{ flex: 1 }} />
                <input name="description" placeholder="Описание (необязательно)" aria-label={`Описание нового уровня курса ${c.title}`} maxLength={500} style={{ flex: 2 }} />
                <button type="submit">Добавить уровень</button>
              </form>
            ) : null}
          </section>
        );
      })}

      {canEdit ? (
        <form action={createCourse} className="card">
          <h2>Новый курс</h2>
          <p className="muted">Курс создаётся черновиком и не виден ученикам, пока рецензент его не опубликует. Язык станет доступен ученикам только после того, как администратор переключит его статус на странице «Языки».</p>
          <div className="row">
            <select name="language" aria-label="Изучаемый язык" defaultValue="en" style={{ flex: 1 }}>
              {(languages ?? []).map((l) => <option key={l.code} value={l.code}>{l.name_en} ({l.code})</option>)}
            </select>
            <select name="cefr" aria-label="CEFR нового курса" defaultValue="A1" style={{ flex: 0, minWidth: 80 }}>{CEFR_LEVELS.map((x) => <option key={x}>{x}</option>)}</select>
            <input name="title" placeholder="Название курса" aria-label="Название нового курса" required minLength={2} maxLength={120} style={{ flex: 2 }} />
            <button type="submit">Создать курс</button>
          </div>
        </form>
      ) : null}
    </>
  );
}
