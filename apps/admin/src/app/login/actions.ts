'use server';

import { redirect } from 'next/navigation';

import { supabaseServer } from '@/lib/supabase/server';

export async function signIn(_prev: { error: string | null }, form: FormData): Promise<{ error: string | null }> {
  const email = String(form.get('email') ?? '').trim();
  const password = String(form.get('password') ?? '');
  if (!email || !password) return { error: 'Введите почту и пароль' };
  const supabase = await supabaseServer();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) return { error: 'Неверная почта или пароль' };
  redirect('/');
}

export async function signOut(): Promise<void> {
  const supabase = await supabaseServer();
  await supabase.auth.signOut();
  redirect('/login');
}
