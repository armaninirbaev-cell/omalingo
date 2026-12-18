import { missionClaimable, type Mission } from '@omalingo/domain';
import { colors, spacing } from '@omalingo/design-tokens';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { api } from '@/lib/api';
import { useHome } from '@/lib/queries';
import { AppText } from '@/ui/AppText';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { ProgressBar } from '@/ui/ProgressBar';
import { Screen } from '@/ui/Screen';
import { ErrorView, InlineError, LoadingView } from '@/ui/StatusView';

export default function Missions() {
  const { t } = useTranslation();
  const home = useHome();
  if (home.isLoading) return <Screen><LoadingView /></Screen>;
  if (home.isError || !home.data) return <Screen><ErrorView error={home.error} onRetry={() => home.refetch()} /></Screen>;
  return (
    <Screen onRefresh={() => home.refetch()} refreshing={home.isRefetching}>
      <AppText variant="title" accessibilityRole="header">{t('missions.title')}</AppText>
      <AppText color={colors.textMuted}>{t('missions.subtitle')}</AppText>
      {home.data.missions.map((m) => <MissionCard key={m.code} mission={m} />)}
      <AppText variant="caption" color={colors.textMuted}>{t('missions.placeholderNote')}</AppText>
    </Screen>
  );
}

function MissionCard({ mission: m }: { mission: Mission }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const claim = useMutation({
    mutationFn: () => api.claimMission(m.code),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['home'] }),
  });
  const title = t(`missions.${m.code}` as 'missions.daily_one_lesson');
  return (
    <Card>
      <AppText variant="heading">{m.claimed ? '✓ ' : ''}{title}</AppText>
      <ProgressBar value={m.progress} max={m.target} label={`${title}: ${m.progress}/${m.target}`} color={colors.success} />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm }}>
        <AppText variant="label" color={colors.lingo}>+{m.xp_reward} XP · +{m.coin_reward} Lingo</AppText>
        <AppText variant="caption" color={colors.textMuted}>{t('missions.inProgress', { progress: m.progress, target: m.target })}</AppText>
      </View>
      {m.claimed
        ? <AppText color={colors.success}>✓ {t('missions.claimed')}</AppText>
        : missionClaimable(m) ? <Button title={t('missions.claim')} loading={claim.isPending} onPress={() => claim.mutate()} /> : null}
      <InlineError error={claim.error} />
    </Card>
  );
}
