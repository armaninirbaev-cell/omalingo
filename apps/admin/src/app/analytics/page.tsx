import { hasRole, requireUser } from '@/lib/auth';

import { NoAccess } from '../no-access';

interface Summary { days: number; learners: number; lessons_completed: number; events: Array<{ event: string; count: number; unique_users: number }> }

export default async function AnalyticsPage() {
  const ctx = await requireUser();
  if (!hasRole(ctx, 'admin', 'analyst')) return <NoAccess />;
  const { data, error } = await ctx.supabase.rpc('analytics_summary', { p_days: 7 });
  if (error) return <p className="error">{error.message}</p>;
  const s = data as Summary;
  return (
    <>
      <h1>Аналитика (7 дней)</h1>
      <p className="muted">Только агрегированные и обезличенные данные. Тексты AI-разговоров и аудио не собираются.</p>
      <div className="row">
        <div className="card" style={{ flex: 1 }}><strong>{s.learners}</strong><span className="muted">учеников прошли онбординг</span></div>
        <div className="card" style={{ flex: 1 }}><strong>{s.lessons_completed}</strong><span className="muted">успешных прохождений уроков</span></div>
      </div>
      <div className="card">
        <table>
          <thead><tr><th>Событие</th><th>Количество</th><th>Уникальных пользователей</th></tr></thead>
          <tbody>{s.events.map((e) => <tr key={e.event}><td>{e.event}</td><td>{e.count}</td><td>{e.unique_users}</td></tr>)}</tbody>
        </table>
      </div>
    </>
  );
}
