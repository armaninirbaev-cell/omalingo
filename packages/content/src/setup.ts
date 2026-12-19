/**
 * Prepares the FIRST STEPS tester course on a Supabase project, as the signed-in staff member (admin/owner):
 *   1) validate + import all 20 lessons and the 5 tests as drafts (idempotent: unchanged items are skipped),
 *   2) upload the chosen lessons' synthetic draft audio/video to the private bucket,
 *   3) publish ONLY the chosen lessons inside the tester-only course (refuses a course open to everyone),
 *   4) mark the given account as a tester.
 * Used by the CLI (scripts/first-steps-test.sh) and by the admin page "FIRST STEPS: тестовый курс".
 */
import type { SupabaseClient } from '@supabase/supabase-js';

import { checkAssessment, loadAssessments } from './assessments.ts';
import { loadAudioRecords, loadCinemaRecords, uploadMedia, verifyMediaFiles } from './media.ts';
import { checkBundle, loadLessonBundles } from './validate.ts';

export const DEFAULT_TEST_LESSONS = ['EN-PREA1-M02-L09', 'EN-PREA1-M02-L10'] as const;

export interface SetupReport { lessons: number; tests: number; media: number; published: string[]; tester: string }

export async function prepareTestCourse(
  c: SupabaseClient,
  opts: { lessonIds?: readonly string[]; testerEmail: string; log?: (line: string) => void },
): Promise<SetupReport> {
  const log = opts.log ?? (() => undefined);
  const lessonIds = opts.lessonIds?.length ? opts.lessonIds : DEFAULT_TEST_LESSONS;
  const rpc = async <T>(fn: string, args: Record<string, unknown>): Promise<T> => {
    const { data, error } = await c.rpc(fn, args);
    if (error) throw new Error(`${fn}: ${error.message}`);
    return data as T;
  };

  const bundles = loadLessonBundles() as Array<{ lesson: { id: string } }>;
  const bad = bundles.map(checkBundle).filter((x) => !x.ok);
  if (bad.length) throw new Error(`${bad[0]!.id}: ${bad[0]!.errors[0]}`);
  for (const id of lessonIds) if (!bundles.some((b) => b.lesson.id === id)) throw new Error(`Unknown lesson ${id}`);
  const tests = loadAssessments();
  const badTests = tests.map(checkAssessment).filter((t) => !t.ok);
  if (badTests.length) throw new Error(`${badTests[0]!.id}: ${badTests[0]!.errors[0]}`);
  const media = [...loadAudioRecords(lessonIds), ...loadCinemaRecords(lessonIds)];
  const badMedia = verifyMediaFiles(media);
  if (badMedia.length) throw new Error(`media files changed or missing: ${badMedia.join(', ')}`);

  log('1/4 Import (drafts)…');
  for (const b of bundles) {
    const r = await rpc<{ lesson: string; outcome: string; reason?: string }>('import_canonical_lesson', { p_bundle: b, p_dry_run: false });
    log(`   ${r.outcome === 'conflict' ? '!' : '•'} ${r.lesson}: ${r.outcome}${r.reason ? ` — ${r.reason}` : ''}`);
  }
  for (const t of tests) {
    const r = await rpc<{ assessment: string; outcome: string }>('import_assessment', { p_test: t, p_dry_run: false });
    log(`   • ${r.assessment}: ${r.outcome} (draft test: tester mode only)`);
  }

  log(`2/4 Media for ${lessonIds.join(', ')} → private bucket…`);
  await uploadMedia(c, media);
  log(`   ${media.length} files (synthetic draft voices, not Omar)`);

  for (const lessonId of lessonIds) {
    log(`3/4 Publish ${lessonId} in the tester-only course…`);
    const { data: lesson, error: le } = await c.from('lessons').select('id, level_id, levels(course_id, status)').eq('external_id', lessonId).single();
    if (le || !lesson) throw new Error(`lesson lookup: ${le?.message}`);
    const level = lesson.levels as unknown as { course_id: string; status: string };
    const { data: course } = await c.from('courses').select('status, audience').eq('id', level.course_id).single();
    if (course?.audience !== 'testers') throw new Error('Refusing: the FIRST STEPS course must be tester-only');
    const { data: draft } = await c.from('lesson_versions').select('id, status').eq('lesson_id', lesson.id).in('status', ['draft', 'review'])
      .order('version', { ascending: false }).limit(1).maybeSingle();
    if (draft) {
      if (draft.status === 'draft') await rpc('submit_for_review', { p_version_id: draft.id });
      await rpc('publish_lesson_version', { p_version_id: draft.id });
    }
    if (level.status !== 'published') await rpc('set_level_status', { p_level_id: lesson.level_id, p_status: 'published' });
    if (course.status !== 'published') await rpc('set_course_status', { p_course_id: level.course_id, p_status: 'published' });
  }

  log('4/4 Tester access…');
  await rpc('set_tester', { p_email: opts.testerEmail, p_enabled: true });
  return { lessons: bundles.length, tests: tests.length, media: media.length, published: [...lessonIds], tester: opts.testerEmail };
}
