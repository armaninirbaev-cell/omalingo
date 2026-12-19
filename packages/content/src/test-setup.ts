/**
 * CLI for the FIRST STEPS tester course on a DEV Supabase project (see setup.ts; the admin page does the same).
 * Run on the owner's computer; credentials come from the environment, the password is typed hidden (scripts/first-steps-test.sh).
 *   OMALINGO_SUPABASE_URL=… OMALINGO_SUPABASE_ANON_KEY=… OMALINGO_STAFF_EMAIL=… OMALINGO_STAFF_PASSWORD=… \
 *   pnpm content:test-setup -- [--lesson EN-PREA1-M02-L09,EN-PREA1-M02-L10] --tester you@example.com   (default: all 20)
 */
import { createClient } from '@supabase/supabase-js';

import { prepareTestCourse } from './setup.ts';

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const env = (k: string) => {
  const v = process.env[k];
  if (!v) { console.error(`Missing ${k}`); process.exit(2); }
  return v;
};
const lessonIds = arg('--lesson')?.split(',').map((x) => x.trim()).filter(Boolean);
const testerEmail = arg('--tester') ?? env('OMALINGO_STAFF_EMAIL');

const c = createClient(env('OMALINGO_SUPABASE_URL'), env('OMALINGO_SUPABASE_ANON_KEY'), { auth: { persistSession: false } });
const { error: signInError } = await c.auth.signInWithPassword({ email: env('OMALINGO_STAFF_EMAIL'), password: env('OMALINGO_STAFF_PASSWORD') });
if (signInError) { console.error(`Sign-in failed: ${signInError.message}`); process.exit(1); }
try {
  const r = await prepareTestCourse(c, { lessonIds, testerEmail, log: (l) => console.log(l) });
  console.log(`Done. In the app: Profile → Settings → "Включить тестовый курс", then open ${r.published.join(', ')} on the map.`);
  process.exit(0);
} catch (e) {
  console.error(`✗ ${(e as Error).message}`);
  process.exit(1);
}
