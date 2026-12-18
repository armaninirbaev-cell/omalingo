import { LEARNING_GOALS, type LearningGoal } from '@omalingo/domain';
import { colors, spacing } from '@omalingo/design-tokens';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { deviceUiLocale } from '@/i18n';
import { api } from '@/lib/api';
import { deviceTimeZone } from '@/lib/device';
import { qk } from '@/lib/queries';
import { AppText } from '@/ui/AppText';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { Chip } from '@/ui/Chip';
import { Field } from '@/ui/Field';
import { Leopard } from '@/ui/Leopard';
import { ProgressBar } from '@/ui/ProgressBar';
import { Screen } from '@/ui/Screen';
import { ErrorView, InlineError, LoadingView } from '@/ui/StatusView';

const TOTAL = 4;

export default function Onboarding() {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const langs = useQuery({ queryKey: qk.languages, queryFn: api.languages });
  const [step, setStep] = useState(1);
  const [language, setLanguage] = useState<string | null>(null);
  const [goal, setGoal] = useState<LearningGoal | null>(null);
  const [displayName, setDisplayName] = useState('');
  const [heroName, setHeroName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const finish = async () => {
    if (!language) return;
    setBusy(true); setError(null);
    try {
      await api.completeOnboarding({
        language, displayName: displayName.trim(), avatarName: heroName.trim() || 'Barsik',
        timezone: deviceTimeZone(), goal, uiLocale: i18n.language || deviceUiLocale(),
      });
      await qc.invalidateQueries({ queryKey: ['home'] });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const canNext = step === 1 ? !!language : step === 2 ? !!goal : true;

  const footer = (
    <View style={{ flexDirection: 'row', gap: spacing.sm }}>
      {step > 1 ? <Button kind="secondary" title={t('common.back')} onPress={() => setStep((s) => s - 1)} style={{ flex: 1 }} /> : null}
      {step < TOTAL
        ? <Button title={t('common.continue')} disabled={!canNext} onPress={() => setStep((s) => s + 1)} style={{ flex: 2 }} />
        : <Button title={t('onboarding.finish')} loading={busy} onPress={finish} style={{ flex: 2 }} />}
    </View>
  );

  return (
    <Screen footer={footer}>
      <AppText variant="caption" color={colors.textMuted}>{t('onboarding.step', { n: step, total: TOTAL })}</AppText>
      <ProgressBar value={step} max={TOTAL} label={t('onboarding.step', { n: step, total: TOTAL })} />

      {step === 1 ? (
        <View style={{ gap: spacing.md }}>
          <AppText variant="title" accessibilityRole="header">{t('onboarding.languageTitle')}</AppText>
          {langs.isLoading ? <LoadingView /> : langs.isError ? <ErrorView error={langs.error} onRetry={() => langs.refetch()} /> : (
            <View accessibilityRole="radiogroup" style={{ gap: spacing.sm }}>
              {langs.data?.filter((l) => l.status !== 'hidden').map((l) => (
                <Chip
                  key={l.code} label={l.name_native} selected={language === l.code}
                  disabled={l.status !== 'available'} sublabel={l.status !== 'available' ? t('onboarding.comingSoon') : undefined}
                  onPress={() => setLanguage(l.code)}
                />
              ))}
            </View>
          )}
        </View>
      ) : null}

      {step === 2 ? (
        <View style={{ gap: spacing.md }}>
          <AppText variant="title" accessibilityRole="header">{t('onboarding.goalTitle')}</AppText>
          <View accessibilityRole="radiogroup" style={{ gap: spacing.sm }}>
            {LEARNING_GOALS.map((g) => (
              <Chip key={g} label={t(`onboarding.goals.${g}`)} selected={goal === g} onPress={() => setGoal(g)} />
            ))}
          </View>
        </View>
      ) : null}

      {step === 3 ? (
        <View style={{ gap: spacing.md }}>
          <AppText variant="title" accessibilityRole="header">{t('onboarding.levelTitle')}</AppText>
          <Card>
            <AppText variant="heading">✓ {t('onboarding.startZero')}</AppText>
            <AppText color={colors.textMuted}>{t('onboarding.startZeroBody')}</AppText>
          </Card>
          <AppText variant="caption" color={colors.textMuted}>{t('onboarding.placementNote')}</AppText>
        </View>
      ) : null}

      {step === 4 ? (
        <View style={{ gap: spacing.lg }}>
          <AppText variant="title" accessibilityRole="header">{t('onboarding.heroTitle')}</AppText>
          <Leopard stage="CUB" name={heroName.trim() || 'Barsik'} />
          <AppText color={colors.textMuted}>{t('onboarding.heroBody')}</AppText>
          <Field label={t('onboarding.heroName')} value={heroName} onChangeText={setHeroName} maxLength={24} placeholder="Barsik" />
          <Field label={t('onboarding.yourName')} value={displayName} onChangeText={setDisplayName} maxLength={40} autoComplete="given-name" />
          <InlineError error={error} />
        </View>
      ) : null}
    </Screen>
  );
}
