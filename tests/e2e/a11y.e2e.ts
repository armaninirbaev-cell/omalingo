/**
 * Automated accessibility scan (axe-core, WCAG 2.x A/AA) of the WEB build of the mobile app and the admin panel.
 * This complements — not replaces — manual VoiceOver/TalkBack checks on real devices (TEST_PLAN P6).
 */
import { createClient } from '@supabase/supabase-js';
import { execSync, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { chromium, type Page } from 'playwright-core';

const require = createRequire(import.meta.url);
const AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const WEB_DIR = process.env.WEB_DIR ?? '/tmp/mobile-web';
const PORT = Number(process.env.PORT ?? 8084);
const ADMIN_URL = process.env.ADMIN_URL ?? 'http://localhost:3000';
const CHROME = process.env.CHROME_PATH ?? '/usr/bin/google-chrome';
const st = JSON.parse(execSync('supabase status -o json', { cwd: '../..', stdio: ['ignore', 'pipe', 'ignore'] }).toString());
const admin = createClient(st.API_URL, st.SERVICE_ROLE_KEY, { auth: { persistSession: false } });

interface Violation { id: string; impact: string | null; help: string; nodes: Array<{ target: string[]; html?: string }> }

async function scan(page: Page, name: string): Promise<Violation[]> {
  await page.waitForTimeout(800);
  await page.addScriptTag({ content: AXE });
  const v = await page.evaluate(async () => {
    // @ts-expect-error injected global
    const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
    return r.violations.map((x: Violation) => ({ id: x.id, impact: x.impact, help: x.help, nodes: x.nodes.slice(0, 3).map((n) => ({ target: n.target, html: (n.html ?? '').slice(0, 200) })) }));
  }) as Violation[];
  console.log(`${v.length ? '✗' : '✓'} ${name}: ${v.length} violation type(s)`);
  for (const x of v) console.log(`    [${x.impact}] ${x.id} — ${x.help} — e.g. ${x.nodes.map((n) => n.target.join(' ') + (process.env.A11Y_DEBUG ? ` ${n.html}` : '')).join(' | ')}`);
  return v;
}

async function main() {
  const server = spawn('npx', ['serve', '-s', WEB_DIR, '-l', String(PORT), '--no-port-switching'], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 2500));
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
  const all: Violation[] = [];
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: 'ru-RU' });
    await page.goto(`http://localhost:${PORT}/`);
    all.push(...await scan(page, 'welcome'));
    await page.getByRole('button', { name: 'Войти' }).click();
    all.push(...await scan(page, 'sign-in'));

    const c = createClient(st.API_URL, st.ANON_KEY, { auth: { persistSession: false } });
    const { data } = await c.auth.signUp({ email: `a11y.${Date.now()}@test.omalingo.local`, password: 'Secret-pass-123' });
    await c.rpc('complete_onboarding', { p_language: 'en', p_display_name: 'A', p_avatar_name: 'B', p_timezone: 'UTC', p_ui_locale: 'ru' });
    await page.evaluate((v) => { for (const k of Object.keys(localStorage)) localStorage.removeItem(k); localStorage.setItem('sb-127-auth-token', JSON.stringify(v)); }, data.session);
    await page.goto(`http://localhost:${PORT}/`);
    await page.getByText('Привет, A!').waitFor();
    all.push(...await scan(page, 'home'));
    for (const tab of ['Путь', 'Миссии', 'Omarito AI', 'Профиль']) {
      await page.getByRole('tab', { name: new RegExp(tab) }).click();
      all.push(...await scan(page, `tab ${tab}`));
    }
    await page.getByRole('button', { name: 'Настройки' }).click();
    all.push(...await scan(page, 'settings'));
    await page.goto(`http://localhost:${PORT}/`);
    await page.getByRole('button', { name: 'Начать миссию' }).click();
    await page.getByRole('button', { name: 'Проверить' }).waitFor();
    all.push(...await scan(page, 'lesson'));

    const email = `a11y.staff.${Date.now()}@staff.omalingo.local`;
    const { data: u } = await admin.auth.admin.createUser({ email, password: 'Staff-pass-123', email_confirm: true });
    await admin.from('staff_roles').insert({ user_id: u.user!.id, role: 'admin' });
    const ap = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await ap.goto(`${ADMIN_URL}/login`);
    all.push(...await scan(ap, 'admin login'));
    await ap.getByLabel('Эл. почта').fill(email);
    await ap.getByLabel('Пароль').fill('Staff-pass-123');
    await ap.getByRole('button', { name: 'Войти' }).click();
    await ap.waitForURL(`${ADMIN_URL}/`);
    for (const path of ['/', '/content', '/content/import', '/languages', '/analytics', '/audit']) {
      await ap.goto(`${ADMIN_URL}${path}`);
      all.push(...await scan(ap, `admin ${path}`));
    }
    await ap.goto(`${ADMIN_URL}/content`);
    await ap.getByRole('link', { name: 'Открыть' }).first().click();
    all.push(...await scan(ap, 'admin lesson editor'));
    await ap.goto(ap.url() + '/preview');
    all.push(...await scan(ap, 'admin lesson preview'));
  } finally {
    await browser.close();
    server.kill();
  }
  const serious = all.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  if (serious.length) {
    console.error(`\nA11Y FAILED: ${serious.length} serious/critical violation(s)`);
    process.exitCode = 1;
  } else console.log(`\nA11Y PASSED (no serious/critical issues; ${all.length} minor/moderate listed above)`);
}

await main();
