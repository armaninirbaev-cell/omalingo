import type { ChatTurn } from './providers.ts';

export interface TutorRequest { message: string; language: string; mode: 'explain' | 'lesson'; lessonId: string | null; history: ChatTurn[] }

/** Mirrors aiTutorRequest in packages/domain (kept dependency-free for the Edge runtime). */
export function parseTutorRequest(input: unknown): { ok: true; value: TutorRequest } | { ok: false } {
  if (!input || typeof input !== 'object') return { ok: false };
  const o = input as Record<string, unknown>;
  const message = typeof o.message === 'string' ? o.message.trim() : '';
  const language = typeof o.language === 'string' ? o.language : '';
  const mode = o.mode ?? 'explain';
  const history = o.history ?? [];
  const lessonId = o.lesson_id ?? null;
  if (lessonId !== null && (typeof lessonId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(lessonId))) return { ok: false };
  if (message.length < 1 || message.length > 600) return { ok: false };
  if (!/^[a-z]{2,3}(-[A-Z]{2})?$/.test(language)) return { ok: false };
  if (mode !== 'explain' && mode !== 'lesson') return { ok: false };
  if ((mode === 'lesson') !== (lessonId !== null)) return { ok: false };
  if (!Array.isArray(history) || history.length > 10) return { ok: false };
  const turns: ChatTurn[] = [];
  for (const h of history) {
    if (!h || typeof h !== 'object') return { ok: false };
    const { role, content } = h as Record<string, unknown>;
    if ((role !== 'user' && role !== 'assistant') || typeof content !== 'string' || content.length > 1200) return { ok: false };
    turns.push({ role, content });
  }
  return { ok: true, value: { message, language, mode, lessonId: lessonId as string | null, history: turns } };
}
