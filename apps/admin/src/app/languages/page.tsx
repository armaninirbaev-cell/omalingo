import { revalidatePath } from 'next/cache';

import { hasRole, requireUser } from '@/lib/auth';

import { NoAccess } from '../no-access';

async function setStatus(form: FormData) {
  'use server';
  const { supabase } = await requireUser();
  const { error } = await supabase.rpc('set_language_status', { p_code: String(form.get('code')), p_status: String(form.get('status')) });
  revalidatePath('/languages');
  if (error) {
    const { redirect } = await import('next/navigation');
    redirect(`/languages?err=${encodeURIComponent(error.message)}`);
  }
}

export default async function LanguagesPage({ searchParams }: { searchParams: Promise<{ err?: string }> }) {
  const ctx = await requireUser();
  if (ctx.roles.length === 0) return <NoAccess />;
  const { err } = await searchParams;
  const isAdmin = hasRole(ctx, 'admin');
  const { data: langs } = await ctx.supabase.from('languages').select('*').order('sort_order');
  return (
    <>
      <h1>Языки</h1>
      <p className="muted">Язык можно сделать доступным ученикам только при наличии опубликованного курса — чтобы не выдавать незаконченные курсы за готовые.</p>
      {err ? <p className="error" role="alert">{err}</p> : null}
      <div className="card">
        <table>
          <thead><tr><th>Код</th><th>Название</th><th>Статус</th>{isAdmin ? <th>Изменить</th> : null}</tr></thead>
          <tbody>{(langs ?? []).map((l) => (
            <tr key={l.code}>
              <td>{l.code}</td><td>{l.name_native} <span className="muted">({l.name_en})</span></td><td><span className="badge">{l.status}</span></td>
              {isAdmin ? (
                <td>
                  <form action={setStatus} className="row">
                    <input type="hidden" name="code" value={l.code} />
                    <select name="status" defaultValue={l.status} aria-label={`Статус ${l.code}`}>
                      <option value="available">available</option><option value="coming_soon">coming_soon</option><option value="hidden">hidden</option>
                    </select>
                    <button className="secondary" type="submit">OK</button>
                  </form>
                </td>
              ) : null}
            </tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}
