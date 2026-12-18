'use client';

import Link from 'next/link';
import { type FormEvent, startTransition, useActionState } from 'react';

import { importLessons, type ImportState } from './actions';

export interface LevelOption { id: string; label: string }

const INITIAL: ImportState = { status: 'idle', messages: [] };

export function ImportForm({ levels }: { levels: LevelOption[] }) {
  const [state, action, pending] = useActionState(importLessons, INITIAL);
  const bad = state.status === 'invalid' || state.status === 'error';
  // Submit manually instead of <form action>: React resets a form after an action, which would
  // wipe the pasted JSON and the chosen level after every "Проверить".
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const submitter = (e.nativeEvent as SubmitEvent).submitter;
    const data = new FormData(e.currentTarget, submitter);
    startTransition(() => action(data));
  };
  return (
    <form onSubmit={onSubmit} className="card" aria-label="Импорт уроков">
      <label>Уровень, куда добавить уроки
        <select name="level_id" defaultValue="">
          <option value="" disabled>Выберите уровень</option>
          {levels.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
        </select>
      </label>
      <label>Как созданы уроки
        <select name="source" defaultValue="ai_generated">
          <option value="ai_generated">Созданы с помощью ИИ</option>
          <option value="manual">Написаны вручную</option>
        </select>
      </label>
      <label>Файл с уроками (.json)
        <input type="file" name="file" accept="application/json,.json" />
      </label>
      <label>…или вставьте JSON сюда
        <textarea name="json" rows={10} spellCheck={false} placeholder='{"format": "omalingo.lessons.v1", "lessons": [...]}' />
      </label>
      <div className="row">
        <button type="submit" name="mode" value="check" className="secondary" disabled={pending}>Проверить</button>
        <button type="submit" name="mode" value="import" disabled={pending}>{pending ? 'Сохраняю…' : 'Импортировать как черновики'}</button>
      </div>
      {state.messages.length ? (
        <div role={bad ? 'alert' : 'status'} className={bad ? 'error' : 'ok'}>
          {bad && state.status === 'invalid' ? <p>Найдены ошибки, ничего не сохранено:</p> : null}
          <ul>{state.messages.map((m, i) => <li key={i}>{m}</li>)}</ul>
          {state.lessonIds?.length ? (
            <ul>{state.lessonIds.map((id, i) => (
              <li key={id} className="row">Урок {i + 1}: <Link href={`/content/lessons/${id}/preview`}>Предпросмотр</Link> <Link href={`/content/lessons/${id}`}>Открыть</Link></li>
            ))}</ul>
          ) : null}
        </div>
      ) : null}
    </form>
  );
}
