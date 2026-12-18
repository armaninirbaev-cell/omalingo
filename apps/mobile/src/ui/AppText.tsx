import { colors, typography } from '@omalingo/design-tokens';
import { Text, type TextProps, type TextStyle } from 'react-native';

type Variant = keyof typeof typography;

export function AppText({ variant = 'body', color, style, ...rest }: TextProps & { variant?: Variant; color?: string }) {
  const t = typography[variant];
  const base: TextStyle = {
    fontSize: t.fontSize,
    lineHeight: t.lineHeight,
    fontWeight: t.fontWeight as TextStyle['fontWeight'],
    color: color ?? colors.text,
  };
  // allowFontScaling stays on (default) for accessibility; maxFontSizeMultiplier keeps layouts usable.
  return <Text maxFontSizeMultiplier={1.8} style={[base, style]} {...rest} />;
}
