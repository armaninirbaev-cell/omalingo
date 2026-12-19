/**
 * FIRST STEPS media (synthetic draft audio for now) → private Storage bucket `lesson-media` + server catalogue.
 * The manifest stays server-side: `transcript` is the spoken text and is the answer for listening tasks.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { CONTENT_DIR } from './validate.ts';

export const MEDIA_DIR = join(CONTENT_DIR, 'media');
export const MEDIA_BUCKET = 'lesson-media';

export interface MediaRecord {
  id: string; kind: 'audio' | 'video' | 'image' | 'subtitle'; storage_path: string; locale: string | null; transcript: string | null;
  synthetic: boolean; voice: string | null; status: 'draft'; rights: string; sha256: string | null; duration_sec: number | null;
  lesson_external_id: string; video_external_id: string | null;
  /** Local file and upload type (not sent to the catalogue). */
  file: string; content_type: string;
}

interface ManifestAsset {
  asset_id: string; kind: string; lesson_id: string; content: string; delivery_path: string; locale: string;
  voice: string; rights: string; sha256: string; duration_sec: number;
}

export function loadAudioRecords(lessonIds?: readonly string[]): MediaRecord[] {
  const manifest = JSON.parse(readFileSync(join(MEDIA_DIR, 'audio_manifest.json'), 'utf8')) as { assets: ManifestAsset[] };
  return manifest.assets
    .filter((a) => a.kind === 'audio' && (!lessonIds || lessonIds.includes(a.lesson_id)))
    .map((a) => ({
      id: a.asset_id, kind: 'audio', storage_path: `first-steps/v1/${a.delivery_path}`, locale: a.locale,
      transcript: a.content, synthetic: true, voice: a.voice, status: 'draft', rights: a.rights,
      sha256: a.sha256, duration_sec: a.duration_sec, lesson_external_id: a.lesson_id, video_external_id: null,
      file: join(MEDIA_DIR, a.delivery_path), content_type: 'audio/mpeg',
    }));
}

interface VisualAsset { asset_id: string; kind: string; lesson_id: string; file: string; rights: string; sha256: string }

/** Visual Kit 1.0: images for Guess the Picture (draft, rights pending review). No words on the pictures; paths hold ids only. */
export function loadImageRecords(lessonIds?: readonly string[]): MediaRecord[] {
  const manifest = JSON.parse(readFileSync(join(MEDIA_DIR, 'visual', 'visual_manifest.json'), 'utf8')) as { assets: VisualAsset[] };
  return manifest.assets
    .filter((a) => a.kind === 'image' && (!lessonIds || lessonIds.includes(a.lesson_id)))
    .map((a) => ({
      id: a.asset_id, kind: 'image', storage_path: `first-steps/v1/${a.file}`, locale: null, transcript: null,
      synthetic: false, voice: null, status: 'draft', rights: a.rights, sha256: a.sha256, duration_sec: null,
      lesson_external_id: a.lesson_id, video_external_id: null, file: join(MEDIA_DIR, a.file), content_type: 'image/webp',
    }));
}

interface CinemaAsset {
  asset_id: string; kind: string; lesson_id: string; delivery_path: string; cover_path: string; sha256: string; duration_sec: number;
  rights: string; audio: string; subtitles: Array<{ locale: string; path: string }>;
}

/** The 4 animatics (synthetic voices, draft) with cover and EN/RU/KK subtitles, per canonical lesson. */
export function loadCinemaRecords(lessonIds?: readonly string[]): MediaRecord[] {
  const dir = join(MEDIA_DIR, 'cinema');
  const manifest = JSON.parse(readFileSync(join(dir, 'cinema_manifest.json'), 'utf8')) as { assets: CinemaAsset[] };
  const out: MediaRecord[] = [];
  for (const v of manifest.assets.filter((a) => a.kind === 'video' && (!lessonIds || lessonIds.includes(a.lesson_id)))) {
    const common = { synthetic: true, status: 'draft' as const, rights: v.rights, lesson_external_id: v.lesson_id, video_external_id: v.asset_id };
    out.push({ ...common, id: v.asset_id, kind: 'video', storage_path: `first-steps/v1/cinema/${v.delivery_path}`, locale: 'en',
      transcript: null, voice: 'CMU Flite (synthetic, not Omarito)', sha256: v.sha256, duration_sec: v.duration_sec,
      file: join(dir, v.delivery_path), content_type: 'video/mp4' });
    out.push({ ...common, id: `${v.asset_id}-COVER`, kind: 'image', storage_path: `first-steps/v1/cinema/${v.cover_path}`, locale: null,
      transcript: null, voice: null, sha256: null, duration_sec: null, file: join(dir, v.cover_path), content_type: 'image/webp' });
    for (const sub of v.subtitles) {
      const file = join(CONTENT_DIR, sub.path);
      out.push({ ...common, id: `${v.asset_id}-VTT-${sub.locale.toUpperCase()}`, kind: 'subtitle', locale: sub.locale,
        storage_path: `first-steps/v1/${sub.path}`, transcript: null, voice: null, sha256: sha(file), duration_sec: null,
        file, content_type: 'text/vtt' });
    }
  }
  return out;
}

const sha = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');

/** Returns ids whose local file is missing or does not match the manifest checksum. */
export function verifyMediaFiles(records: readonly MediaRecord[]): string[] {
  const bad: string[] = [];
  for (const r of records) {
    try {
      const actual = sha(r.file);
      if (r.sha256 && actual !== r.sha256) bad.push(r.id);
    } catch { bad.push(r.id); }
  }
  return bad;
}

/** Server catalogue payload (no local paths). */
export const toCatalogue = (records: readonly MediaRecord[]) =>
  records.map(({ file: _f, content_type: _c, ...rest }) => rest);

/** Minimal client surface so tests and the CLI share one upload routine. */
interface StorageClient {
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ error: { message: string } | null }>;
  storage: { from: (b: string) => { upload: (path: string, body: Buffer, o: { contentType: string; upsert: boolean }) =>
    PromiseLike<{ error: { message: string } | null }> } };
}

export async function uploadMedia(c: StorageClient, records: readonly MediaRecord[]): Promise<void> {
  // A few uploads at a time: all 20 lessons are ~160 files, one by one is slow over the internet.
  const queue = [...records];
  const worker = async () => {
    for (let r = queue.shift(); r; r = queue.shift()) {
      const { error } = await c.storage.from(MEDIA_BUCKET).upload(r.storage_path, readFileSync(r.file), { contentType: r.content_type, upsert: true });
      if (error) throw new Error(`${r.id}: ${error.message}`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, records.length) }, worker));
  const { error } = await c.rpc('register_media_assets', { p_assets: toCatalogue(records) });
  if (error) throw new Error(`register_media_assets: ${error.message}`);
}
