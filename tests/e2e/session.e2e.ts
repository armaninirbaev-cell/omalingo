/**
 * Session lifecycle E2E on the WEB build of the mobile app (TEST_PLAN P6 checklist: "истечение сессии").
 * 1) user signs out from settings → welcome screen, no notice;
 * 1b) user deletes their own account from settings (confirmation, cancel, data removed);
 * 2) account deleted elsewhere while the app holds a valid token → signed out with a notice (no endless "Retry");
 * 3) refresh token revoked → signed out with a notice.
 * 4) server outage at app start → readable error + Retry, recovers without reinstall;
 * 5) server outage when opening a mission and when submitting an answer → error, retry works, no double grading;
 * 6) server outage on sign-in → readable error.
 * Requires the same setup as mobile-web.e2e.ts.
 */
import { createClient } from '@supabase/supabase-js';
import { execSync, spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium, type Page } from 'playwright-core';

const WEB_DIR = process.env.WEB_DIR ?? '/tmp/mobile-web';
const PORT = Number(process.env.PORT ?? 8083);
const SHOTS = process.env.SHOTS_DIR ?? '/tmp/e2e-shots';
const CHROME = process.env.CHROME_PATH ?? '/usr/bin/google-chrome';
const st = JSON.parse(execSync('supabase status -o json', { cwd: '../..', stdio: ['ignore', 'pipe', 'ignore'] }).toString());
const admin = createClient(st.API_URL, st.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const NOTICE = /Сессия завершилась|session ended/;
let n = 0;

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
  console.log(`  ✓ ${msg}`);
}

async function learner() {
  const c = createClient(st.API_URL, st.ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await c.auth.signUp({ email: `sess.${Date.now()}.${n++}@test.omalingo.local`, password: 'Secret-pass-123' });
  if (error) throw error;
  await c.rpc('complete_onboarding', { p_language: 'en', p_display_name: 'Sess', p_avatar_name: 'B', p_timezone: 'UTC', p_ui_locale: 'ru' });
  return { id: data.user!.id, session: data.session! };
}

async function openSignedIn(page: Page, session: unknown) {
  await page.goto(`http://localhost:${PORT}/`);
  await page.evaluate((v) => {
    for (const k of Object.keys(localStorage)) localStorage.removeItem(k);
    localStorage.setItem('sb-127-auth-token', JSON.stringify(v));
  }, session);
  await page.reload();
  await page.getByText('Привет, Sess!').waitFor();
}

async function main() {
  mkdirSync(SHOTS, { recursive: true });
  const server = spawn('npx', ['serve', '-s', WEB_DIR, '-l', String(PORT), '--no-port-switching'], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 2500));
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
  let page: Page | null = null;
  try {
    console.log('1. User signs out');
    let ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    page = await ctx.newPage();
    const a = await learner();
    await openSignedIn(page, a.session);
    await page.getByRole('tab', { name: /Профиль/ }).click();
    await page.getByRole('button', { name: 'Настройки' }).click();
    await page.getByRole('button', { name: 'Выйти' }).click();
    await page.getByRole('button', { name: /Войти|Sign in/ }).waitFor();
    assert(!(await page.getByText(NOTICE).count()), 'no "session expired" notice after a sign-out the user asked for');
    await ctx.close();

    console.log('1b. User deletes their own account');
    ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    page = await ctx.newPage();
    const del = await learner();
    await openSignedIn(page, del.session);
    await page.getByRole('tab', { name: /Профиль/ }).click();
    await page.getByRole('button', { name: 'Настройки' }).click();
    await page.getByRole('button', { name: 'Удалить аккаунт' }).click();
    await page.getByText('Удалить аккаунт навсегда?').waitFor();
    const confirmBtn = page.getByRole('button', { name: 'Удалить навсегда' });
    assert(await confirmBtn.isDisabled(), 'delete stays disabled until DELETE is typed');
    await page.getByRole('button', { name: 'Отмена' }).click();
    assert(!(await page.getByText('Удалить аккаунт навсегда?').count()), 'cancel closes the confirmation');
    await page.getByRole('button', { name: 'Удалить аккаунт' }).click();
    await page.getByLabel('DELETE').fill('DELETE');
    await page.screenshot({ path: `${SHOTS}/31-delete-confirm.png` });
    await page.getByRole('button', { name: 'Удалить навсегда' }).click();
    await page.getByRole('button', { name: /Войти|Sign in/ }).waitFor({ timeout: 15000 });
    assert(!(await page.getByText(NOTICE).count()), 'after self-deletion: welcome screen, no "session expired" notice');
    const left = await admin.from('wallets').select('*', { count: 'exact', head: true }).eq('user_id', del.id);
    assert(left.count === 0, 'server data of the deleted account is gone');
    const gone = await admin.auth.admin.getUserById(del.id);
    assert(gone.error || !gone.data.user, 'auth user removed');
    await ctx.close();

    console.log('2. Account deleted elsewhere');
    ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    page = await ctx.newPage();
    const b = await learner();
    await openSignedIn(page, b.session);
    await admin.auth.admin.deleteUser(b.id);
    await page.reload();
    await page.getByText(NOTICE).waitFor({ timeout: 15000 });
    assert(true, 'deleted account: signed out with a clear notice instead of an endless "Retry"');
    await page.screenshot({ path: `${SHOTS}/30-session-expired.png` });
    await page.getByRole('button', { name: /Войти|Sign in/ }).click();
    await page.getByText(NOTICE).waitFor();
    assert(true, 'notice is repeated on the sign-in screen');
    await ctx.close();

    console.log('3. Refresh token revoked');
    ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    page = await ctx.newPage();
    const c = await learner();
    await openSignedIn(page, c.session);
    await page.evaluate((v) => {
      localStorage.setItem('sb-127-auth-token', JSON.stringify({ ...v, expires_at: Math.floor(Date.now() / 1000) - 60, refresh_token: 'revoked-refresh-token' }));
    }, c.session);
    await page.reload();
    await page.getByText(NOTICE).waitFor({ timeout: 15000 });
    assert(true, 'revoked refresh token: signed out with a notice');
    await ctx.close();

    const outage = (p: Page) => p.route('**/rest/v1/**', (r) => r.fulfill({ status: 503, body: '{"message":"Service Unavailable"}', contentType: 'application/json' }));
    const restore = (p: Page) => p.unroute('**/rest/v1/**');

    console.log('4. Server outage at app start');
    ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    page = await ctx.newPage();
    const d = await learner();
    await openSignedIn(page, d.session);
    await outage(page);
    await page.reload();
    // Interface language comes from the profile, which cannot load during the outage → device locale is used.
    await page.getByRole('button', { name: /^(Повторить|Retry)$/ }).waitFor({ timeout: 15000 });
    assert(await page.getByText(/Что-то пошло не так|Something went wrong/).isVisible(), 'outage at start: readable error with a Retry button');
    assert(!(await page.getByText(NOTICE).count()), 'a server outage never signs the user out');
    await page.screenshot({ path: `${SHOTS}/31-outage-start.png` });
    await restore(page);
    await page.getByRole('button', { name: /^(Повторить|Retry)$/ }).click();
    await page.getByText('Привет, Sess!').waitFor();
    assert(true, 'Retry recovers once the server is back');

    console.log('5. Server outage inside a mission');
    await outage(page);
    await page.getByRole('button', { name: 'Начать миссию' }).click();
    await page.getByRole('button', { name: 'Повторить' }).waitFor({ timeout: 15000 });
    assert(true, 'mission start failure shows Retry');
    await restore(page);
    await page.getByRole('button', { name: 'Повторить' }).click();
    await page.getByRole('button', { name: 'Проверить' }).waitFor();
    assert(true, 'mission opens after Retry');
    const firstRadio = page.getByRole('radio').first();
    if (await firstRadio.count()) await firstRadio.click(); else await page.getByLabel('Введите ответ').fill('hello');
    await outage(page);
    await page.getByRole('button', { name: 'Проверить' }).click();
    await page.getByRole('alert').filter({ hasText: /Что-то пошло не так|соединения/ }).first().waitFor({ timeout: 15000 });
    assert(await page.getByRole('button', { name: 'Проверить' }).isEnabled(), 'answer submit failure: error shown and answer can be sent again');
    await restore(page);
    await page.getByRole('button', { name: 'Проверить' }).click();
    await page.getByText(/✓ Верно!|✕ Неверно/).waitFor();
    const { count } = await admin.from('exercise_attempts').select('*', { count: 'exact', head: true })
      .in('attempt_id', (await admin.from('lesson_attempts').select('id').eq('user_id', d.id)).data!.map((x) => x.id));
    assert(count === 1, 'the answer was graded exactly once');
    await ctx.close();

    console.log('6. Server outage on sign-in');
    ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    page = await ctx.newPage();
    await page.goto(`http://localhost:${PORT}/`);
    await page.route('**/auth/v1/**', (r) => r.fulfill({ status: 503, body: '{"message":"Service Unavailable"}', contentType: 'application/json' }));
    await page.getByRole('button', { name: /^(Войти|Sign in)$/ }).click();
    await page.getByLabel(/Эл. почта|Email/).fill('someone@test.omalingo.local');
    await page.getByLabel(/Пароль|Password/).fill('Secret-pass-123');
    await page.getByRole('button', { name: /^(Войти|Sign in)$/ }).last().click();
    await page.getByRole('alert').first().waitFor({ timeout: 15000 });
    const msg = await page.getByRole('alert').first().innerText();
    assert(msg.length > 0 && !/Service Unavailable|AuthRetryable|503/.test(msg), `sign-in outage shows a readable error ("${msg}")`);
    await ctx.close();

    console.log('\nSESSION & RESILIENCE E2E PASSED');
  } catch (e) {
    if (page) await page.screenshot({ path: `${SHOTS}/zz-session-failure.png`, fullPage: true }).catch(() => undefined);
    console.error(e);
    process.exitCode = 1;
  } finally {
    await browser.close();
    server.kill();
  }
}

await main();
