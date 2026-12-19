/**
 * FIRST STEPS L09 "My name" vertical slice on the WEB build against the LOCAL Supabase stack (D35–D40):
 * staff imports + publishes L09 into the tester-only course and uploads its synthetic draft audio (private bucket) →
 * a tester switches to the test course in Settings → intro (words, rule, style) → 10 server-graded exercises of
 * 7 types (one listening task via the text fallback = practice only) → result "passed, not mastered: listening" →
 * Sentence Puzzle game (no XP) → interrupted lesson resumes → Kazakh interface.
 *
 * Requirements as for mobile-web.e2e.ts (WEB_DIR export with local EXPO_PUBLIC_* values, CHROME_PATH).
 */
import { loadAssessments, loadAudioRecords, loadCinemaRecords, loadImageRecords, loadLessonBundles, uploadMedia } from '@omalingo/content';
import { createClient } from '@supabase/supabase-js';
import { execSync, spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium, type Page } from 'playwright-core';

const WEB_DIR = process.env.WEB_DIR ?? '/tmp/mobile-web';
const PORT = Number(process.env.PORT ?? 8081);
const SHOTS = process.env.SHOTS_DIR ?? '/tmp/e2e-shots';
const CHROME = process.env.CHROME_PATH ?? '/usr/bin/google-chrome';
const LESSON = 'EN-PREA1-M02-L09';

const st = JSON.parse(execSync('supabase status -o json', { cwd: '../..', stdio: ['ignore', 'pipe', 'ignore'] }).toString());
const admin = createClient(st.API_URL, st.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const run = Date.now().toString(36);

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
  console.log(`  ✓ ${msg}`);
}
const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false });

type Ex = { id: string; type: string; skill: string; payload: Record<string, unknown>; answer: Record<string, unknown> };
type Bundle = { lesson: { id: string; exercise_ids: string[] }; exercises: Ex[]; videos: Array<{ id: string; exercise_ids: string[] }> };
const all = loadLessonBundles() as Bundle[];
const bundle = all.find((b) => b.lesson.id === LESSON)!;
const L10 = all.find((b) => b.lesson.id === 'EN-PREA1-M02-L10')!;
// Games with media (D43): Sound Hunter (L02, audio) and Guess the Picture (L04, pictures).
type GameDef = { id: string; type: string; rounds: Array<{ options: Array<{ id: string; text: string }>; correct_option_id: string }> };
const L02 = all.find((b) => b.lesson.id === 'EN-PREA1-M01-L02')! as Bundle & { games: GameDef[] };
const L04 = all.find((b) => b.lesson.id === 'EN-PREA1-M01-L04')! as Bundle & { games: GameDef[] };
const M02_TEST = loadAssessments().find((t) => t.id === 'TEST-PREA1-MODULE-02')!;
const ordered = bundle.lesson.exercise_ids.map((id) => bundle.exercises.find((e) => e.id === id)!);
const ru = (t: unknown) => (typeof t === 'string' ? t : (t as { ru: string }).ru);
const textOf = (list: unknown, id: unknown) => ru((list as Array<{ id: string; text: unknown }>).find((x) => x.id === id)!.text);

async function setupContent() {
  // Local stack only: detach FIRST STEPS rows left by integration tests so this run imports a clean course.
  execSync(`docker exec -i supabase_db_omalingo psql -U postgres -q -c "
    delete from public.assessment_attempts where assessment_external_id like 'TEST-PREA1-%';
    delete from private.assessments where external_id like 'TEST-PREA1-%';
    delete from private.content_bundles where lesson_external_id like 'EN-PREA1-%';
    update public.exercises set external_id = null where external_id like 'EN-PREA1-%';
    update public.lessons set external_id = null where external_id like 'EN-PREA1-%';
    update public.levels set external_id = null where external_id like 'EN-PREA1-%';
    update public.courses set external_id = null, status = 'archived' where external_id = 'EN-PREA1-FIRST-STEPS';"`);
  const staff = createClient(st.API_URL, st.ANON_KEY, { auth: { persistSession: false } });
  const email = `fs-staff.${run}@test.omalingo.local`;
  const { data } = await staff.auth.signUp({ email, password: 'Secret-pass-123' });
  await admin.from('staff_roles').insert({ user_id: data.user!.id, role: 'admin' });
  const rpc = async (fn: string, args: Record<string, unknown>) => {
    const r = await staff.rpc(fn, args);
    if (r.error) throw new Error(`${fn}: ${r.error.message}`);
    return r.data;
  };
  let lessonId = '';
  const ids: Record<string, string> = {};
  for (const b of [bundle, L10, L02, L04]) {
    await rpc('import_canonical_lesson', { p_bundle: b, p_dry_run: false });
    const { data: les } = await admin.from('lessons').select('id, level_id, levels(course_id)').eq('external_id', b.lesson.id).single();
    const { data: draft } = await admin.from('lesson_versions').select('id').eq('lesson_id', les!.id).eq('status', 'draft').maybeSingle();
    if (draft) {
      await rpc('submit_for_review', { p_version_id: draft.id });
      await rpc('publish_lesson_version', { p_version_id: draft.id });
    }
    const courseId = (les!.levels as unknown as { course_id: string }).course_id;
    const { data: lv } = await admin.from('levels').select('status').eq('id', les!.level_id).single();
    if (lv!.status !== 'published') await rpc('set_level_status', { p_level_id: les!.level_id, p_status: 'published' });
    const { data: co } = await admin.from('courses').select('status').eq('id', courseId).single();
    if (co!.status !== 'published') await rpc('set_course_status', { p_course_id: courseId, p_status: 'published' });
    if (b === bundle) lessonId = les!.id;
    ids[b.lesson.id] = les!.id;
  }
  await uploadMedia(staff, [...loadAudioRecords([LESSON, L02.lesson.id]), ...loadCinemaRecords(['EN-PREA1-M02-L10']),
    ...loadImageRecords([L04.lesson.id])]);
  // Module 2 test (its module is on the map); other module tests need their modules imported first.
  await rpc('import_assessment', { p_test: M02_TEST, p_dry_run: false });

  // The learner: an ordinary account made a tester by staff (the switch itself happens in the app).
  const learnerEmail = `fs-tester.${run}@test.omalingo.local`;
  const learner = createClient(st.API_URL, st.ANON_KEY, { auth: { persistSession: false } });
  const { data: lu } = await learner.auth.signUp({ email: learnerEmail, password: 'Secret-pass-123' });
  const r = await learner.rpc('complete_onboarding', { p_language: 'en', p_display_name: 'Арман', p_avatar_name: 'Снежок', p_timezone: 'Asia/Almaty', p_ui_locale: 'ru' });
  if (r.error) throw new Error(r.error.message);
  await rpc('set_tester', { p_email: learnerEmail, p_enabled: true });
  return { learnerEmail, learnerId: lu.user!.id, lessonId, ids };
}

async function answer(page: Page, ex: Ex, n: number) {
  const a = ex.answer; const p = ex.payload;
  switch (ex.type) {
    case 'match':
      for (const [l, r] of a.pairs as [string, string][]) {
        await page.getByRole('button', { name: textOf(p.left, l), exact: true }).click();
        await page.getByRole('button', { name: textOf(p.right, r), exact: true }).click();
      }
      break;
    case 'single_choice': case 'fill_gap':
      if (ex.skill === 'listening') {
        if (n === 4) {
          await page.getByRole('button', { name: 'Не могу слушать — показать текст' }).click();
          await page.getByText(/^Текст: /).waitFor();
          await shot(page, '33-fs-listening-fallback');
        } else {
          assert(await page.getByText('Синтетический голос (черновик), не голос Омара.').isVisible(), 'synthetic draft voice is labelled');
          await page.getByRole('button', { name: '🔊 Прослушать' }).click();
          await shot(page, '34-fs-listening-audio');
        }
      }
      await page.getByRole('radio', { name: textOf(p.options, a.option_id), exact: true }).click();
      break;
    case 'true_false':
      await page.getByRole('radio', { name: a.value ? '✓ Верно' : '✕ Неверно' }).click();
      break;
    case 'order': case 'word_builder':
      for (const id of a.token_ids as string[]) await page.getByRole('button', { name: textOf(p.tokens, id), exact: true }).click();
      break;
    case 'writing':
      await page.getByLabel('Ваш ответ по-английски').fill('My name is Aigerim.');
      break;
    case 'speaking':
      // Web build has no on-device recognition: the typed fallback is shown and labelled (practice for VOICE).
      await page.getByLabel('Напишите фразу').fill("I'm Aigerim");
      break;
    default:
      throw new Error(ex.type);
  }
  await page.getByRole('button', { name: 'Проверить' }).click();
  await page.getByText('✓ Верно!').waitFor();
}

async function main() {
  mkdirSync(SHOTS, { recursive: true });
  const { learnerEmail, learnerId, lessonId, ids } = await setupContent();
  const server = spawn('npx', ['serve', '-s', WEB_DIR, '-l', String(PORT), '--no-port-switching'], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 2500));
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: Number(process.env.DSF ?? 1), locale: 'ru-RU', timezoneId: 'Asia/Almaty' });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  try {
    console.log('1. Sign in as tester, switch to the FIRST STEPS test course');
    await page.goto(`http://localhost:${PORT}/`);
    await page.getByRole('button', { name: 'Войти' }).click();
    await page.getByLabel('Эл. почта').fill(learnerEmail);
    await page.getByRole('textbox', { name: 'Пароль' }).fill('Secret-pass-123');
    await page.getByRole('button', { name: 'Войти' }).click();
    await page.getByText('Привет, Арман!').waitFor();
    await page.goto(`http://localhost:${PORT}/settings`);
    await page.getByText('🧪 Тестовый курс FIRST STEPS').waitFor();
    await page.getByRole('button', { name: 'Включить тестовый курс' }).click();
    await page.getByText('✓ Путь обучения переключён.').waitFor();
    await shot(page, '30-fs-settings-tester');

    console.log('2. Journey → L09 intro');
    await page.goto(`http://localhost:${PORT}/journey`);
    await page.getByText('Тестовый режим: урок открыт для проверки, контент — черновик.').waitFor();
    await shot(page, '31-fs-journey');
    await page.getByRole('button', { name: /My name/ }).click();
    await page.getByText('Перед уроком').waitFor();
    assert(await page.getByText('my name is', { exact: true }).isVisible(), 'intro shows new English words');
    assert(await page.getByText('— меня зовут', { exact: true }).isVisible(), 'with Russian translation');
    await page.getByRole('radio', { name: 'Fun — игровой, с барсом' }).click();
    await page.getByText('Новая миссия! Назвать имя и понять вопрос о нём.').waitFor();
    await shot(page, '32-fs-intro');
    await page.getByRole('button', { name: 'Начать урок' }).click();

    console.log('3. Exercises (server-graded), interrupted after 3 and resumed');
    for (const [i, ex] of ordered.entries()) {
      const n = i + 1;
      await page.getByText(`Задание ${n} из ${ordered.length}`).first().waitFor();
      if (n === 1) await shot(page, '35-fs-match');
      await answer(page, ex, n);
      if (n === 1) {
        assert(await page.getByText('Вот это уровень!').isVisible(), 'Fun style line in feedback');
        await shot(page, '36-fs-feedback');
      }
      await page.getByRole('button', { name: 'Далее' }).click();
      if (n === 3) {
        // Interruption: reload the app mid-lesson and open the lesson again.
        await page.goto(`http://localhost:${PORT}/lesson/${lessonId}`);
        await page.getByText('Вы продолжаете начатый урок: ваши ответы сохранены.').waitFor();
        assert(true, 'interrupted lesson resumes with saved answers');
        await page.getByRole('button', { name: 'Продолжить урок' }).click();
      }
    }
    await page.getByRole('button', { name: 'Завершить' }).click();
    await page.getByRole('heading', { name: 'Миссия пройдена!' }).waitFor();
    assert(await page.getByText('Урок пройден. Чтобы освоить его полностью, выполните ещё раз:').isVisible(), 'listening via text = passed, not mastered');
    assert(await page.getByText('• задания на слух с аудио').isVisible(), 'pending skill: listening');
    assert(await page.getByText('Миссия пройдена! Барыс готов к следующей.').isVisible(), 'Fun complete line');
    await shot(page, '37-fs-result');

    console.log('4. Sentence Puzzle');
    await page.getByRole('button', { name: '🎮 Мини-игра к уроку' }).click();
    await page.getByText('🎮 Sentence Puzzle').waitFor();
    assert(await page.getByText('Без таймера: играйте в своём темпе.').isVisible(), 'no timer');
    for (const w of ['My', 'name', 'is', 'Omar.']) await page.getByRole('button', { name: w, exact: true }).click();
    await shot(page, '38-fs-game');
    await page.getByRole('button', { name: 'Проверить' }).click();
    await page.getByText('✓ Верно!').waitFor();
    await page.getByRole('button', { name: 'Следующий раунд' }).click();
    for (const w of ["What's", 'your', 'name?']) await page.getByRole('button', { name: w, exact: true }).click();
    await page.getByRole('button', { name: 'Проверить' }).click();
    await page.getByText('✓ Верно!').waitFor();
    await page.getByRole('button', { name: 'Завершить игру' }).click();
    await page.getByRole('button', { name: 'Завершить игру' }).click();
    await page.getByText('Верно 2 из 2').waitFor();
    await shot(page, '39-fs-game-result');
    const { data: tx } = await admin.from('transactions').select('reason').eq('reason', 'lesson_completed').eq('currency', 'xp').eq('user_id', learnerId);
    assert(tx!.length === 1, 'exactly one XP award for the lesson; the game added none');

    console.log('5. Cinema on L10 (linked from the map)');
    await page.goto(`http://localhost:${PORT}/journey`);
    await page.getByRole('button', { name: '🎬 Кино: A New Friend' }).click();
    await page.getByText('🎬 A New Friend').waitFor();
    assert(await page.getByText('Анимация-черновик: синтетические голоса, не голос Омара.').isVisible(), 'synthetic voices labelled');
    assert(await page.getByRole('radio', { name: 'Выкл', checked: true }).isVisible(), 'subtitles off by default');
    assert(await page.locator('video').count() === 1, 'video player is on the page');
    await page.getByRole('radio', { name: 'RU' }).click();
    await page.getByRole('button', { name: 'Показать текст сцены' }).click();
    await page.getByText("Alex: Hi! My name is Alex.").waitFor();
    await page.getByText('Alex: Привет! Меня зовут Алекс.').waitFor({ timeout: 10000 });
    console.log('  ✓ scene text EN + RU works without sound');
    await shot(page, '42-fs-cinema');
    await page.getByRole('button', { name: 'Ответить на 5 вопросов' }).click();
    const qs = L10.videos[0]!.exercise_ids.map((id) => L10.exercises.find((e) => e.id === id)!);
    for (const [i, q] of qs.entries()) {
      await page.getByText(`Задание ${i + 1} из 5`).first().waitFor();
      if (i === 0) await shot(page, '43-fs-cinema-question');
      await page.getByRole('radio', { name: textOf(q.payload.options, q.answer.option_id), exact: true }).click();
      await page.getByRole('button', { name: 'Проверить' }).click();
      await page.getByText('✓ Верно!').waitFor();
      await page.getByRole('button', { name: 'Далее' }).click();
    }
    await page.getByRole('button', { name: 'Завершить' }).click();
    await page.getByText('Верно 5 из 5').waitFor();
    assert(await page.getByText('Кино — это практика: XP не начисляется.').first().isVisible(), 'cinema is practice, no XP');
    await page.getByRole('button', { name: 'Готово' }).click();

    console.log('6. Module 2 test (separate from lessons, no feedback until the end)');
    const xpCount = async () => (await admin.from('transactions').select('*', { count: 'exact', head: true }).eq('user_id', learnerId).eq('currency', 'xp')).count;
    const xpBefore = await xpCount();
    await page.goto(`http://localhost:${PORT}/journey`);
    await page.getByRole('button', { name: /📝 Тест модуля 2/ }).click();
    await page.getByText(/Заданий: 7/).waitFor();
    assert(await page.getByText(/Аудирование в этот тест пока не входит/).first().isVisible(), 'planned listening is stated honestly');
    await shot(page, '44-fs-test-intro');
    await page.getByRole('button', { name: 'Начать тест' }).click();
    for (const [i, q] of M02_TEST.questions.entries()) {
      await page.getByText(`Тест модуля 2 · Задание ${i + 1} из 7`).first().waitFor();
      if (q.type === 'single_choice') {
        await page.getByRole('radio', { name: textOf(q.options, q.answer.option_id), exact: true }).click();
      } else {
        // Web has no on-device recognition → typed answer (speaking then stays unconfirmed)
        await page.getByRole('textbox', { name: 'Напишите фразу' }).fill(q.answer.model!);
      }
      if (i === 1) await shot(page, '45-fs-test-question');
      await page.getByRole('button', { name: 'Ответить' }).click();
      if (i === 0) assert(!(await page.getByText('✓ Верно!').isVisible()), 'no feedback during the test');
    }
    await page.getByRole('button', { name: 'Завершить' }).click();
    await page.getByText('Тест пройден!').waitFor();
    assert(await page.getByText('Верно 6 из 6 в заданиях с вариантами (нужно 80%).').isVisible(), 'closed score from the server');
    assert(await page.getByText('Говорение не подтверждено: ответ был набран текстом.').isVisible(), 'typed speaking is not confirmed');
    await shot(page, '46-fs-test-result');
    assert((await xpCount()) === xpBefore, 'the test gave no XP');
    await page.getByRole('button', { name: 'Готово' }).click();
    await page.getByRole('button', { name: /📝 Тест модуля 2.*Пройден/ }).waitFor();

    console.log('6b. Games with pictures and sounds');
    const playGame = async (g: GameDef, onRound?: (i: number) => Promise<void>) => {
      for (const [i, r] of g.rounds.entries()) {
        await page.getByRole('progressbar', { name: `Раунд ${i + 1} из ${g.rounds.length}` }).waitFor();
        if (onRound) await onRound(i);
        await page.getByRole('radio', { name: r.options.find((o) => o.id === r.correct_option_id)!.text, exact: true }).click();
        await page.getByRole('button', { name: 'Проверить' }).click();
        await page.getByText('✓ Верно!').waitFor();
        await page.getByRole('button', { name: i + 1 < g.rounds.length ? 'Следующий раунд' : 'Завершить игру' }).click();
      }
      await page.getByRole('button', { name: 'Завершить игру' }).click();
      await page.getByText(`Верно ${g.rounds.length} из ${g.rounds.length}`).waitFor();
    };
    await page.goto(`http://localhost:${PORT}/game/${ids[L04.lesson.id]}`);
    await page.getByText('🎮 Guess the Picture').waitFor();
    await playGame(L04.games[0]!, async (i) => {
      await page.locator('img').first().waitFor();
      if (i === 0) await shot(page, '47-fs-guess-picture');
    });
    await shot(page, '48-fs-guess-picture-result');
    await page.goto(`http://localhost:${PORT}/game/${ids[L02.lesson.id]}`);
    await page.getByText('🎮 Sound Hunter').waitFor();
    await playGame(L02.games[0]!, async (i) => {
      if (i === 0) {
        await page.getByRole('button', { name: 'Не могу слушать — показать текст' }).click();
        await page.getByText(/^Текст: /).waitFor();
        await shot(page, '49-fs-sound-hunter-text');
      } else if (i === 1) {
        await page.getByRole('button', { name: '🔊 Прослушать' }).click();
        await shot(page, '50-fs-sound-hunter');
      }
    });
    const { data: ga } = await admin.from('game_round_answers').select('round_index, evidence, game_attempts!inner(game_type)')
      .eq('user_id', learnerId).eq('game_attempts.game_type', 'sound_hunter').order('round_index');
    assert(ga![0]!.evidence === 'text_fallback' && ga![1]!.evidence === null, 'the revealed round is recorded as a text answer by the server');

    console.log('6c. Omarito about the lesson (lesson-grounded, test mode is labelled, no XP)');
    const fnServed = await fetch(`${st.API_URL}/functions/v1/ai-tutor`, { method: 'OPTIONS' }).then((r) => r.ok).catch(() => false);
    if (fnServed) {
      await admin.from('ai_config').update({ enabled: true }).eq('id', true);
      const xpBeforeAi = await xpCount();
      await page.goto(`http://localhost:${PORT}/lesson/${lessonId}`);
      await page.getByText('Перед уроком').waitFor();
      await page.getByRole('button', { name: '🐆 Спросить Omarito об уроке' }).click();
      await page.getByText('📘 Тема урока: My name').waitFor();
      await page.getByLabel('Например: чем отличается Hi от Hello?').fill('Как сказать, как меня зовут?');
      await page.getByRole('button', { name: 'Отправить' }).click();
      await page.getByText(/my name is — меня зовут/).waitFor();
      assert(await page.getByText('Тестовый режим: ответы сформированы шаблоном, а не настоящим ИИ.').isVisible(), 'test mode is labelled');
      await shot(page, '51-fs-omarito-lesson');
      assert((await xpCount()) === xpBeforeAi, 'Omarito gave no XP');
      await admin.from('ai_config').update({ enabled: false }).eq('id', true);
    } else {
      console.log('  (skipped: ai-tutor function is not served)');
    }

    console.log('7. Kazakh interface');
    await page.goto(`http://localhost:${PORT}/settings`);
    await page.getByRole('radio', { name: 'Қазақша' }).click();
    await page.getByText('Баптаулар').first().waitFor();
    await page.goto(`http://localhost:${PORT}/lesson/${lessonId}`);
    await page.getByText('Сабақ алдында').waitFor();
    assert(await page.getByText('— менің есімім', { exact: true }).isVisible(), 'intro translations in Kazakh');
    await shot(page, '40-fs-intro-kk');
    await page.getByRole('button', { name: 'Сабақты бастау' }).click();
    await page.getByText('Жұптарын тап.').waitFor();
    await shot(page, '41-fs-match-kk');

    assert(errors.length === 0, `no uncaught page errors (${errors.join(' | ')})`);
    console.log('FIRST STEPS E2E PASSED');
  } catch (e) {
    await shot(page, 'fs-failure').catch(() => undefined);
    console.error(e);
    process.exitCode = 1;
  } finally {
    await browser.close();
    server.kill();
  }
}

await main();
