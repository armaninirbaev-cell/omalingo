import { colors } from '@omalingo/design-tokens';
import { useTranslation } from 'react-i18next';

import { useSessionExpiredNotice } from '@/lib/session';

import { AppText } from './AppText';
import { Card } from './Card';

/** One-time notice after a sign-out the user did not ask for (expired / revoked session, deleted account). */
export function SessionNotice() {
  const { t } = useTranslation();
  const visible = useSessionExpiredNotice();
  if (!visible) return null;
  return (
    <Card style={{ borderColor: colors.accent }}>
      <AppText accessibilityRole="alert" accessibilityLiveRegion="polite">{t('auth.sessionExpired')}</AppText>
    </Card>
  );
}
