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
  id: string; kind: 'audio'; storage_path: string; locale: string; transcript: string;
  synthetic: boolean; voice: string; status: 'draft'; rights: string; sha256: string; duration_sec: number;
  /** Local file (not sent to the server). */
  file: string; lesson_id: string;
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
      sha256: a.sha256, duration_sec: a.duration_sec, file: join(MEDIA_DIR, a.delivery_path), lesson_id: a.lesson_id,
    }));
}

/** Returns ids whose local file is missing or does not match the manifest checksum. */
export function verifyMediaFiles(records: readonly MediaRecord[]): string[] {
  const bad: string[] = [];
  for (const r of records) {
    try {
      if (createHash('sha256').update(readFileSync(r.file)).digest('hex') !== r.sha256) bad.push(r.id);
    } catch { bad.push(r.id); }
  }
  return bad;
}

/** Server catalogue payload (no local paths). */
export const toCatalogue = (records: readonly MediaRecord[]) =>
  records.map(({ file: _f, lesson_id: _l, ...rest }) => rest);

/** Minimal client surface so tests and the CLI share one upload routine. */
interface StorageClient {
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ error: { message: string } | null }>;
  storage: { from: (b: string) => { upload: (path: string, body: Buffer, o: { contentType: string; upsert: boolean }) =>
    PromiseLike<{ error: { message: string } | null }> } };
}

export async function uploadMedia(c: StorageClient, records: readonly MediaRecord[]): Promise<void> {
  for (const r of records) {
    const { error } = await c.storage.from(MEDIA_BUCKET).upload(r.storage_path, readFileSync(r.file), { contentType: 'audio/mpeg', upsert: true });
    if (error) throw new Error(`${r.id}: ${error.message}`);
  }
  const { error } = await c.rpc('register_media_assets', { p_assets: toCatalogue(records) });
  if (error) throw new Error(`register_media_assets: ${error.message}`);
}
