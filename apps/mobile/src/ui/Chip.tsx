import { colors, minTouchTarget, radius, spacing } from '@omalingo/design-tokens';
import { Pressable, StyleSheet } from 'react-native';

import { AppText } from './AppText';

/** Selectable option. Selection is shown by border, background AND a check mark (not colour alone). */
export function Chip({ label, selected, onPress, disabled, sublabel }: { label: string; selected: boolean; onPress: () => void; disabled?: boolean; sublabel?: string }) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected, checked: selected, disabled: !!disabled }}
      // aria-* mirrors the state for react-native-web (screen readers in the browser build).
      aria-checked={selected}
      aria-disabled={!!disabled}
      accessibilityLabel={sublabel ? `${label}, ${sublabel}` : label}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [styles.base, selected && styles.selected, disabled && styles.disabled, pressed && { opacity: 0.85 }]}>
      <AppText variant="body" style={styles.label}>{selected ? '✓ ' : ''}{label}</AppText>
      {sublabel ? <AppText variant="caption" color={colors.textMuted}>{sublabel}</AppText> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: minTouchTarget, borderRadius: radius.md, borderWidth: 2, borderColor: colors.border,
    backgroundColor: colors.surface, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, justifyContent: 'center',
  },
  selected: { borderColor: colors.accent, backgroundColor: colors.surfaceHigh },
  disabled: { opacity: 0.5 },
  label: { fontWeight: '600' },
});
