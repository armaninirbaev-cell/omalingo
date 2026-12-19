'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { requireUser } from '@/lib/auth';
import { contentErrorMessage } from '@/lib/errors';

/** Independent review of a learner's free answer in a FIRST STEPS test (D42). The server refuses one's own answers. */
export async function reviewAnswer(form: FormData) {
  const { supabase } = await requireUser();
  const accept = form.get('decision') === 'accept';
  const { error } = await supabase.rpc('review_assessment_answer', {
    p_attempt_id: String(form.get('attempt_id') ?? ''), p_question_id: String(form.get('question_id') ?? ''), p_accept: accept,
  });
  if (error) redirect(`/reviews?err=${encodeURIComponent(contentErrorMessage(error.message))}`);
  revalidatePath('/reviews');
  redirect(`/reviews?ok=${encodeURIComponent(accept ? 'Ответ принят' : 'Ответ не принят')}`);
}
