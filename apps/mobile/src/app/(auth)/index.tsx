import { colors, spacing } from '@omalingo/design-tokens';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { AppText } from '@/ui/AppText';
import { Button } from '@/ui/Button';
import { Leopard } from '@/ui/Leopard';
import { Screen } from '@/ui/Screen';
import { SessionNotice } from '@/ui/SessionNotice';

export default function Welcome() {
  const { t } = useTranslation();
  return (
    <Screen
      footer={
        <>
          <Button title={t('auth.signUp')} onPress={() => router.push('/sign-up')} />
          <Button kind="secondary" title={t('auth.signIn')} onPress={() => router.push('/sign-in')} />
        </>
      }>
      <SessionNotice />
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', gap: spacing.xl }}>
        <AppText variant="display" accessibilityRole="header">{t('auth.welcomeTitle')}</AppText>
        <AppText variant="heading" color={colors.accentText}>{t('auth.welcomeTagline')}</AppText>
        <Leopard stage="CUB" name="" size="sm" />
        <AppText style={{ textAlign: 'center' }} color={colors.textMuted}>{t('auth.welcomeBody')}</AppText>
      </View>
    </Screen>
  );
}
