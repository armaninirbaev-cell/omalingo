'use server';

import { prepareTestCourse } from '@omalingo/content';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { hasRole, requireUser } from '@/lib/auth';
import { contentErrorMessage } from '@/lib/errors';

/**
 * One button instead of the terminal script: imports FIRST STEPS (drafts), uploads L09/L10 media, publishes L09 and L10
 * in the tester-only course and makes the signed-in admin a tester. Runs with the admin's own session (RLS + RPC checks).
 */
export async function prepareFirstSteps() {
  const ctx = await requireUser();
  if (!hasRole(ctx, 'admin')) redirect('/content/first-steps?err=' + encodeURIComponent('Нужна роль администратора или владельца.'));
  let summary = '';
  try {
    const r = await prepareTestCourse(ctx.supabase, { testerEmail: ctx.email });
    summary = `Готово: ${r.lessons} уроков и ${r.tests} тестов загружены черновиками, ${r.media} медиафайлов, опубликованы для тестировщиков: ${r.published.join(', ')}. Ваш аккаунт — тестировщик.`;
  } catch (e) {
    redirect('/content/first-steps?err=' + encodeURIComponent(contentErrorMessage((e as Error).message)));
  }
  revalidatePath('/content/first-steps');
  redirect('/content/first-steps?ok=' + encodeURIComponent(summary));
}
