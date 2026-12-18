import { newClientKey, type ExerciseAnswer } from '@omalingo/domain';
import { colors, spacing } from '@omalingo/design-tokens';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useReducer, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { displayCorrectAnswer, initialLessonState, lessonReducer, type LessonState } from '@/features/lesson/lessonMachine';
import { ExerciseView } from '@/features/lesson/ExerciseView';
import { api } from '@/lib/api';
import { AppText } from '@/ui/AppText';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { Leopard } from '@/ui/Leopard';
import { ProgressBar } from '@/ui/ProgressBar';
import { Screen } from '@/ui/Screen';
import { ErrorView, InlineError, LoadingView } from '@/ui/StatusView';

export default function LessonScreen() {
  const { t } = useTranslation();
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
  return <LessonPlayer key={start.data.attempt_id} data={start.data} onRestart={() => setClientKey(newClientKey())} />;
}

function LessonPlayer({ data, onRestart }: { data: NonNullable<Awaited<ReturnType<typeof api.startLesson>>>; onRestart: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const reducer = useMemo(() => lessonReducer(data.exercises), [data.exercises]);
  const [state, dispatch] = useReducer(reducer, data.exercises, initialLessonState);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const inFlight = useRef(false);
  const total = data.exercises.length;

  const submit = async (answer: ExerciseAnswer) => {
    if (state.phase !== 'answering' || inFlight.current) return;
    const ex = data.exercises[state.index]!;
    inFlight.current = true; setBusy(true); setError(null);
    try {
      dispatch({ type: 'answered', feedback: await api.submitAnswer(data.attempt_id, ex.id, answer) });
    } catch (e) {
      setError(e);
      void api.track('lesson_error', { stage: 'submit' });
    } finally {
      inFlight.current = false; setBusy(false);
    }
  };

  const complete = async () => {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(null);
    try {
      dispatch({ type: 'completed', result: await api.completeLesson(data.attempt_id) });
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['home'] }),
        qc.invalidateQueries({ queryKey: ['journey'] }),
        qc.invalidateQueries({ queryKey: ['lessons-count'] }),
      ]);
    } catch (e) {
      setError(e);
      void api.track('lesson_error', { stage: 'complete' });
    } finally {
      inFlight.current = false; setBusy(false);
    }
  };

  if (state.phase === 'result') return <ResultView state={state} onRestart={onRestart} />;

  const index = state.phase === 'ready_to_complete' ? total : state.index;
  const header = (
    <View style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <Button kind="ghost" title="✕" accessibilityLabel={t('lesson.quit')} onPress={() => router.back()} style={{ paddingHorizontal: spacing.sm }} />
        <View style={{ flex: 1 }}><ProgressBar value={index} max={total} label={t('lesson.exercise', { n: Math.min(index + 1, total), total })} /></View>
      </View>
      <AppText variant="caption" color={colors.textMuted}>{data.lesson.title} · {t('lesson.exercise', { n: Math.min(index + 1, total), total })}</AppText>
    </View>
  );

  if (state.phase === 'ready_to_complete') {
    return (
      <Screen footer={<Button title={t('lesson.finish')} loading={busy} onPress={complete} />}>
        {header}
        <AppText variant="title">{data.lesson.title}</AppText>
        <AppText color={colors.textMuted}>{data.lesson.objective}</AppText>
        <InlineError error={error} />
      </Screen>
    );
  }

  const ex = data.exercises[state.index]!;
  const fb = state.phase === 'feedback' ? state.feedback : null;
  return (
    <Screen
      footer={fb ? (
        <View style={{ gap: spacing.sm }} accessibilityLiveRegion="assertive">
          <AppText variant="heading" color={fb.is_correct ? colors.success : colors.errorText} accessibilityRole="alert">
            {fb.is_correct ? `✓ ${t('lesson.correct')}` : `✕ ${t('lesson.incorrect')}`}
          </AppText>
          {!fb.is_correct ? <AppText>{t('lesson.correctAnswer', { answer: displayCorrectAnswer(ex, fb.correct_answer) })}</AppText> : null}
          {fb.explanation ? <AppText color={colors.textMuted}>{fb.explanation}</AppText> : null}
          <Button title={t('lesson.next')} onPress={() => dispatch({ type: 'next' })} />
        </View>
      ) : undefined}>
      {header}
      <ExerciseView key={ex.id} exercise={ex} locked={!!fb} submitting={busy} onSubmit={submit} />
      <InlineError error={error} />
    </Screen>
  );
}

function ResultView({ state, onRestart }: { state: Extract<LessonState, { phase: 'result' }>; onRestart: () => void }) {
  const { t } = useTranslation();
  const r = state.result;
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
      {evolved ? (
        <Card style={{ alignItems: 'center', borderColor: colors.accent }}>
          <Leopard stage={r.stage} name="" size="sm" />
          <AppText variant="heading" accessibilityRole="alert">{t('lesson.evolved', { stage: `${r.stage} · ${t(`stages.${r.stage}`)}` })}</AppText>
        </Card>
      ) : null}
    </Screen>
  );
}
