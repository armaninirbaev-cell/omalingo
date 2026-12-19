import { colors, spacing } from '@omalingo/design-tokens';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { UI_LOCALES } from '@/i18n';
import { api } from '@/lib/api';
import { deviceTimeZone } from '@/lib/device';
import { useHome } from '@/lib/queries';
import { signOutByUser } from '@/lib/session';
import { hasVoiceConsent, setVoiceConsent } from '@/lib/speechRecognition';
import { useAuth } from '@/providers/AuthProvider';
import { AppText } from '@/ui/AppText';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { Chip } from '@/ui/Chip';
import { Field } from '@/ui/Field';
import { Screen } from '@/ui/Screen';
import { ErrorView, InlineError, LoadingView } from '@/ui/StatusView';

const UI_LOCALE_NAMES: Record<(typeof UI_LOCALES)[number], string> = { ru: 'Русский', en: 'English' };

export default function Settings() {
  const { t, i18n } = useTranslation();
  const { session } = useAuth();
  const qc = useQueryClient();
  const home = useHome();
  const [name, setName] = useState<string | null>(null);
  const [hero, setHero] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [showDelete, setShowDelete] = useState(false);

  if (home.isLoading) return <Screen><LoadingView /></Screen>;
  if (home.isError || !home.data || !session) return <Screen><ErrorView error={home.error} onRetry={() => home.refetch()} /></Screen>;
  const h = home.data;
  const uid = session.user.id;
  const deviceTz = deviceTimeZone();

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key); setError(null); setSaved(false);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: ['home'] });
      setSaved(true);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Screen>
      <AppText variant="title" accessibilityRole="header">{t('settings.title')}</AppText>

      <Card>
        <AppText variant="heading">{t('settings.account')}</AppText>
        <AppText color={colors.textMuted}>{session.user.email}</AppText>
        <Field label={t('settings.displayName')} value={name ?? h.profile.display_name ?? ''} onChangeText={setName} maxLength={40} />
        <Field label={t('settings.heroName')} value={hero ?? h.avatar.name} onChangeText={setHero} maxLength={24} />
        <Button title={t('common.save')} loading={busy === 'profile'} onPress={() => run('profile', async () => {
          if (name !== null && name.trim()) await api.updateProfile({ display_name: name.trim() }, uid);
          if (hero !== null && hero.trim()) await api.renameHero(hero.trim(), uid);
        })} />
      </Card>

      <Card>
        <AppText variant="heading">{t('settings.interfaceLanguage')}</AppText>
        <View accessibilityRole="radiogroup" style={{ gap: spacing.sm }}>
          {UI_LOCALES.map((loc) => (
            <Chip key={loc} label={UI_LOCALE_NAMES[loc]} selected={i18n.language === loc} onPress={() => run('locale', async () => {
              await api.updateProfile({ ui_locale: loc }, uid);
              await i18n.changeLanguage(loc);
            })} />
          ))}
        </View>
      </Card>

      <Card>
        <AppText variant="heading">{t('settings.timezone')}</AppText>
        <AppText color={colors.textMuted}>{h.profile.timezone}</AppText>
        {deviceTz !== h.profile.timezone ? (
          <Button kind="secondary" title={t('settings.useDeviceTz', { tz: deviceTz })} loading={busy === 'tz'}
            onPress={() => run('tz', () => api.updateProfile({ timezone: deviceTz }, uid))} />
        ) : null}
      </Card>

      {saved ? <AppText color={colors.success} accessibilityRole="alert">✓ {t('common.saved')}</AppText> : null}
      <InlineError error={error} />

      <Card>
        <AppText variant="heading">{t('settings.privacy')}</AppText>
        <AppText color={colors.textMuted}>{t('settings.privacyBody')}</AppText>
        <VoiceConsentRow />
      </Card>

      <Button kind="secondary" title={t('auth.signOut')} onPress={() => { qc.clear(); void signOutByUser(); }} />

      <Card style={{ borderColor: colors.error }}>
        {!showDelete ? (
          <Button kind="danger" title={t('settings.deleteAccount')} onPress={() => setShowDelete(true)} />
        ) : (
          <View style={{ gap: spacing.md }}>
            <AppText variant="heading">{t('settings.deleteTitle')}</AppText>
            <AppText color={colors.textMuted}>{t('settings.deleteBody')}</AppText>
            <Field label="DELETE" value={confirmText} onChangeText={setConfirmText} autoCapitalize="characters" />
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <Button kind="secondary" title={t('common.cancel')} onPress={() => { setShowDelete(false); setConfirmText(''); }} style={{ flex: 1 }} />
              <Button kind="danger" title={t('settings.deleteConfirm')} disabled={confirmText !== 'DELETE'} loading={busy === 'delete'} style={{ flex: 1 }}
                onPress={async () => {
                  setBusy('delete'); setError(null);
                  try {
                    await api.deleteAccount();
                    qc.clear();
                    await signOutByUser('local');
                  } catch (e) {
                    setError(e);
                    setBusy(null);
                  }
                }} />
            </View>
          </View>
        )}
      </Card>
    </Screen>
  );
}

/** Audio consent can be withdrawn at any time; the app then asks again before the next speaking exercise. */
function VoiceConsentRow() {
  const { t } = useTranslation();
  const [state, setState] = useState<'unknown' | 'granted' | 'none' | 'revoked'>('unknown');
  useEffect(() => { void hasVoiceConsent().then((g) => setState(g ? 'granted' : 'none')); }, []);
  if (state === 'revoked') return <AppText accessibilityLiveRegion="polite">{t('settings.voiceConsentRevoked')}</AppText>;
  if (state !== 'granted') return null;
  return (
    <View style={{ gap: spacing.sm }}>
      <AppText>{t('settings.voiceConsent')}</AppText>
      <Button kind="secondary" title={t('settings.voiceConsentRevoke')} onPress={async () => { await setVoiceConsent(false); setState('revoked'); }} />
    </View>
  );
}
