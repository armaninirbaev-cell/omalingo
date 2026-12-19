import { colors, spacing } from '@omalingo/design-tokens';
import { useNetInfo } from '@react-native-community/netinfo';
import { onlineManager } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from './AppText';

/** Global offline indicator. Also pauses/resumes React Query so data refetches when the connection returns. */
export function OfflineBanner() {
  const { t } = useTranslation();
  const net = useNetInfo();
  const insets = useSafeAreaInsets();
  // isConnected is null while unknown — only show the banner when we know we're offline.
  const offline = net.isConnected === false || net.isInternetReachable === false;

  useEffect(() => {
    if (net.isConnected === null) return;
    onlineManager.setOnline(!offline);
  }, [offline, net.isConnected]);

  if (!offline) return null;
  return (
    <View
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={{ backgroundColor: colors.warning, paddingTop: insets.top + spacing.xs, paddingBottom: spacing.xs, paddingHorizontal: spacing.lg }}>
      <AppText variant="label" color={colors.text}>⚠ {t('common.offline')}</AppText>
    </View>
  );
}
