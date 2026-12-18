/**
 * OMALINGO design tokens.
 * Status: PROPOSED (spec §13) — not an approved brand book.
 * Dark game aesthetic, cyan/purple accents. Shared by mobile and admin.
 */
export const palette = {
  midnight: '#0B1020',
  midnightRaised: '#121933',
  surface: '#1E293B',
  surfaceHigh: '#273449',
  border: '#334155',
  purple: '#7C3AED',
  purpleSoft: '#A78BFA',
  cyan: '#06B6D4',
  cyanSoft: '#67E8F9',
  gold: '#F59E0B',
  success: '#22C55E',
  error: '#F43F5E',
  white: '#F8FAFC',
  muted: '#94A3B8',
} as const;

export const colors = {
  background: palette.midnight,
  backgroundRaised: palette.midnightRaised,
  surface: palette.surface,
  surfaceHigh: palette.surfaceHigh,
  border: palette.border,
  text: palette.white,
  textMuted: palette.muted,
  primary: palette.purple,
  onPrimary: palette.white,
  accent: palette.cyan,
  accentText: palette.cyanSoft,
  xp: palette.purpleSoft,
  lingo: palette.gold,
  streak: '#FB923C',
  success: palette.success,
  error: palette.error,
  errorText: '#FDA4AF',
  focus: palette.cyanSoft,
} as const;

export const spacing = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 48 } as const;
export const radius = { sm: 8, md: 12, lg: 16, xl: 24, pill: 999 } as const;

export const typography = {
  display: { fontSize: 32, lineHeight: 40, fontWeight: '800' },
  title: { fontSize: 24, lineHeight: 32, fontWeight: '700' },
  heading: { fontSize: 18, lineHeight: 26, fontWeight: '700' },
  body: { fontSize: 16, lineHeight: 24, fontWeight: '400' },
  label: { fontSize: 14, lineHeight: 20, fontWeight: '600' },
  caption: { fontSize: 12, lineHeight: 16, fontWeight: '500' },
} as const;

/** Minimum touch target (Apple HIG 44pt, Material 48dp → use 48). */
export const minTouchTarget = 48;

export const worldColors: Record<string, string> = {
  NOVA: '#06B6D4',
  LEXORA: '#8B5CF6',
  SONARA: '#3B82F6',
  VERBIA: '#10B981',
  DIALOGA: '#EC4899',
  VIVORA: '#F59E0B',
  FLUENTA: '#14B8A6',
  OMNIA: '#EAB308',
};

// ---------------------------------------------------------------- a11y utils
function channel(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m || !m[1]) throw new Error(`Invalid hex color: ${hex}`);
  const n = parseInt(m[1], 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

/** WCAG 2.x contrast ratio between two colors. */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}
