import { journeyProgress, type LessonNode } from '@omalingo/domain';
import { colors, minTouchTarget, radius, spacing, worldColors } from '@omalingo/design-tokens';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';

import { useHome, useJourney } from '@/lib/queries';
import { AppText } from '@/ui/AppText';
import { Card } from '@/ui/Card';
import { ProgressBar } from '@/ui/ProgressBar';
import { Screen } from '@/ui/Screen';
import { ErrorView, LoadingView } from '@/ui/StatusView';

/** World → Level → Mission map. All 8 worlds are shown; only those with published content are playable. */
export default function Journey() {
  const { t } = useTranslation();
  const home = useHome();
  const j = useJourney(home.data?.profile.active_language);
  if (j.isLoading) return <Screen><LoadingView /></Screen>;
  if (j.isError || !j.data) return <Screen><ErrorView error={j.error} onRetry={() => j.refetch()} /></Screen>;
  const p = journeyProgress(j.data);

  return (
    <Screen onRefresh={() => j.refetch()} refreshing={j.isRefetching}>
      <AppText variant="title" accessibilityRole="header">{t('journey.title')}</AppText>
      <AppText color={colors.textMuted}>{t('journey.progress', { completed: p.completed, total: p.total })}</AppText>
      <ProgressBar value={p.completed} max={p.total} label={t('journey.progress', { completed: p.completed, total: p.total })} />

      {j.data.worlds.map((w) => (
        <Card key={w.code} style={{ borderColor: worldColors[w.code], opacity: w.levels.length ? 1 : 0.6 }}>
          <AppText variant="heading" color={worldColors[w.code]} accessibilityRole="header">{w.code}</AppText>
          <AppText variant="caption" color={colors.textMuted}>{t(`worlds.${w.code}`)}</AppText>
          {w.levels.length === 0 ? <AppText variant="caption" color={colors.textMuted}>🔒 {t('journey.worldLocked')}</AppText> : null}
          {w.levels.map((lv) => (
            <View key={lv.id} style={{ gap: spacing.sm, marginTop: spacing.sm }}>
              <AppText variant="label">{lv.title}</AppText>
              {lv.lessons.map((l) => <LessonRow key={l.id} lesson={l} />)}
            </View>
          ))}
        </Card>
      ))}
    </Screen>
  );
}

function LessonRow({ lesson }: { lesson: LessonNode }) {
  const { t } = useTranslation();
  const locked = lesson.state === 'locked';
  const icon = lesson.state === 'completed' ? '✓' : locked ? '🔒' : '▶';
  const stateLabel = t(`journey.${lesson.state}`);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: locked }}
      accessibilityLabel={`${lesson.title}, ${stateLabel}`}
      accessibilityHint={locked ? t('journey.lockedHint') : undefined}
      disabled={locked}
      onPress={() => router.push(`/lesson/${lesson.id}`)}
      style={({ pressed }) => [styles.row, lesson.state === 'available' && styles.available, pressed && { opacity: 0.8 }, locked && { opacity: 0.55 }]}>
      <AppText variant="heading" style={{ width: 28 }}>{icon}</AppText>
      <View style={{ flex: 1 }}>
        <AppText variant="label">{lesson.title}</AppText>
        <AppText variant="caption" color={colors.textMuted}>
          {stateLabel}
          {lesson.best_score != null ? ` · ${t('journey.best', { pct: Math.round(lesson.best_score * 100) })}` : ''}
          {lesson.state !== 'completed' ? ` · +${lesson.xp_reward} XP` : ` · ${t('journey.replay')}`}
        </AppText>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: minTouchTarget,
    padding: spacing.sm, borderRadius: radius.md, backgroundColor: colors.surfaceHigh,
  },
  available: { borderWidth: 2, borderColor: colors.accent },
});
