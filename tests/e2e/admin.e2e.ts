/**
 * E2E for the admin panel (spec §14 acceptance: "Администратор публикует урок, клиент получает опубликованную версию").
 * Requires: local Supabase stack, `next start` of apps/admin on $ADMIN_URL (default http://localhost:3000).
 * Staff accounts are created here with the service role (local only) — in real environments roles are granted by the owner.
 */
import { createClient } from '@supabase/supabase-js';
import { execSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium, type Page } from 'playwright-core';

const ADMIN_URL = process.env.ADMIN_URL ?? 'http://localhost:3000';
const SHOTS = process.env.SHOTS_DIR ?? '/tmp/e2e-shots';
const CHROME = process.env.CHROME_PATH ?? '/usr/bin/google-chrome';
const st = JSON.parse(execSync('supabase status -o json', { cwd: '../..', stdio: ['ignore', 'pipe', 'ignore'] }).toString());
const admin = createClient(st.API_URL, st.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const run = Date.now().toString(36);

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
  console.log(`  ✓ ${msg}`);
}

async function staff(tag: string, role: string | null) {
  const email = `${tag}.${run}@staff.omalingo.local`;
  const { data, error } = await admin.auth.admin.createUser({ email, password: 'Staff-pass-123', email_confirm: true });
  if (error) throw error;
  if (role) await admin.from('staff_roles').insert({ user_id: data.user.id, role });
  return email;
}

async function login(page: Page, email: string) {
  await page.goto(`${ADMIN_URL}/login`);
  await page.getByLabel('Эл. почта').fill(email);
  await page.getByLabel('Пароль').fill('Staff-pass-123');
  await page.getByRole('button', { name: 'Войти' }).click();
  await page.waitForURL(`${ADMIN_URL}/`);
}

async function main() {
  mkdirSync(SHOTS, { recursive: true });
  const editorEmail = await staff('editor', 'content_editor');
  const reviewerEmail = await staff('reviewer', 'reviewer');
  const learnerEmail = await staff('learner', null);
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
  let page: Page | null = null;
  try {
    // Learner-only account gets no access.
    let ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: Number(process.env.DSF ?? 1) });
    page = await ctx.newPage();
    console.log('1. Non-staff account');
    await login(page, learnerEmail);
    await page.getByRole('heading', { name: 'Нет доступа' }).waitFor();
    assert(true, 'non-staff user sees "no access"');
    await ctx.close();

    console.log('2. Editor creates a draft, edits it and submits for review');
    ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: Number(process.env.DSF ?? 1) });
    page = await ctx.newPage();
    await login(page, editorEmail);
    await page.goto(`${ADMIN_URL}/content`);
    await page.getByText('NOVA · NOVA I · First words').waitFor();
    await page.screenshot({ path: `${SHOTS}/20-admin-content.png`, fullPage: true });
    await page.getByRole('link', { name: 'Открыть' }).first().click();
    await page.getByRole('button', { name: 'Создать новый черновик' }).click();
    await page.getByText('Создан новый черновик').waitFor();
    const newTitle = `Hello! (${run})`;
    await page.getByLabel('Название', { exact: true }).fill(newTitle);
    await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
    await page.getByText('Сохранено').waitFor();
    // Invalid exercise is rejected with a readable error.
    const fresh = page.locator('details[open]').last();
    await fresh.getByLabel('Вопрос / инструкция').fill('Choose');
    await fresh.getByLabel(/Правильные ответы/).fill('zzz');
    await fresh.getByRole('button', { name: 'Сохранить задание' }).click();
    await page.getByText(/must be an option id/).waitFor();
    assert(true, 'invalid exercise rejected with a readable error');
    await page.getByRole('button', { name: 'Отправить на проверку' }).click();
    await page.getByText('Ожидает рецензента (reviewer).').waitFor();
    assert(!(await page.getByRole('button', { name: 'Опубликовать' }).count()), 'editor cannot publish');
    await page.screenshot({ path: `${SHOTS}/21-admin-lesson-review.png`, fullPage: true });
    const lessonUrl = page.url().split('?')[0]!;
    await ctx.close();

    console.log('3. Reviewer publishes');
    ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: Number(process.env.DSF ?? 1) });
    page = await ctx.newPage();
    await login(page, reviewerEmail);
    await page.goto(lessonUrl);
    await page.getByRole('button', { name: 'Опубликовать' }).click();
    await page.getByText(/Опубликовано: ученики получат/).waitFor();
    assert(true, 'reviewer published the version');
    await page.screenshot({ path: `${SHOTS}/22-admin-published.png`, fullPage: true });
    await ctx.close();

    console.log('4. Learner receives the published version');
    const lessonId = lessonUrl.split('/').pop()!;
    const learner = createClient(st.API_URL, st.ANON_KEY, { auth: { persistSession: false } });
    await learner.auth.signInWithPassword({ email: learnerEmail, password: 'Staff-pass-123' });
    await learner.rpc('complete_onboarding', { p_language: 'en', p_display_name: 'L', p_avatar_name: 'B', p_timezone: 'UTC' });
    const { data, error } = await learner.rpc('start_lesson', { p_lesson_id: lessonId, p_client_key: `att_admin_e2e_${run}` });
    if (error) throw error;
    assert((data as { lesson: { title: string } }).lesson.title === newTitle, `learner gets "${newTitle}"`);

    console.log('5. Editor builds a new course: course → level → lesson → exercise → preview');
    const courseTitle = `Kazakh A1 test ${run}`;
    ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: Number(process.env.DSF ?? 1) });
    page = await ctx.newPage();
    await login(page, editorEmail);
    await page.goto(`${ADMIN_URL}/content`);
    await page.getByLabel('Изучаемый язык').selectOption('kk');
    await page.getByLabel('Название нового курса').fill(courseTitle);
    await page.getByRole('button', { name: 'Создать курс' }).click();
    await page.getByText('Курс создан (черновик)').waitFor();
    const course = page.getByRole('region', { name: `Курс ${courseTitle}` });
    await course.getByLabel(`Название нового уровня курса ${courseTitle}`).fill('Salem');
    await course.getByRole('button', { name: 'Добавить уровень' }).click();
    await page.getByText('Уровень создан (черновик)').waitFor();
    assert(!(await course.getByRole('button', { name: /Опубликовать/ }).count()), 'editor sees no publish buttons for course/level');
    await course.getByLabel('Название нового урока в уровне Salem').fill('Greetings');
    await course.getByLabel('Учебная цель нового урока в уровне Salem').fill('Say hello in Kazakh');
    await course.getByRole('button', { name: 'Добавить урок' }).click();
    await page.getByRole('heading', { name: /Greetings/ }).waitFor();
    const form = page.locator('details[open]').last();
    await form.getByLabel('Вопрос / инструкция').fill('«Сәлем» means…');
    await form.getByLabel(/Варианты/).fill('a|Hello\nb|Goodbye');
    await form.getByLabel(/Правильные ответы/).fill('a');
    await form.getByLabel('Объяснение ошибки').fill('Сәлем = Hello');
    await form.getByRole('button', { name: 'Сохранить задание' }).click();
    await page.getByText('Задание сохранено').waitFor();
    const newLessonUrl = page.url().split('?')[0]!;
    await page.getByRole('link', { name: 'Предпросмотр урока' }).click();
    await page.getByRole('heading', { name: '«Сәлем» means…' }).waitFor();
    await page.getByRole('button', { name: 'Goodbye' }).click();
    await page.getByText('Неверно').waitFor();
    await page.getByText('Сәлем = Hello').waitFor();
    assert(true, 'preview grades a wrong answer and shows the explanation');
    await page.screenshot({ path: `${SHOTS}/23-admin-preview.png`, fullPage: true });
    await page.getByRole('button', { name: 'Завершить' }).click();
    await page.getByText('Урок пройден: 0 из 1').waitFor();
    await page.getByRole('button', { name: 'Пройти ещё раз' }).click();
    await page.getByRole('button', { name: 'Hello' }).click();
    await page.getByText('Верно!').waitFor();
    assert(true, 'preview accepts the correct answer');
    await page.goto(newLessonUrl);
    await page.getByRole('button', { name: 'Отправить на проверку' }).click();
    await page.getByText('Ожидает рецензента (reviewer).').waitFor();
    await ctx.close();

    console.log('6. Reviewer publishes lesson → level → course (empty content is refused)');
    ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: Number(process.env.DSF ?? 1) });
    page = await ctx.newPage();
    await login(page, reviewerEmail);
    await page.goto(`${ADMIN_URL}/content`);
    let rc = page.getByRole('region', { name: `Курс ${courseTitle}` });
    await rc.getByRole('button', { name: 'Опубликовать курс' }).click();
    await page.getByText(/Нельзя опубликовать пустой курс/).waitFor();
    assert(true, 'empty course cannot be published');
    await page.goto(newLessonUrl);
    await page.getByRole('button', { name: 'Опубликовать' }).click();
    await page.getByText(/Опубликовано: ученики получат/).waitFor();
    await page.goto(`${ADMIN_URL}/content`);
    rc = page.getByRole('region', { name: `Курс ${courseTitle}` });
    await rc.getByRole('button', { name: 'Опубликовать уровень' }).click();
    await page.getByText('Статус уровня обновлён').waitFor();
    rc = page.getByRole('region', { name: `Курс ${courseTitle}` });
    await rc.getByRole('button', { name: 'Опубликовать курс' }).click();
    await page.getByText('Статус курса обновлён').waitFor();
    rc = page.getByRole('region', { name: `Курс ${courseTitle}` });
    assert((await rc.locator('.badge.published').count()) >= 3, 'course, level and lesson are published');
    assert(!(await rc.getByRole('button', { name: /В архив/ }).count()), 'reviewer cannot archive');
    await page.screenshot({ path: `${SHOTS}/24-admin-course-published.png`, fullPage: true });
    await ctx.close();

    console.log('7. Editor imports AI-drafted lessons from a file');
    ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: Number(process.env.DSF ?? 1) });
    page = await ctx.newPage();
    await login(page, editorEmail);
    await page.goto(`${ADMIN_URL}/content`);
    await page.getByRole('link', { name: /Импорт уроков из файла/ }).click();
    await page.getByRole('heading', { name: 'Импорт уроков' }).waitFor();
    const imp = page.getByRole('form', { name: 'Импорт уроков' });
    await imp.getByLabel('Уровень, куда добавить уроки').selectOption({ label: `${courseTitle} (kk · A1) → NOVA · Salem` });
    const bad = { format: 'omalingo.lessons.v1', lessons: [{ title: 'Numbers', objective: 'Считать до трёх', exercises: [
      { type: 'multiple_choice', skill: 'vocabulary', prompt: { question: 'Бір = ?', options: [{ id: 'a', text: 'One' }, { id: 'b', text: 'Two' }] }, answers: ['c'] },
      { type: 'word_order', skill: 'grammar', prompt: { question: 'Соберите', tokens: ['бір', 'екі', 'үш'] }, answers: ['бір екі үш'] },
      { type: 'text_input', skill: 'writing', prompt: { question: 'Напишите «два»' }, answers: ['екі'] },
      { type: 'speaking', skill: 'speaking', prompt: { question: 'Скажите вслух «привет»', target_text: 'Сәлем', speech_lang: 'kk-KZ' }, answers: ['Сәлем'] },
    ] }] };
    await imp.getByLabel(/вставьте JSON/).fill(JSON.stringify(bad));
    await imp.getByRole('button', { name: 'Проверить' }).click();
    await page.getByText(/урок 1 → задание 1: правильный ответ «c»/).waitFor();
    assert(true, 'a wrong answer id is reported with lesson and exercise numbers');
    bad.lessons[0]!.exercises[0]!.answers = ['a'];
    await imp.getByLabel(/вставьте JSON/).fill(JSON.stringify(bad));
    await imp.getByRole('button', { name: 'Проверить' }).click();
    await page.getByText(/Ошибок нет: 1 урок\(ов\), 4 заданий/).waitFor();
    assert((await imp.getByLabel(/вставьте JSON/).inputValue()).includes('Numbers'), 'pasted JSON stays in the field after a check');
    await imp.getByRole('button', { name: 'Импортировать как черновики' }).click();
    await page.getByText(/Импортировано: 1 урок/).waitFor();
    assert(true, 'valid file is imported as drafts');
    await page.screenshot({ path: `${SHOTS}/25-admin-import.png`, fullPage: true });
    await imp.getByRole('link', { name: 'Предпросмотр' }).click();
    await page.getByRole('heading', { name: 'Бір = ?' }).waitFor();
    assert(true, 'imported lesson opens in preview');
    await page.getByRole('button', { name: 'One' }).click();
    await page.getByRole('button', { name: 'Дальше' }).click();
    for (const w of ['бір', 'екі', 'үш']) await page.getByRole('button', { name: w, exact: true }).click();
    await page.getByRole('button', { name: 'Проверить' }).click();
    await page.getByRole('button', { name: 'Дальше' }).click();
    await page.getByLabel('Ваш ответ').fill('екі');
    await page.getByRole('button', { name: 'Проверить' }).click();
    await page.getByRole('button', { name: 'Дальше' }).click();
    await page.getByRole('heading', { name: 'Скажите вслух «привет»' }).waitFor();
    await page.getByLabel('Распознанная фраза').fill('сәлем!');
    await page.getByRole('button', { name: 'Проверить' }).click();
    await page.getByText('Верно!').waitFor();
    assert(true, 'speaking exercise is previewed (typed stand-in for the phone microphone) and graded like the server');
    await page.screenshot({ path: `${SHOTS}/26-admin-preview-speaking.png`, fullPage: true });
    await page.goto(`${ADMIN_URL}/content`);
    const rcImp = page.getByRole('region', { name: `Курс ${courseTitle}` });
    const row = rcImp.getByRole('row', { name: /Numbers/ });
    assert(await row.getByText('ИИ').count(), 'imported lesson is marked as AI-made in the content list');
    assert(await row.getByText(/v1 · draft/).count(), 'imported lesson is a draft');
    await ctx.close();

    console.log('8. Reviewer checks a free test answer (independent review, learner not identified)');
    const { data: lu } = await admin.auth.admin.listUsers({ perPage: 200 });
    const learnerId = lu.users.find((u) => u.email === learnerEmail)!.id;
    const attemptId = crypto.randomUUID();
    const bundle = JSON.stringify({ id: 'TEST-E2E-MODULE-01', closed_min_ratio: 0.8, open_required: true, questions: [
      { id: 'TEST-E2E-MODULE-01-Q01', type: 'speaking', prompt: { ru: 'Поздоровайся и представься.' },
        answer: { model: 'Hello! My name is Sam.', rubric: { ru: 'Все части выполнены, смысл понятен.' } } }] }).replaceAll("'", "''");
    execSync(`docker exec -i supabase_db_omalingo psql -U postgres -q`, { input: `
      insert into private.assessments(external_id, version, sha256, kind, course_external_id, module_no, bundle)
      values ('TEST-E2E-MODULE-01', 1, 'e2e', 'module', 'E2E', 1, '${bundle}') on conflict do nothing;
      insert into public.assessment_attempts(id, user_id, assessment_external_id, version, client_key, status, result, closed_correct, closed_total, open_total, open_accepted, open_pending, completed_at)
      values ('${attemptId}', '${learnerId}', 'TEST-E2E-MODULE-01', 1, 'e2e-${run}', 'completed', 'pending_review', 0, 0, 1, 0, 1, now());
      insert into public.assessment_answers(attempt_id, question_id, answer, evidence, review_status)
      values ('${attemptId}', 'TEST-E2E-MODULE-01-Q01', '{"mode":"typed","text":"Hi, I am Dana ${run}"}', 'text_fallback', 'pending');` });
    ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: Number(process.env.DSF ?? 1) });
    page = await ctx.newPage();
    await login(page, reviewerEmail);
    await page.getByRole('link', { name: 'Проверка тестов' }).click();
    await page.getByRole('heading', { name: 'Проверка тестов' }).waitFor();
    const card = page.locator('.card', { hasText: `Hi, I am Dana ${run}` });
    await card.waitFor();
    assert(await card.getByText('набрано текстом вместо речи').count(), 'evidence type is shown (typed instead of speech)');
    assert(!(await card.getByText(learnerEmail).count()), 'learner is not identified');
    await page.screenshot({ path: `${SHOTS}/27-admin-test-review.png`, fullPage: true });
    await card.getByRole('button', { name: 'Принять', exact: true }).click();
    await page.getByRole('status').getByText('Ответ принят').waitFor();
    const { data: att } = await admin.from('assessment_attempts').select('result, open_pending').eq('id', attemptId).single();
    assert(att!.result === 'passed' && att!.open_pending === 0, 'accepted answer completes the test result');
    await ctx.close();
    execSync(`docker exec -i supabase_db_omalingo psql -U postgres -q -c "delete from public.assessment_attempts where assessment_external_id = 'TEST-E2E-MODULE-01'; delete from private.assessments where external_id = 'TEST-E2E-MODULE-01';"`);
    console.log('9. Admin prepares the FIRST STEPS tester course with one button (no terminal)');
    // Local stack only: detach FIRST STEPS rows left by integration tests (e.g. a rolled-back L09) so the course starts clean.
    execSync(`docker exec -i supabase_db_omalingo psql -U postgres -q -c "
      delete from public.assessment_attempts where assessment_external_id like 'TEST-PREA1-%';
      delete from private.assessments where external_id like 'TEST-PREA1-%';
      delete from private.content_bundles where lesson_external_id like 'EN-PREA1-%';
      update public.exercises set external_id = null where external_id like 'EN-PREA1-%';
      update public.lessons set external_id = null where external_id like 'EN-PREA1-%';
      update public.levels set external_id = null where external_id like 'EN-PREA1-%';
      update public.courses set external_id = null, status = 'archived' where external_id = 'EN-PREA1-FIRST-STEPS';"`);
    const adminEmail = await staff('fs-admin', 'admin');
    ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: Number(process.env.DSF ?? 1) });
    page = await ctx.newPage();
    await login(page, adminEmail);
    await page.goto(`${ADMIN_URL}/content`);
    await page.getByRole('link', { name: /FIRST STEPS: подготовить/ }).click();
    await page.getByRole('button', { name: 'Подготовить тестовый курс' }).click();
    await page.locator('p.ok, p.error').first().waitFor({ timeout: 240_000 });
    assert(await page.locator('p.ok').count(), `setup finished (${await page.locator('p.ok, p.error').first().innerText()})`);
    assert(await page.getByRole('row', { name: /Опубликовано для тестировщиков.*20 из 20/ }).count(), 'all 20 lessons published for testers');
    assert(await page.getByRole('row', { name: /Вы тестировщик.*да/ }).count(), 'the admin is now a tester');
    await page.screenshot({ path: `${SHOTS}/29-admin-first-steps.png`, fullPage: true });
    await ctx.close();
    console.log('\nADMIN E2E PASSED');
  } catch (e) {
    if (page) await page.screenshot({ path: `${SHOTS}/zz-admin-failure.png`, fullPage: true }).catch(() => undefined);
    console.error(e);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

await main();
