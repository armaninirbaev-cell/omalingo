'use client';

import { useActionState } from 'react';

import { signIn } from './actions';

export default function LoginPage() {
  const [state, action, pending] = useActionState(signIn, { error: null });
  return (
    <form action={action} className="card" style={{ maxWidth: 420, margin: '40px auto' }}>
      <h1>Вход для сотрудников</h1>
      <p className="muted">Доступ только для учётных записей с ролью персонала. Роли выдаёт владелец (owner).</p>
      <label>Эл. почта<input name="email" type="email" autoComplete="email" required /></label>
      <label>Пароль<input name="password" type="password" autoComplete="current-password" required /></label>
      {state.error ? <p className="error" role="alert">{state.error}</p> : null}
      <button type="submit" disabled={pending}>{pending ? 'Вход…' : 'Войти'}</button>
    </form>
  );
}
