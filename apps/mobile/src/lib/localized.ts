import type { LessonStyle } from '@omalingo/domain';

/** Text from FIRST STEPS content: either a plain (English) string or {ru, kk[, en]}. */
export type Loc = string | { ru?: string; kk?: string; en?: string } | null | undefined;

/** Interface-language text: kk → kk (fallback ru); ru/en → ru (instructions exist only in ru/kk). */
export function pick(text: Loc, uiLocale: string): string {
  if (text == null) return '';
  if (typeof text === 'string') return text;
  if (uiLocale.startsWith('kk')) return text.kk || text.ru || text.en || '';
  return text.ru || text.kk || text.en || '';
}

/** English (target language) form of a vocabulary/grammar item. */
export const en = (text: Loc): string => (text && typeof text === 'object' ? text.en ?? '' : text ?? '');

type StyleLine = 'opening' | 'correct' | 'retry' | 'complete';
type Styles = readonly ({ id: LessonStyle } & Record<StyleLine, Loc>)[] | undefined;

/** A line in the learner's lesson style (Classic / Fun / Focus); null when the lesson has no style lines. */
export function styleLine(styles: Styles, style: LessonStyle | undefined, line: StyleLine, uiLocale: string): string | null {
  const s = styles?.find((x) => x.id === (style ?? 'classic')) ?? styles?.[0];
  const v = s ? pick(s[line], uiLocale) : '';
  return v || null;
}
