import Link from 'next/link';

import { requireUser } from '@/lib/auth';

import { NoAccess } from './no-access';

export default async function Dashboard() {
  const ctx = await requireUser();
  if (ctx.roles.length === 0) return <NoAccess />;
  const { supabase } = ctx;
  const [{ count: inReview }, { count: drafts }, { count: published }] = await Promise.all([
    supabase.from('lesson_versions').select('*', { count: 'exact', head: true }).eq('status', 'review'),
    supabase.from('lesson_versions').select('*', { count: 'exact', head: true }).eq('status', 'draft'),
    supabase.from('lesson_versions').select('*', { count: 'exact', head: true }).eq('status', 'published'),
  ]);
  return (
    <>
      <h1>Обзор</h1>
      <div className="card">
        <div>Ваши роли: {ctx.roles.map((r) => <span key={r} className="badge" style={{ marginRight: 6 }}>{r}</span>)}</div>
      </div>
      <div className="row">
        <div className="card" style={{ flex: 1 }}><strong>{published ?? 0}</strong><span className="muted">опубликованных версий уроков</span></div>
        <div className="card" style={{ flex: 1 }}><strong>{inReview ?? 0}</strong><span className="muted">на проверке</span></div>
        <div className="card" style={{ flex: 1 }}><strong>{drafts ?? 0}</strong><span className="muted">черновиков</span></div>
      </div>
      <div className="card">
        <Link href="/content">Перейти к контенту →</Link>
        <p className="muted">Процесс: редактор создаёт черновик → отправляет на проверку → рецензент (reviewer) публикует. Опубликованная версия неизменяема; правки — через новую версию.</p>
      </div>
    </>
  );
}
