/** Minimal WebVTT reader for the FIRST STEPS subtitle tracks (we draw captions ourselves: same on iOS, Android, web). */
export interface Cue { start: number; end: number; text: string }

const time = (s: string): number => {
  const parts = s.trim().split(':').map(Number);
  return parts.reduce((acc, p) => acc * 60 + p, 0);
};

export function parseVtt(src: string): Cue[] {
  const cues: Cue[] = [];
  for (const block of src.replace(/\r/g, '').split(/\n{2,}/)) {
    const lines = block.split('\n').filter((l) => l.trim() !== '');
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i === -1) continue;
    const [a, b] = lines[i]!.split('-->');
    const text = lines.slice(i + 1).join('\n').replace(/<[^>]+>/g, '').trim();
    if (a && b && text) cues.push({ start: time(a), end: time(b.trim().split(/\s+/)[0] ?? ''), text });
  }
  return cues;
}

export const cueAt = (cues: readonly Cue[], seconds: number): Cue | null =>
  cues.find((c) => seconds >= c.start && seconds < c.end) ?? null;
