import Link from 'next/link';

import { hasRole, requireUser } from '@/lib/auth';
import { AI_PROMPT, EXAMPLE_FILE } from '@/lib/lessonPrompt';

import { NoAccess } from '../../no-access';
import { ImportForm, type LevelOption } from './ImportForm';

export default async function ImportPage() {
  const ctx = await requireUser();
  if (!hasRole(ctx, 'admin', 'content_editor')) return <NoAccess />;
  const { data: courses } = await ctx.supabase.from('courses')
    .select('title, target_language_code, cefr, status, levels(id, title, world_code, sort_order, status)')
    .neq('status', 'archived').order('created_at');
  const levels: LevelOption[] = (courses ?? []).flatMap((c) =>
    [...(c.levels ?? [])].filter((l) => l.status !== 'archived').sort((a, b) => a.sort_order - b.sort_order)
      .map((l) => ({ id: l.id, label: `${c.title} (${c.target_language_code} · ${c.cefr}) → ${l.world_code} · ${l.title}` })));

  return (
    <>
      <p><Link href="/content">← Контент</Link></p>
      <h1>Импорт уроков</h1>
      <p className="muted">Загрузите файл с уроками, например подготовленный с помощью ИИ. Сначала нажмите «Проверить»: админка найдёт ошибки формата и неверно отмеченные ответы.
        Импорт сохраняет все уроки одним действием и только как черновики: ученики их не увидят, пока вы не пройдёте каждый урок в предпросмотре и не опубликуете его.</p>
      <ImportForm levels={levels} />
      <details className="card">
        <summary>Инструкция для ChatGPT или Claude</summary>
        <p className="muted">Скопируйте текст целиком, вставьте в чат с ИИ и допишите в конце тему, например: «NOVA, 5 уроков: семья и возраст». Ответ ИИ сохраните как файл .json или вставьте в поле выше.
          ИИ может ошибаться: проверка формата не находит неверные переводы, поэтому предпросмотр перед публикацией обязателен.</p>
        <textarea readOnly rows={16} value={AI_PROMPT} aria-label="Инструкция для ИИ" spellCheck={false} />
      </details>
      <details className="card">
        <summary>Пример файла</summary>
        <pre style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{EXAMPLE_FILE}</pre>
      </details>
    </>
  );
}
