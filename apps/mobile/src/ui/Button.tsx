import { colors, minTouchTarget, radius, spacing } from '@omalingo/design-tokens';
import { ActivityIndicator, Pressable, type PressableProps, StyleSheet, type ViewStyle } from 'react-native';

import { AppText } from './AppText';

type Kind = 'primary' | 'secondary' | 'ghost' | 'danger';

export function Button({
  title, kind = 'primary', loading = false, disabled, style, ...rest
}: Omit<PressableProps, 'style' | 'children'> & { title: string; kind?: Kind; loading?: boolean; style?: ViewStyle }) {
  const isDisabled = disabled || loading;
  const bg = kind === 'primary' ? colors.primary : kind === 'danger' ? colors.danger : kind === 'secondary' ? colors.surfaceHigh : 'transparent';
  const fg = kind === 'primary' ? colors.onPrimary : kind === 'ghost' ? colors.accentText : colors.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!isDisabled, busy: loading }}
      accessibilityLabel={title}
      disabled={isDisabled}
      style={({ pressed }) => [
        styles.base,
        { backgroundColor: bg, opacity: isDisabled ? 0.5 : pressed ? 0.85 : 1 },
        kind === 'secondary' && styles.outlined,
        style,
      ]}
      {...rest}>
      {loading ? <ActivityIndicator color={fg} /> : <AppText variant="label" color={fg} style={styles.text}>{title}</AppText>}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: minTouchTarget, borderRadius: radius.lg, paddingHorizontal: spacing.xl,
    alignItems: 'center', justifyContent: 'center',
  },
  outlined: { borderWidth: 1, borderColor: colors.border },
  text: { fontSize: 16, textAlign: 'center' },
});
