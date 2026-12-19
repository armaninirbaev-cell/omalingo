import { describe, expect, it } from 'vitest';
import { colors, contrastRatio, worldColors } from './index';

// Text pairs actually used in the UI must meet WCAG AA (4.5:1 normal text).
const textPairs: Array<[string, string, string]> = [
  ['text on background', colors.text, colors.background],
  ['text on surface', colors.text, colors.surface],
  ['muted on background', colors.textMuted, colors.background],
  ['muted on surface', colors.textMuted, colors.surface],
  ['onPrimary on primary', colors.onPrimary, colors.primary],
  ['accentText on background', colors.accentText, colors.background],
  ['lingo on surface', colors.lingo, colors.surface],
  ['xp on surface', colors.xp, colors.surface],
  ['errorText on surface', colors.errorText, colors.surface],
  ['success on background', colors.success, colors.background],
  ['streak on surface', colors.streak, colors.surface],
  ['text on danger', colors.text, colors.danger],
  ['text on warning', colors.text, colors.warning],
  ['text on surfaceHigh', colors.text, colors.surfaceHigh],
  ['primary on background (links, focus)', colors.primary, colors.background],
  ['accentText on surface', colors.accentText, colors.surface],
];

describe('design tokens contrast (WCAG AA)', () => {
  it.each(textPairs)('%s >= 4.5', (_name, fg, bg) => {
    expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(Object.entries(worldColors))('world %s colour on surface >= 4.5', (_w, c) => {
    expect(contrastRatio(c, colors.surface)).toBeGreaterThanOrEqual(4.5);
  });

  it('computes known ratio black/white = 21', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 1);
  });
});
