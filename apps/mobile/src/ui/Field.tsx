import { colors, minTouchTarget, radius, spacing } from '@omalingo/design-tokens';
import { StyleSheet, TextInput, type TextInputProps, View } from 'react-native';

import { AppText } from './AppText';

export function Field({ label, error, hint, ...rest }: TextInputProps & { label: string; error?: string | null; hint?: string }) {
  return (
    <View style={styles.wrap}>
      <AppText variant="label" color={colors.textMuted}>{label}</AppText>
      <TextInput
        accessibilityLabel={label}
        accessibilityHint={hint}
        placeholderTextColor={colors.textMuted}
        style={[styles.input, error ? styles.inputError : null]}
        {...rest}
      />
      {error ? <AppText variant="caption" color={colors.errorText} accessibilityRole="alert">{error}</AppText>
        : hint ? <AppText variant="caption" color={colors.textMuted}>{hint}</AppText> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.xs },
  input: {
    minHeight: minTouchTarget, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border,
    backgroundColor: colors.surface, color: colors.text, paddingHorizontal: spacing.md, fontSize: 16,
  },
  inputError: { borderColor: colors.error },
});
