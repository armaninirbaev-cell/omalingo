import { DEFAULT_TEST_LESSONS } from '@omalingo/content';
import Link from 'next/link';

import { hasRole, requireUser } from '@/lib/auth';

import { NoAccess } from '../../no-access';
import { prepareFirstSteps } from './actions';
import { SubmitButton } from './SubmitButton';

export const maxDuration = 300;

/** FIRST STEPS tester course: status and a one-click setup (replaces scripts/first-steps-test.sh step 3). */
export default async function FirstStepsPage({ searchParams }: { searchParams: Promise<{ err?: string; ok?: string }> }) {
  const ctx = await requireUser();
  if (!hasRole(ctx, 'admin')) return <NoAccess />;
  const { err, ok } = await searchParams;
  const [lessons, tests, tester] = await Promise.all([
    ctx.supabase.from('lessons').select('external_id, published_version_id').like('external_id', 'EN-PREA1-%'),
    ctx.supabase.from('content_imports').select('lesson_external_id').like('lesson_external_id', 'TEST-%').eq('dry_run', false).eq('outcome', 'created'),
    ctx.supabase.rpc('is_tester'),
  ]);
  const imported = lessons.data ?? [];
  const published = imported.filter((l) => l.published_version_id).map((l) => l.external_id as string).sort();
  const testIds = new Set((tests.data ?? []).map((t) => t.lesson_external_id));
  return (
    <>
      <p><Link href="/content">← Контент</Link></p>
      <h1>FIRST STEPS: тестовый курс</h1>
      <p className="muted">
        Одна кнопка вместо команд в Терминале. Загружает 20 уроков и 5 тестов черновиками, аудио и видео уроков {DEFAULT_TEST_LESSONS.join(' и ')} в закрытое хранилище,
        публикует эти два урока только в курсе для тестировщиков и делает ваш аккаунт тестировщиком. Обычные ученики ничего не увидят. Повторное нажатие безопасно.
      </p>
      {ok ? <p className="ok" role="status">{ok}</p> : null}
      {err ? <p className="error" role="alert">{err}</p> : null}
      <div className="card">
        <table>
          <tbody>
            <tr><th scope="row">Уроков загружено</th><td>{imported.length} из 20</td></tr>
            <tr><th scope="row">Опубликовано для тестировщиков</th><td>{published.length ? published.join(', ') : 'нет'}</td></tr>
            <tr><th scope="row">Тестов загружено</th><td>{testIds.size} из 5</td></tr>
            <tr><th scope="row">Вы тестировщик</th><td>{tester.data ? 'да' : 'нет'}</td></tr>
          </tbody>
        </table>
        <form action={prepareFirstSteps} style={{ marginTop: 16 }}>
          <SubmitButton label="Подготовить тестовый курс" pendingLabel="Загружаю… это займёт 1–2 минуты" />
        </form>
      </div>
      <p className="muted">После «Готово»: в приложении Профиль → Настройки → «Включить тестовый курс», затем на карте — «My name» (L09), «🎬 Кино» у L10 и «📝 Тест модуля 2».</p>
    </>
  );
}
