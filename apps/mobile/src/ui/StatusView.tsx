import { colors, spacing } from '@omalingo/design-tokens';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { errorKey } from '@/lib/errors';

import { AppText } from './AppText';
import { Button } from './Button';

export function LoadingView({ label }: { label?: string }) {
  const { t } = useTranslation();
  return (
    <View style={styles.center} accessibilityRole="progressbar" accessibilityLabel={label ?? t('common.loading')}>
      <ActivityIndicator color={colors.accent} size="large" />
      <AppText color={colors.textMuted}>{label ?? t('common.loading')}</AppText>
    </View>
  );
}

export function ErrorView({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { t } = useTranslation();
  return (
    <View style={styles.center} accessibilityRole="alert">
      <AppText variant="heading" style={styles.text}>{t(errorKey(error))}</AppText>
      {onRetry ? <Button title={t('common.retry')} kind="secondary" onPress={onRetry} /> : null}
    </View>
  );
}

export function InlineError({ error }: { error: unknown }) {
  const { t } = useTranslation();
  if (!error) return null;
  return <AppText accessibilityRole="alert" color={colors.errorText}>{typeof error === 'string' ? error : t(errorKey(error))}</AppText>;
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.lg, padding: spacing.xl, minHeight: 240 },
  text: { textAlign: 'center' },
});
