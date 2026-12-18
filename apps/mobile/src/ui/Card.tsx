import { colors, radius, spacing } from '@omalingo/design-tokens';
import { View, type ViewProps } from 'react-native';

export function Card({ style, ...rest }: ViewProps) {
  return (
    <View
      style={[{ backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.lg, borderWidth: 1, borderColor: colors.border, gap: spacing.sm }, style]}
      {...rest}
    />
  );
}
