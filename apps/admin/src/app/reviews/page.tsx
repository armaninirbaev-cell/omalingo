import { hasRole, requireUser } from '@/lib/auth';

import { NoAccess } from '../no-access';
import { reviewAnswer } from './actions';

interface Pending {
  attempt_id: string; question_id: string; assessment: string; type: 'writing' | 'speaking';
  prompt: { ru?: string; kk?: string }; model: string; rubric?: { ru?: string } | null;
  evidence: 'text' | 'transcript' | 'text_fallback'; given: string[]; answered_at: string;
}

const EVIDENCE: Record<Pending['evidence'], string> = {
  text: 'написано', transcript: 'сказано вслух (распознано на телефоне)', text_fallback: 'набрано текстом вместо речи',
};

/** Free answers in FIRST STEPS tests that did not match the model answer. Learners are not identified. */
export default async function ReviewsPage({ searchParams }: { searchParams: Promise<{ err?: string; ok?: string }> }) {
  const ctx = await requireUser();
  if (!hasRole(ctx, 'admin', 'content_editor', 'reviewer')) return <NoAccess />;
  const { err, ok } = await searchParams;
  const { data, error } = await ctx.supabase.rpc('list_assessment_reviews', { p_limit: 50 });
  const items = (data ?? []) as Pending[];
  return (
    <>
      <h1>Проверка тестов</h1>
      <p className="muted">
        Свободные ответы в тестах FIRST STEPS, которые не совпали с образцом. Решайте по критерию: задание выполнено и смысл понятен.
        Ученик не указан; свои собственные ответы проверить нельзя. Произношение здесь не оценивается.
      </p>
      {ok ? <p className="ok" role="status">{ok}</p> : null}
      {err || error ? <p className="error" role="alert">{err ?? error?.message}</p> : null}
      {items.length === 0 ? <div className="card">Нет ответов на проверке.</div> : null}
      {items.map((r) => (
        <div className="card" key={`${r.attempt_id}-${r.question_id}`}>
          <p className="muted">{r.assessment} · {r.question_id} · {new Date(r.answered_at).toLocaleString('ru-RU')}</p>
          <p><strong>Задание:</strong> {r.prompt.ru}</p>
          <p><strong>Ответ ученика</strong> ({EVIDENCE[r.evidence]}): {r.given.map((g, i) => <q key={i}>{g}</q>).reduce<React.ReactNode[]>((a, x, i) => (i ? [...a, ' / ', x] : [x]), [])}</p>
          <p><strong>Образец:</strong> {r.model}</p>
          {r.rubric?.ru ? <p className="muted">Критерий: {r.rubric.ru}</p> : null}
          <form action={reviewAnswer} style={{ display: 'flex', gap: 8 }}>
            <input type="hidden" name="attempt_id" value={r.attempt_id} />
            <input type="hidden" name="question_id" value={r.question_id} />
            <button type="submit" name="decision" value="accept">Принять</button>
            <button type="submit" name="decision" value="reject" className="secondary">Не принять</button>
          </form>
        </div>
      ))}
    </>
  );
}
