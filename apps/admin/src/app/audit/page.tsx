import { hasRole, requireUser } from '@/lib/auth';

import { NoAccess } from '../no-access';

export default async function AuditPage() {
  const ctx = await requireUser();
  if (!hasRole(ctx, 'admin')) return <NoAccess />;
  const { data } = await ctx.supabase.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(100);
  return (
    <>
      <h1>Журнал действий</h1>
      <div className="card">
        <table>
          <thead><tr><th>Время</th><th>Действие</th><th>Объект</th><th>Детали</th></tr></thead>
          <tbody>{(data ?? []).map((a) => (
            <tr key={a.id}><td>{new Date(a.created_at).toLocaleString('ru-RU')}</td><td>{a.action}</td><td>{a.entity_type} {a.entity_id?.slice(0, 8)}</td><td><pre>{JSON.stringify(a.details)}</pre></td></tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}
