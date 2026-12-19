import { type AssessmentSummary, journeyProgress, type LessonNode } from '@omalingo/domain';
import { colors, minTouchTarget, radius, spacing, worldColors } from '@omalingo/design-tokens';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';

import { testTitle } from '@/features/assessment/AssessmentPlayer';
import { useAssessments, useHome, useJourney } from '@/lib/queries';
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
  const tests = useAssessments(home.data?.profile.active_language).data ?? [];
  if (j.isLoading) return <Screen><LoadingView /></Screen>;
  if (j.isError || !j.data) return <Screen><ErrorView error={j.error} onRetry={() => j.refetch()} /></Screen>;
  const p = journeyProgress(j.data);

  return (
    <Screen onRefresh={() => j.refetch()} refreshing={j.isRefetching}>
      <AppText variant="title" accessibilityRole="header">{t('journey.title')}</AppText>
      <AppText color={colors.textMuted}>{t('journey.progress', { completed: p.completed, total: p.total })}</AppText>
      <ProgressBar value={p.completed} max={p.total} label={t('journey.progress', { completed: p.completed, total: p.total })} />
      {j.data.course?.test_mode ? (
        <Card style={{ borderColor: colors.accent }}>
          <AppText variant="label">🧪 {j.data.course.title} · {j.data.course.cefr}</AppText>
          <AppText variant="caption" color={colors.textMuted}>{t('fs.testMode')}</AppText>
        </Card>
      ) : null}

      {j.data.worlds.map((w) => (
        // Locked worlds are dimmed with muted colours that still meet WCAG AA, not with opacity.
        <Card key={w.code} style={{ borderColor: w.levels.length ? worldColors[w.code] : colors.border }}>
          <AppText variant="heading" color={w.levels.length ? worldColors[w.code] : colors.textMuted} accessibilityRole="header">{w.code}</AppText>
          <AppText variant="caption" color={colors.textMuted}>{t(`worlds.${w.code}`)}</AppText>
          {w.levels.length === 0 ? <AppText variant="caption" color={colors.textMuted}>🔒 {t('journey.worldLocked')}</AppText> : null}
          {w.levels.map((lv) => (
            <View key={lv.id} style={{ gap: spacing.sm, marginTop: spacing.sm }}>
              <AppText variant="label">{lv.title}</AppText>
              {lv.lessons.map((l) => <LessonRow key={l.id} lesson={l} />)}
              {tests.filter((x) => x.kind === 'module' && x.level_id === lv.id).map((x) => <TestRow key={x.id} test={x} />)}
            </View>
          ))}
        </Card>
      ))}
      {tests.filter((x) => x.kind === 'final').map((x) => <TestRow key={x.id} test={x} />)}
    </Screen>
  );
}

/** Module test after the module's lessons; the final test after the map (D42). */
function TestRow({ test }: { test: AssessmentSummary }) {
  const { t } = useTranslation();
  const locked = !test.available;
  const status = locked ? t(test.kind === 'final' ? 'test.lockedFinal' : 'test.lockedModule')
    : test.in_progress ? t('test.inProgress')
      : test.passed ? t('test.passed')
        : test.last?.result === 'pending_review' ? t('test.pending')
          : test.last?.result === 'failed' ? t('test.failed') : t('test.available');
  const title = testTitle(t, test.kind, test.module);
  const showResult = !test.in_progress && test.last?.result === 'pending_review';
  return (
    <Pressable
      accessibilityRole="button" accessibilityState={{ disabled: locked }} aria-disabled={locked} disabled={locked}
      accessibilityLabel={`${title}, ${status}`}
      onPress={() => router.push(showResult
        ? { pathname: '/test/[id]', params: { id: test.id, result: test.last!.attempt_id } }
        : { pathname: '/test/[id]', params: { id: test.id } })}
      style={({ pressed }) => [styles.row, styles.test, !locked && styles.available, locked && styles.locked, pressed && { opacity: 0.8 }]}>
      <AppText variant="label">
        {title}{'\n'}
        <AppText variant="caption" color={colors.textMuted}>{status}</AppText>
      </AppText>
    </Pressable>
  );
}

function LessonRow({ lesson }: { lesson: LessonNode }) {
  const { t } = useTranslation();
  const locked = lesson.state === 'locked';
  const icon = lesson.state === 'completed' ? '✓' : locked ? '🔒' : '▶';
  const stateLabel = t(`journey.${lesson.state}`);
  // The accessible name repeats the visible text exactly (WCAG 2.5.3 "label in name").
  const details = [
    stateLabel,
    lesson.best_score != null ? t('journey.best', { pct: Math.round(lesson.best_score * 100) }) : null,
    lesson.state !== 'completed' ? `+${lesson.xp_reward} XP` : t('journey.replay'),
  ].filter(Boolean).join(' · ');
  const row = (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: locked }}
      aria-disabled={locked}
      accessibilityLabel={`${lesson.title}, ${details}`}
      accessibilityHint={locked ? t('journey.lockedHint') : undefined}
      disabled={locked}
      onPress={() => router.push(`/lesson/${lesson.id}`)}
      style={({ pressed }) => [styles.row, lesson.state === 'available' && styles.available, locked && styles.locked, pressed && { opacity: 0.8 }]}>
      <AppText variant="heading" style={{ width: 28 }} aria-hidden importantForAccessibility="no">{icon}</AppText>
      <View style={{ flex: 1 }}>
        {/* One text node with a line break so assistive tech reads "title, details" as separate words. */}
        <AppText variant="label">
          {lesson.title}{'\n'}
          <AppText variant="caption" color={colors.textMuted}>{details}</AppText>
        </AppText>
      </View>
    </Pressable>
  );
  const videos = lesson.videos ?? [];
  if (videos.length === 0) return row;
  // Cinema stays on its canonical lesson; the map links to it (open when the lesson is open).
  return (
    <View style={{ gap: spacing.xs }}>
      {row}
      {videos.map((v) => (
        <Pressable
          key={v.id} accessibilityRole="button" accessibilityState={{ disabled: locked }} aria-disabled={locked} disabled={locked}
          accessibilityLabel={t('cinema.open', { title: v.title })}
          onPress={() => router.push({ pathname: '/video/[lessonId]', params: { lessonId: lesson.id, videoId: v.id } })}
          style={({ pressed }) => [styles.row, styles.video, locked && styles.locked, pressed && { opacity: 0.8 }]}>
          <AppText variant="label">{t('cinema.open', { title: v.title })}</AppText>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  test: { backgroundColor: colors.surface },
  video: { marginLeft: spacing.xl, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: minTouchTarget,
    padding: spacing.sm, borderRadius: radius.md, backgroundColor: colors.surfaceHigh,
  },
  available: { borderWidth: 2, borderColor: colors.accent },
  locked: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderStyle: 'dashed' },
});
