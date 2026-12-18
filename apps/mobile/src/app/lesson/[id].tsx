import { type CompleteLessonResponse, newClientKey } from '@omalingo/domain';
import { colors, spacing } from '@omalingo/design-tokens';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { PracticePlayer } from '@/features/lesson/PracticePlayer';
import { api } from '@/lib/api';
import { invalidateProgress } from '@/lib/queries';
import { AppText } from '@/ui/AppText';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { Leopard } from '@/ui/Leopard';
import { Screen } from '@/ui/Screen';
import { ErrorView, LoadingView } from '@/ui/StatusView';

export default function LessonScreen() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { id } = useLocalSearchParams<{ id: string }>();
  // One idempotency key per screen visit: retries of start_lesson reuse the same attempt.
  const [clientKey, setClientKey] = useState(() => newClientKey());
  const start = useQuery({
    queryKey: ['lesson-attempt', id, clientKey],
    queryFn: () => api.startLesson(id, clientKey),
    staleTime: Infinity, gcTime: 0, retry: 2,
  });

  if (start.isLoading) return <Screen><LoadingView /></Screen>;
  if (start.isError || !start.data) {
    return (
      <Screen>
        <ErrorView error={start.error} onRetry={() => start.refetch()} />
        <Button kind="ghost" title={t('lesson.toMap')} onPress={() => router.back()} />
      </Screen>
    );
  }
  const data = start.data;
  return (
    <PracticePlayer<CompleteLessonResponse>
      key={data.attempt_id}
      title={data.lesson.title}
      intro={data.lesson.objective}
      exercises={data.exercises}
      submit={(exerciseId, answer) => api.submitAnswer(data.attempt_id, exerciseId, answer)}
      complete={() => api.completeLesson(data.attempt_id)}
      onCompleted={() => invalidateProgress(qc)}
      renderResult={(r) => <LessonResult result={r} onRestart={() => setClientKey(newClientKey())} />}
    />
  );
}

function LessonResult({ result: r, onRestart }: { result: CompleteLessonResponse; onRestart: () => void }) {
  const { t } = useTranslation();
  const evolved = r.stage !== r.stage_before;
  return (
    <Screen
      footer={
        <View style={{ gap: spacing.sm }}>
          {!r.passed ? <Button title={t('lesson.tryAgain')} onPress={onRestart} /> : null}
          <Button kind={r.passed ? 'primary' : 'secondary'} title={t('lesson.toMap')} onPress={() => router.back()} />
        </View>
      }>
      <View style={{ alignItems: 'center', gap: spacing.lg, marginTop: spacing.xl }}>
        <AppText variant="display" accessibilityRole="header" style={{ textAlign: 'center' }}>
          {r.passed ? t('lesson.resultPassed') : t('lesson.resultFailed')}
        </AppText>
        <AppText variant="heading">{t('lesson.score', { correct: r.correct, total: r.total })}</AppText>
        {!r.passed ? <AppText color={colors.textMuted} style={{ textAlign: 'center' }}>{t('lesson.resultFailedBody')}</AppText> : null}
      </View>
      {r.passed ? (
        <Card>
          <AppText variant="label" color={colors.textMuted}>{r.first_completion ? t('lesson.rewardFirst') : t('lesson.rewardRepeat')}</AppText>
          <AppText variant="title" color={colors.xp}>+{r.xp_awarded} XP</AppText>
          {r.coins_awarded > 0 ? <AppText variant="title" color={colors.lingo}>+{r.coins_awarded} Lingo</AppText> : null}
          {r.streak_extended ? <AppText color={colors.streak}>🔥 {t('lesson.streakExtended', { count: r.streak })}</AppText> : null}
        </Card>
      ) : null}
      {r.correct < r.total ? <AppText color={colors.textMuted}>{t('review.addedNote')}</AppText> : null}
      {evolved ? (
        <Card style={{ alignItems: 'center', borderColor: colors.accent }}>
          <Leopard stage={r.stage} name="" size="sm" />
          <AppText variant="heading" accessibilityRole="alert">{t('lesson.evolved', { stage: `${r.stage} · ${t(`stages.${r.stage}`)}` })}</AppText>
        </Card>
      ) : null}
    </Screen>
  );
}
