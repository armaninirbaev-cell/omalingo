/**
 * One-step setup of the FIRST STEPS test course on a DEV Supabase project (tester-only, never "everyone"):
 *   1) validate + import all 20 lessons and the 5 tests as drafts (idempotent: unchanged items are skipped),
 *   2) upload the lesson's synthetic draft audio to the private bucket,
 *   3) publish ONLY the chosen lesson inside the tester-only course,
 *   4) mark the given account as a tester.
 * Run on the owner's computer; credentials come from the environment, the password is typed hidden (scripts/first-steps-test.sh).
 *   OMALINGO_SUPABASE_URL=… OMALINGO_SUPABASE_ANON_KEY=… OMALINGO_STAFF_EMAIL=… OMALINGO_STAFF_PASSWORD=… \
 *   pnpm content:test-setup -- --lesson EN-PREA1-M02-L09 --tester you@example.com
 */
import { createClient } from '@supabase/supabase-js';

import { loadAudioRecords, loadCinemaRecords, uploadMedia, verifyMediaFiles } from './media.ts';
import { checkAssessment, loadAssessments } from './assessments.ts';
import { checkBundle, loadLessonBundles } from './validate.ts';

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const env = (k: string) => {
  const v = process.env[k];
  if (!v) { console.error(`Missing ${k}`); process.exit(2); }
  return v;
};
const lessonIds = (arg('--lesson') ?? 'EN-PREA1-M02-L09,EN-PREA1-M02-L10').split(',').map((x) => x.trim()).filter(Boolean);
const testerEmail = arg('--tester') ?? env('OMALINGO_STAFF_EMAIL');

const bundles = loadLessonBundles() as Array<{ lesson: { id: string } }>;
const bad = bundles.map(checkBundle).filter((c) => !c.ok);
if (bad.length) { for (const c of bad) console.error(`✗ ${c.id}: ${c.errors[0]}`); process.exit(1); }
const tests = loadAssessments();
const badTests = tests.map(checkAssessment).filter((t) => !t.ok);
if (badTests.length) { for (const t of badTests) console.error(`✗ ${t.id}: ${t.errors[0]}`); process.exit(1); }
for (const id of lessonIds) if (!bundles.some((b) => b.lesson.id === id)) { console.error(`Unknown lesson ${id}`); process.exit(2); }
const media = [...loadAudioRecords(lessonIds), ...loadCinemaRecords(lessonIds)];
const badMedia = verifyMediaFiles(media);
if (badMedia.length) { console.error(`✗ audio files changed or missing: ${badMedia.join(', ')}`); process.exit(1); }

const c = createClient(env('OMALINGO_SUPABASE_URL'), env('OMALINGO_SUPABASE_ANON_KEY'), { auth: { persistSession: false } });
const { error: signInError } = await c.auth.signInWithPassword({ email: env('OMALINGO_STAFF_EMAIL'), password: env('OMALINGO_STAFF_PASSWORD') });
if (signInError) { console.error(`Sign-in failed: ${signInError.message}`); process.exit(1); }
const rpc = async <T>(fn: string, args: Record<string, unknown>): Promise<T> => {
  const { data, error } = await c.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
};

console.log('1/4 Import (drafts)…');
for (const b of bundles) {
  const r = await rpc<{ lesson: string; outcome: string; reason?: string }>('import_canonical_lesson', { p_bundle: b, p_dry_run: false });
  console.log(`   ${r.outcome === 'conflict' ? '!' : '•'} ${r.lesson}: ${r.outcome}${r.reason ? ` — ${r.reason}` : ''}`);
}
for (const t of tests) {
  const r = await rpc<{ assessment: string; outcome: string }>('import_assessment', { p_test: t, p_dry_run: false });
  console.log(`   • ${r.assessment}: ${r.outcome} (draft test: visible in tester mode only)`);
}

console.log(`2/4 Media for ${lessonIds.join(', ')} → private bucket…`);
await uploadMedia(c, media);
console.log(`   ${media.length} files (synthetic draft voices, not Omar)`);

for (const lessonId of lessonIds) {
console.log(`3/4 Publish ${lessonId} in the tester-only course…`);
const { data: lesson, error: le } = await c.from('lessons').select('id, level_id, published_version_id, levels(course_id, status)').eq('external_id', lessonId).single();
if (le || !lesson) throw new Error(`lesson lookup: ${le?.message}`);
const { data: draft } = await c.from('lesson_versions').select('id, status').eq('lesson_id', lesson.id).in('status', ['draft', 'review'])
  .order('version', { ascending: false }).limit(1).maybeSingle();
if (draft) {
  if (draft.status === 'draft') await rpc('submit_for_review', { p_version_id: draft.id });
  await rpc('publish_lesson_version', { p_version_id: draft.id });
}
const level = lesson.levels as unknown as { course_id: string; status: string };
if (level.status !== 'published') await rpc('set_level_status', { p_level_id: lesson.level_id, p_status: 'published' });
const { data: course } = await c.from('courses').select('status, audience').eq('id', level.course_id).single();
if (course?.audience !== 'testers') throw new Error('Refusing: the FIRST STEPS course must be tester-only');
if (course.status !== 'published') await rpc('set_course_status', { p_course_id: level.course_id, p_status: 'published' });
}

console.log('4/4 Tester access…');
await rpc('set_tester', { p_email: testerEmail, p_enabled: true });
console.log(`Done. In the app: Profile → Settings → "Включить тестовый курс", then open ${lessonIds.join(', ')} on the map.`);
process.exit(0);
