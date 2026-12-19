/**
 * Import FIRST STEPS lessons into a Supabase project as DRAFTS.
 *   OMALINGO_SUPABASE_URL=… OMALINGO_SUPABASE_ANON_KEY=… OMALINGO_STAFF_EMAIL=… OMALINGO_STAFF_PASSWORD=… \
 *   pnpm content:import                 # dry run (default): validates and reports, changes nothing
 *   pnpm content:import -- --apply # applies (one transaction per lesson)
 * Credentials come from the environment only (never commit them). The staff account needs admin or content_editor.
 */
import { createClient } from '@supabase/supabase-js';

import { checkAssessment, loadAssessments } from './assessments.ts';
import { checkBundle, loadLessonBundles } from './validate.ts';

const apply = process.argv.includes('--apply');
const env = (k: string) => {
  const v = process.env[k];
  if (!v) { console.error(`Missing ${k}`); process.exit(2); }
  return v;
};

const bundles = loadLessonBundles();
const checks = bundles.map(checkBundle);
const bad = checks.filter((c) => !c.ok);
for (const c of bad) console.error(`✗ ${c.id}\n  ${c.errors.slice(0, 10).join('\n  ')}`);
if (bad.length) process.exit(1);
console.log(`✓ ${checks.length} lessons pass lesson_schema.json and reference checks`);
const tests = loadAssessments();
const badTests = tests.map(checkAssessment).filter((t) => !t.ok);
for (const t of badTests) console.error(`✗ ${t.id}\n  ${t.errors.slice(0, 10).join('\n  ')}`);
if (badTests.length) process.exit(1);
console.log(`✓ ${tests.length} tests (4 module + final) pass the checks`);

const c = createClient(env('OMALINGO_SUPABASE_URL'), env('OMALINGO_SUPABASE_ANON_KEY'), { auth: { persistSession: false } });
const { error: signInError } = await c.auth.signInWithPassword({ email: env('OMALINGO_STAFF_EMAIL'), password: env('OMALINGO_STAFF_PASSWORD') });
if (signInError) { console.error(`Sign-in failed: ${signInError.message}`); process.exit(1); }

let failed = 0;
for (const b of bundles) {
  const { data, error } = await c.rpc('import_canonical_lesson', { p_bundle: b, p_dry_run: !apply });
  if (error) { failed++; console.error(`✗ ${(b as { lesson: { id: string } }).lesson.id}: ${error.message} ${error.details ?? ''}`); continue; }
  const r = data as { lesson: string; outcome: string; reason?: string; exercises?: number };
  console.log(`${r.outcome === 'conflict' ? '!' : '•'} ${r.lesson}: ${r.outcome}${r.exercises ? ` (${r.exercises} exercises)` : ''}${r.reason ? ` — ${r.reason}` : ''}`);
}
for (const t of tests) {
  const { data, error } = await c.rpc('import_assessment', { p_test: t, p_dry_run: !apply });
  if (error) { failed++; console.error(`✗ ${t.id}: ${error.message} ${error.details ?? ''}`); continue; }
  const r = data as { assessment: string; outcome: string; version: number; questions?: number };
  console.log(`• ${r.assessment}: ${r.outcome} (v${r.version}${r.questions ? `, ${r.questions} questions` : ''})`);
}
console.log(apply ? 'Applied (drafts only; publish through the admin panel).' : 'Dry run only. Re-run with --apply to import.');
process.exit(failed ? 1 : 0);
