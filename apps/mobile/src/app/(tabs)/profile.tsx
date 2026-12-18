import { HERO_STATS, nextStageRequirements, type EvolutionRule } from '@omalingo/domain';
import { colors, spacing } from '@omalingo/design-tokens';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { api } from '@/lib/api';
import { qk, useHome } from '@/lib/queries';
import { useAuth } from '@/providers/AuthProvider';
import { AppText } from '@/ui/AppText';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { CurrencyBar } from '@/ui/CurrencyBar';
import { Leopard } from '@/ui/Leopard';
import { ProgressBar } from '@/ui/ProgressBar';
import { Screen } from '@/ui/Screen';
import { ErrorView, LoadingView } from '@/ui/StatusView';

export default function Profile() {
  const { t } = useTranslation();
  const { session } = useAuth();
  const home = useHome();
  const rules = useQuery({ queryKey: qk.evolution, queryFn: api.evolutionRules });
  const lessons = useQuery({ queryKey: qk.lessonsCount(session?.user.id), queryFn: api.lessonsCompletedCount });

  if (home.isLoading) return <Screen><LoadingView /></Screen>;
  if (home.isError || !home.data) return <Screen><ErrorView error={home.error} onRetry={() => home.refetch()} /></Screen>;
  const h = home.data;
  const next = rules.data && lessons.data != null
    ? nextStageRequirements(h.avatar.stage, rules.data as EvolutionRule[], {
        xp: h.wallet.xp, lessonsCompleted: lessons.data, longestStreak: h.streak.longest,
        activeLanguages: h.languages.filter((l) => l.xp > 0).length,
        hasVerifiedB1: h.languages.some((l) => l.cefr_source === 'verified' && ['B1', 'B2', 'C1', 'C2'].includes(l.cefr ?? '')),
      })
    : null;
  const statMax = Math.max(10, ...HERO_STATS.map((s) => h.stats[s]));

  return (
    <Screen onRefresh={() => { void home.refetch(); void lessons.refetch(); }} refreshing={home.isRefetching}>
      <AppText variant="title" accessibilityRole="header">{t('profile.title')}</AppText>
      <View style={{ alignItems: 'center' }}><Leopard stage={h.avatar.stage} name={h.avatar.name} /></View>
      <AppText variant="caption" color={colors.textMuted} style={{ textAlign: 'center' }}>{t('profile.placeholderNote')}</AppText>
      <CurrencyBar xp={h.wallet.xp} lingo={h.wallet.lingo} streak={h.streak.current} />

      {next ? (
        <Card>
          <AppText variant="heading">{t('profile.nextStage', { stage: `${next.stage} · ${t(`stages.${next.stage}`)}` })}</AppText>
          {next.reachable ? next.requirements.map((r) => (
            <View key={r.key} style={{ gap: spacing.xs }}>
              <AppText variant="label" color={r.met ? colors.success : colors.text}>
                {r.met ? '✓ ' : ''}{t(`profile.req.${r.key}`, { current: r.current, required: r.required })}
              </AppText>
              <ProgressBar value={r.current} max={r.required} label={t(`profile.req.${r.key}`, { current: r.current, required: r.required })} />
            </View>
          )) : <AppText color={colors.textMuted}>{t('profile.stageUnreachable', { stage: next.stage })}</AppText>}
        </Card>
      ) : null}

      <Card>
        <AppText variant="heading">{t('profile.stats')}</AppText>
        {HERO_STATS.map((s) => (
          <View key={s} style={{ gap: spacing.xs }}>
            <AppText variant="label">{t(`profile.${s}`)} · {h.stats[s]} <AppText variant="caption" color={colors.textMuted}>({t(`profile.${s}Hint`)})</AppText></AppText>
            <ProgressBar value={h.stats[s]} max={statMax} label={`${t(`profile.${s}`)} ${h.stats[s]}`} color={colors.xp} />
          </View>
        ))}
        <AppText variant="caption" color={colors.textMuted}>{t('profile.statsNote')}</AppText>
      </Card>

      <Card>
        <AppText variant="heading">{t('profile.languages')}</AppText>
        {h.languages.map((l) => (
          <AppText key={l.code}>
            {l.code.toUpperCase()} · {l.cefr ? t('profile.cefr', { level: l.cefr }) : t('profile.cefrNotAssessed')} · {l.xp} XP
          </AppText>
        ))}
      </Card>

      <Button kind="secondary" title={t('profile.settings')} onPress={() => router.push('/settings')} />
    </Screen>
  );
}
