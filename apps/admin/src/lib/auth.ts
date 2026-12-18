import 'server-only';

import type { StaffRole } from '@omalingo/domain';
import { redirect } from 'next/navigation';

import { supabaseServer } from './supabase/server';

export interface StaffContext {
  supabase: Awaited<ReturnType<typeof supabaseServer>>;
  userId: string;
  email: string;
  roles: StaffRole[];
}

/** Requires a signed-in user. Returns roles (possibly empty — pages must then show "no access"). */
export async function requireUser(): Promise<StaffContext> {
  const supabase = await supabaseServer();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect('/login');
  const { data: rows } = await supabase.from('staff_roles').select('role').eq('user_id', data.user.id);
  return { supabase, userId: data.user.id, email: data.user.email ?? '', roles: (rows ?? []).map((r) => r.role as StaffRole) };
}

export function hasRole(ctx: { roles: StaffRole[] }, ...allowed: StaffRole[]): boolean {
  return ctx.roles.includes('owner') || ctx.roles.some((r) => allowed.includes(r));
}
