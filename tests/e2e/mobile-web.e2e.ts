/**
 * E2E acceptance flow (spec §14) on the WEB build of the mobile app against the LOCAL Supabase stack:
 * sign up → onboarding (English, start from zero) → first NOVA mission with real server grading →
 * result + one XP/Lingo award → home/map/profile updated → reload (restart) keeps progress.
 *
 * Requirements: `supabase start`, `supabase db reset`, a web export of apps/mobile at $WEB_DIR
 * built with EXPO_PUBLIC_SUPABASE_* pointing at the local stack, and Chrome at $CHROME_PATH.
 * Native iOS/Android behaviour still needs device testing (see docs/TEST_PLAN.md).
 */
import { createClient } from '@supabase/supabase-js';
import { execSync, spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium, type Page } from 'playwright-core';

const WEB_DIR = process.env.WEB_DIR ?? '/tmp/mobile-web';
const PORT = Number(process.env.PORT ?? 8081);
const SHOTS = process.env.SHOTS_DIR ?? '/tmp/e2e-shots';
const CHROME = process.env.CHROME_PATH ?? '/usr/bin/google-chrome';

const st = JSON.parse(execSync('supabase status -o json', { cwd: '../..', stdio: ['ignore', 'pipe', 'ignore'] }).toString());
const admin = createClient(st.API_URL, st.SERVICE_ROLE_KEY, { auth: { persistSession: false } });

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
  console.log(`  ✓ ${msg}`);
}

async function shot(page: Page, name: string) {
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

async function lessonKeys(lessonOrder = 1) {
  const { data: lesson } = await admin
    .from('lessons').select('id, published_version_id, levels!inner(sort_order)')
    .eq('levels.sort_order', 1).eq('sort_order', lessonOrder).single();
  const { data: exercises } = await admin
    .from('exercises').select('id, type, prompt, sort_order, exercise_keys(accepted_answers)')
    .eq('lesson_version_id', lesson!.published_version_id).order('sort_order');
  return exercises!.map((e) => ({
    type: e.type as string,
    prompt: e.prompt as { options?: Array<{ id: string; text: string }> },
    answer: String(((e.exercise_keys as unknown as { accepted_answers: string[] }).accepted_answers)[0]),
  }));
}

async function answerExercise(page: Page, ex: Awaited<ReturnType<typeof lessonKeys>>[number], correct: boolean) {
  if (ex.type === 'multiple_choice' || ex.type === 'listening_choice') {
    const opt = ex.prompt.options!.find((o) => (correct ? o.id === ex.answer : o.id !== ex.answer))!;
    await page.getByRole('radio', { name: opt.text, exact: true }).click();
  } else if (ex.type === 'word_order') {
    const words = ex.answer.split(' ');
    for (const w of correct ? words : words.reverse()) await page.getByRole('button', { name: w, exact: true }).click();
  } else {
    await page.getByLabel('Введите ответ').fill(correct ? ex.answer : 'wrong answer');
  }
  await page.getByRole('button', { name: 'Проверить' }).click();
  await page.getByText(correct ? '✓ Верно!' : '✕ Неверно').waitFor();
}

async function main() {
  mkdirSync(SHOTS, { recursive: true });
  const server = spawn('npx', ['serve', '-s', WEB_DIR, '-l', String(PORT), '--no-port-switching'], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 2500));
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: Number(process.env.DSF ?? 1), locale: 'ru-RU', timezoneId: 'Asia/Almaty' });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  try {
    const email = `e2e.${Date.now()}@test.omalingo.local`;
    console.log('1. Welcome & sign up');
    await page.goto(`http://localhost:${PORT}/`);
    await page.getByText('Learn. Speak. Evolve.').waitFor();
    await shot(page, '01-welcome');
    await page.getByRole('button', { name: 'Создать аккаунт' }).click();
    await page.getByLabel('Эл. почта').fill(email);
    await page.getByLabel('Пароль').fill('Secret-pass-123');
    await page.getByRole('button', { name: 'Создать аккаунт' }).click();

    console.log('2. Onboarding');
    await page.getByText('Какой язык будем изучать?').waitFor();
    assert(await page.getByRole('radio', { name: 'Español, Скоро' }).isDisabled(), 'unfinished languages are visible but disabled');
    await page.getByRole('radio', { name: 'English' }).click();
    await shot(page, '02-onboarding-language');
    await page.getByRole('button', { name: 'Продолжить' }).click();
    await page.getByRole('radio', { name: 'Путешествия' }).click();
    await page.getByRole('button', { name: 'Продолжить' }).click();
    await page.getByText('Начать с нуля').waitFor();
    await page.getByRole('button', { name: 'Продолжить' }).click();
    await page.getByLabel('Имя барса').fill('Снежок');
    await page.getByLabel('Как вас зовут?').fill('Арман');
    await shot(page, '03-onboarding-hero');
    await page.getByRole('button', { name: 'Начать первую миссию' }).click();

    console.log('3. Home');
    await page.getByText('Привет, Арман!').waitFor();
    assert(await page.getByText('✦ 0 XP', { exact: true }).first().isVisible(), 'home shows 0 XP before first mission');
    await shot(page, '04-home-before');
    await page.getByRole('button', { name: 'Начать миссию' }).click();

    console.log('4. First mission (server-graded)');
    const keys = await lessonKeys(1);
    for (const [i, ex] of keys.entries()) {
      await page.getByText(`Задание ${i + 1} из ${keys.length}`).first().waitFor();
      if (i === 0) await shot(page, '05-exercise');
      await answerExercise(page, ex, true);
      if (i === 0) await shot(page, '06-feedback');
      await page.getByRole('button', { name: 'Далее' }).click();
    }
    await page.getByRole('button', { name: 'Завершить' }).click();
    await page.getByText('Миссия пройдена!').waitFor();
    assert(await page.getByText('+10 XP', { exact: true }).isVisible(), 'result shows +10 XP');
    assert(await page.getByText('+5 Lingo', { exact: true }).isVisible(), 'result shows +5 Lingo');
    await shot(page, '07-result');
    await page.getByRole('button', { name: 'К карте' }).click();

    console.log('5. Home/Map/Profile updated');
    await page.getByText('✦ 10 XP', { exact: true }).first().waitFor();
    assert(await page.getByText('◆ 5 Lingo', { exact: true }).first().isVisible(), 'home shows 5 Lingo');
    assert(await page.getByText('🔥 1 день', { exact: true }).first().isVisible(), 'streak = 1 day');
    await shot(page, '08-home-after');
    await page.getByRole('tab', { name: /Путь/ }).click();
    await page.getByText('1 из 5 миссий').waitFor();
    assert(true, 'journey shows 1 of 5 missions completed');
    await shot(page, '09-journey');
    await page.getByRole('tab', { name: /Миссии/ }).click();
    await page.getByRole('button', { name: 'Забрать', exact: true }).first().click();
    await page.getByText('✓ Получено').first().waitFor();
    assert(true, 'daily mission reward claimed');
    await shot(page, '10-missions');
    await page.getByRole('tab', { name: /Профиль/ }).click();
    await page.getByText('Уровень CEFR не определён', { exact: false }).waitFor();
    assert(true, 'profile: CEFR not assessed (never derived from XP)');
    assert(await page.getByText('Миссии: 1 / 3').isVisible(), 'profile shows progress towards SCOUT');
    const enChip = page.getByRole('radio', { name: /English \(EN\), изучаете сейчас/ });
    await enChip.waitFor();
    assert((await enChip.getAttribute("aria-checked")) === "true", 'profile: English is the active language profile');
    const kk = page.getByRole('radio', { name: /\(KK\), скоро/ });
    assert(await kk.isDisabled(), 'profile: unfinished languages are shown as "coming soon" and cannot be started');
    await shot(page, '11-profile');

    console.log('6. Restart keeps progress');
    await page.reload();
    await page.getByText('✦ 15 XP', { exact: true }).first().waitFor();
    assert(true, 'after reload: still signed in, 15 XP (10 lesson + 5 mission) persisted');

    console.log('7. Mistakes review');
    await page.getByRole('tab', { name: /Главная/ }).click();
    await page.getByRole('button', { name: 'Начать миссию' }).click();
    const keys2 = await lessonKeys(2);
    for (const [i, ex] of keys2.entries()) {
      await page.getByText(`Задание ${i + 1} из ${keys2.length}`).first().waitFor();
      await answerExercise(page, ex, i !== 0); // first answer wrong on purpose
      await page.getByRole('button', { name: 'Далее' }).click();
    }
    await page.getByRole('button', { name: 'Завершить' }).click();
    await page.getByText('Миссия пройдена!').waitFor();
    assert(await page.getByText(/добавлены в «Работу над ошибками»/).isVisible(), 'result explains mistakes were saved for review');
    await page.getByRole('button', { name: 'К карте' }).click();
    await page.getByText('1 задание ждёт повторения').waitFor();
    assert(true, 'home shows 1 mistake to review');
    await shot(page, '13-home-review-card');
    await page.getByRole('button', { name: 'Повторить', exact: true }).click();
    await page.getByText('Работа над ошибками · Задание 1 из 1').waitFor();
    await answerExercise(page, keys2[0]!, true);
    await page.getByRole('button', { name: 'Далее' }).click();
    await page.getByRole('button', { name: 'Завершить' }).click();
    await page.getByText('Повторение завершено').waitFor();
    assert(await page.getByText('Все ошибки исправлены! 🎉').isVisible(), 'review fixed the mistake');
    assert(await page.getByText('+1 XP за исправленные ошибки').isVisible(), 'review rewards +1 XP');
    await shot(page, '14-review-result');
    await page.getByRole('button', { name: 'На главную' }).click();
    await page.getByText('Привет, Арман!').waitFor();
    assert((await page.getByText('1 задание ждёт повторения').count()) === 0, 'review card disappears when nothing to review');

    console.log('8. Offline indicator');
    await context.setOffline(true);
    await page.getByText(/Нет подключения к интернету/).waitFor();
    assert(true, 'offline banner shown');
    await shot(page, '15-offline');
    await context.setOffline(false);
    await page.getByText(/Нет подключения к интернету/).waitFor({ state: 'detached' });
    assert(true, 'offline banner hidden when back online');

    console.log('9. AI tutor is honest when unavailable');
    await page.getByRole('tab', { name: /Omarito/ }).click();
    await page.getByLabel(/Например/).fill('What does hello mean?');
    await page.getByRole('button', { name: 'Отправить' }).click();
    await page.getByText(/недоступен|Тестовый режим/).first().waitFor({ timeout: 20000 });
    await shot(page, '12-tutor');
    assert(true, 'tutor responds with an honest status');

    assert(errors.length === 0, `no uncaught page errors (${errors.join(' | ')})`);
    console.log('\nE2E PASSED. Screenshots:', SHOTS);
  } catch (e) {
    await shot(page, 'zz-failure').catch(() => undefined);
    console.error(e);
    process.exitCode = 1;
  } finally {
    await browser.close();
    server.kill();
  }
}

await main();
