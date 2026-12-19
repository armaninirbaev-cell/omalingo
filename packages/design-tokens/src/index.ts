/**
 * OMALINGO design tokens.
 * Palette of the Master Integration Package UI Kit 1.0 (owner decision D36, 19.12.2026):
 * navy #0F172A base, yellow #FFD400 primary, blue #3B82F6 accent, Playful Premium 2D.
 * Softer tints are used only where text needs WCAG AA contrast on dark surfaces. Shared by mobile and admin.
 */
export const palette = {
  navy: '#0F172A',
  navyRaised: '#16213A',
  surface: '#1E293B',
  surfaceHigh: '#273449',
  border: '#334155',
  yellow: '#FFD400',
  blue: '#3B82F6',
  blueSoft: '#60A5FA',
  purple: '#A855F7',
  purpleSoft: '#C084FC',
  red: '#FF5353',
  redSoft: '#FCA5A5',
  redDeep: '#9F1239',
  green: '#22C55E',
  cream: '#FFF7E6',
  lightBlue: '#EEF2FF',
  gray: '#94A3B8',
  orange: '#FB923C',
  warningDeep: '#7C2D12',
} as const;

export const colors = {
  background: palette.navy,
  backgroundRaised: palette.navyRaised,
  surface: palette.surface,
  surfaceHigh: palette.surfaceHigh,
  border: palette.border,
  text: palette.lightBlue,
  textMuted: palette.gray,
  primary: palette.yellow,
  onPrimary: palette.navy,
  accent: palette.blue,
  accentText: palette.blueSoft,
  xp: palette.purpleSoft,
  lingo: palette.yellow,
  streak: palette.orange,
  success: palette.green,
  error: palette.red,
  errorText: palette.redSoft,
  danger: palette.redDeep,
  warning: palette.warningDeep,
  focus: palette.yellow,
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

/** World accent colours; also used as heading text on surfaces, so each meets WCAG AA there. */
export const worldColors: Record<string, string> = {
  NOVA: '#FFD400',
  LEXORA: '#C084FC',
  SONARA: '#60A5FA',
  VERBIA: '#34D399',
  DIALOGA: '#F472B6',
  VIVORA: '#FB923C',
  FLUENTA: '#2DD4BF',
  OMNIA: '#FDE68A',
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
