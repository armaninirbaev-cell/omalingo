import './globals.css';

import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { isConfigured } from '@/lib/env';
import { supabaseServer } from '@/lib/supabase/server';

import { signOut } from './login/actions';

export const metadata: Metadata = { title: 'OMALINGO Admin', robots: { index: false, follow: false } };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const user = isConfigured ? (await (await supabaseServer()).auth.getUser()).data.user : null;
  return (
    <html lang="ru">
      <body>
        <header className="top">
          <span className="brand">OMALINGO · Admin</span>
          {user ? (
            <>
              <nav aria-label="Основная навигация">
                <Link href="/">Обзор</Link>
                <Link href="/content">Контент</Link>
                <Link href="/reviews">Проверка тестов</Link>
                <Link href="/languages">Языки</Link>
                <Link href="/analytics">Аналитика</Link>
                <Link href="/audit">Журнал</Link>
              </nav>
              <span className="muted">{user.email}</span>
              <form action={signOut}><button className="secondary" type="submit">Выйти</button></form>
            </>
          ) : null}
        </header>
        <main>{isConfigured ? children : <div className="card error">Не заданы NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY. См. README.</div>}</main>
      </body>
    </html>
  );
}
