import { flattenLessons, missionClaimable } from '@omalingo/domain';
import { colors, worldColors } from '@omalingo/design-tokens';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { useHome, useJourney, useReviewSummary } from '@/lib/queries';
import { AppText } from '@/ui/AppText';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { CurrencyBar } from '@/ui/CurrencyBar';
import { Leopard } from '@/ui/Leopard';
import { Motion } from '@/ui/motion/Motion';
import { ProgressBar } from '@/ui/ProgressBar';
import { Screen } from '@/ui/Screen';
import { ErrorView, LoadingView } from '@/ui/StatusView';

/** Home answers: where am I? what to do? what will I get? what opens next? (spec §13) */
export default function Home() {
  const { t } = useTranslation();
  const home = useHome();
  const journey = useJourney(home.data?.profile.active_language);
  const review = useReviewSummary(home.data?.profile.active_language);
  const refresh = () => { void home.refetch(); void journey.refetch(); void review.refetch(); };

  if (home.isLoading || journey.isLoading) return <Screen><LoadingView /></Screen>;
  if (home.isError) return <Screen><ErrorView error={home.error} onRetry={refresh} /></Screen>;
  if (journey.isError) return <Screen><ErrorView error={journey.error} onRetry={refresh} /></Screen>;
  const h = home.data!;
  const lessons = journey.data ? flattenLessons(journey.data) : [];
  const next = lessons.find((l) => l.state === 'available');
  const claimable = h.missions.filter(missionClaimable).length;
  const missionsDone = h.missions.filter((m) => m.progress >= m.target).length;

  return (
    <Screen onRefresh={refresh} refreshing={home.isRefetching}>
      <AppText variant="title" accessibilityRole="header">
        {h.profile.display_name ? t('home.greeting', { name: h.profile.display_name }) : t('home.greetingNoName')}
      </AppText>
      <CurrencyBar xp={h.wallet.xp} lingo={h.wallet.lingo} streak={h.streak.current} />
      <AppText color={h.streak.done_today ? colors.success : colors.textMuted}>
        {h.streak.done_today ? `✓ ${t('home.streakDoneToday')}` : t('home.streakNotYet')}
      </AppText>

      <Motion id="ANIM-ENTER" eventKey={h.avatar.stage} style={{ alignItems: 'center' }}>
        <Leopard stage={h.avatar.stage} name={h.avatar.name} />
      </Motion>

      {next ? (
        <Card style={{ borderColor: worldColors[next.world] }}>
          <AppText variant="caption" color={colors.accentText}>{t('home.whereAmI', { world: `${next.world} · ${next.levelTitle}` })}</AppText>
          <AppText variant="label" color={colors.textMuted}>{t('home.nextMission')}</AppText>
          <AppText variant="heading">{next.title}</AppText>
          <AppText color={colors.textMuted}>{next.objective}</AppText>
          <AppText variant="label" color={colors.lingo}>{t('home.reward', { xp: next.xp_reward, coins: next.coin_reward })}</AppText>
          <Button title={t('home.startMission')} onPress={() => router.push(`/lesson/${next.id}`)} />
        </Card>
      ) : (
        <Card><AppText>{t('home.allDone')}</AppText></Card>
      )}

      {review.data && review.data.open_mistakes > 0 ? (
        <Card style={{ borderColor: colors.errorText }}>
          <AppText variant="heading">↺ {t('review.cardTitle')}</AppText>
          <AppText color={colors.textMuted}>{t('review.cardBody', { count: review.data.open_mistakes })}</AppText>
          <Button kind="secondary" title={t('review.start')} onPress={() => router.push('/review')} />
        </Card>
      ) : null}

      <Card>
        <AppText variant="heading">{t('home.todayPlan')}</AppText>
        <ProgressBar value={missionsDone} max={h.missions.length} label={`${missionsDone}/${h.missions.length}`} color={colors.success} />
        {h.missions.map((m) => (
          <AppText key={m.code} color={m.progress >= m.target ? colors.success : colors.text}>
            {m.progress >= m.target ? '✓' : '○'} {t(`missions.${m.code}` as 'missions.daily_one_lesson')} ({m.progress}/{m.target})
          </AppText>
        ))}
        {claimable > 0 ? <Button kind="secondary" title={`${t('missions.claim')} (${claimable})`} onPress={() => router.push('/missions')} /> : null}
      </Card>
      {journey.data?.course?.is_seed ? <AppText variant="caption" color={colors.textMuted}>{t('common.seedBadge')}: {journey.data.course.title}</AppText> : null}
    </Screen>
  );
}
