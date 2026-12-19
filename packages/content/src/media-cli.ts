/**
 * Upload FIRST STEPS synthetic draft audio to the PRIVATE bucket `lesson-media` and register it.
 *   OMALINGO_SUPABASE_URL=… OMALINGO_SUPABASE_ANON_KEY=… OMALINGO_STAFF_EMAIL=… OMALINGO_STAFF_PASSWORD=… \
 *   pnpm content:media                      # dry run: checks files and checksums only
 *   pnpm content:media -- --apply           # uploads (all lessons) and registers
 *   pnpm content:media -- --apply --lesson EN-PREA1-M02-L09
 * Credentials come from the environment only. Files stay private (signed URLs for learners who can see the lesson).
 */
import { createClient } from '@supabase/supabase-js';

import { loadAudioRecords, loadCinemaRecords, loadImageRecords, uploadMedia, verifyMediaFiles } from './media.ts';

const apply = process.argv.includes('--apply');
const li = process.argv.indexOf('--lesson');
const lessons = li > 0 && process.argv[li + 1] ? [process.argv[li + 1] as string] : undefined;
const env = (k: string) => {
  const v = process.env[k];
  if (!v) { console.error(`Missing ${k}`); process.exit(2); }
  return v;
};

const records = [...loadAudioRecords(lessons), ...loadCinemaRecords(lessons), ...loadImageRecords(lessons)];
const bad = verifyMediaFiles(records);
if (bad.length) { console.error(`✗ missing or changed files: ${bad.join(', ')}`); process.exit(1); }
console.log(`✓ ${records.length} media files match the manifests (synthetic draft voices, not Omarito)`);
if (!apply) { console.log('Dry run only. Re-run with --apply to upload.'); process.exit(0); }

const c = createClient(env('OMALINGO_SUPABASE_URL'), env('OMALINGO_SUPABASE_ANON_KEY'), { auth: { persistSession: false } });
const { error } = await c.auth.signInWithPassword({ email: env('OMALINGO_STAFF_EMAIL'), password: env('OMALINGO_STAFF_PASSWORD') });
if (error) { console.error(`Sign-in failed: ${error.message}`); process.exit(1); }
await uploadMedia(c, records);
console.log(`Uploaded and registered ${records.length} files (private bucket).`);
process.exit(0);
