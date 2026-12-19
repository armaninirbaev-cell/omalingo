import type { Exercise, ExerciseAnswer, SubmitAnswerResponse } from '@omalingo/domain';
import { colors, spacing } from '@omalingo/design-tokens';
import { router } from 'expo-router';
import { type ReactNode, useMemo, useReducer, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { api } from '@/lib/api';
import { playSfx } from '@/lib/sfx';
import { AppText } from '@/ui/AppText';
import { Button } from '@/ui/Button';
import { Motion } from '@/ui/motion/Motion';
import { ProgressBar } from '@/ui/ProgressBar';
import { Screen } from '@/ui/Screen';
import { InlineError } from '@/ui/StatusView';

import { ExerciseView } from './ExerciseView';
import { displayCorrectAnswer, initialLessonState, lessonReducer } from './lessonMachine';

interface Props<R> {
  title: string;
  intro: string;
  exercises: Exercise[];
  submit: (exerciseId: string, answer: ExerciseAnswer) => Promise<SubmitAnswerResponse>;
  complete: () => Promise<R>;
  onCompleted?: (result: R) => Promise<void> | void;
  renderResult: (result: R) => ReactNode;
  /** FIRST STEPS listening fallback for the current attempt. */
  reveal?: (exerciseId: string) => Promise<string>;
  /** Lesson style lines (Classic / Fun / Focus) shown with the feedback. */
  feedbackLines?: { correct: string | null; retry: string | null };
}

/** Plays a list of server-graded exercises (a lesson or a mistakes review). */
export function PracticePlayer<R>({ title, intro, exercises, submit, complete, onCompleted, renderResult, reveal, feedbackLines }: Props<R>) {
  const { t, i18n } = useTranslation();
  const reducer = useMemo(() => lessonReducer<R>(exercises), [exercises]);
  const [state, dispatch] = useReducer(reducer, exercises, initialLessonState<R>);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const inFlight = useRef(false); // guards against double taps → duplicate requests
  const total = exercises.length;

  const onSubmit = async (answer: ExerciseAnswer) => {
    if (state.phase !== 'answering' || inFlight.current) return;
    const ex = exercises[state.index]!;
    inFlight.current = true; setBusy(true); setError(null);
    try {
      const feedback = await submit(ex.id, answer);
      dispatch({ type: 'answered', feedback });
      // The sound follows the server's verdict; it is a decoration, never the source of the result.
      playSfx(feedback.is_correct ? 'SFX-CORRECT' : 'SFX-RETRY');
    } catch (e) {
      setError(e);
      void api.track('lesson_error', { stage: 'submit' });
    } finally {
      inFlight.current = false; setBusy(false);
    }
  };

  const onComplete = async () => {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(null);
    try {
      const result = await complete();
      dispatch({ type: 'completed', result });
      await onCompleted?.(result);
    } catch (e) {
      setError(e);
      void api.track('lesson_error', { stage: 'complete' });
    } finally {
      inFlight.current = false; setBusy(false);
    }
  };

  if (state.phase === 'result') return <>{renderResult(state.result)}</>;

  const index = state.phase === 'ready_to_complete' ? total : state.index;
  const step = t('lesson.exercise', { n: Math.min(index + 1, total), total });
  const header = (
    <View style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <Button kind="ghost" title="✕" accessibilityLabel={t('lesson.quit')} onPress={() => router.back()} style={{ paddingHorizontal: spacing.sm }} />
        <View style={{ flex: 1 }}><ProgressBar value={index} max={total} label={step} /></View>
      </View>
      <AppText variant="caption" color={colors.textMuted}>{title} · {step}</AppText>
    </View>
  );

  if (state.phase === 'ready_to_complete') {
    return (
      <Screen footer={<Button title={t('lesson.finish')} loading={busy} onPress={onComplete} />}>
        {header}
        <AppText variant="title">{title}</AppText>
        <AppText color={colors.textMuted}>{intro}</AppText>
        <InlineError error={error} />
      </Screen>
    );
  }

  const ex = exercises[state.index]!;
  const fb = state.phase === 'feedback' ? state.feedback : null;
  return (
    <Screen
      footer={fb ? (
        <View style={{ gap: spacing.sm }} accessibilityLiveRegion="assertive">
          <Motion id={fb.is_correct ? 'ANIM-CORRECT' : 'ANIM-RETRY'} eventKey={ex.id} style={{ alignSelf: 'flex-start', padding: spacing.xs }}>
            <AppText variant="heading" color={fb.is_correct ? colors.success : colors.errorText} accessibilityRole="alert">
              {fb.is_correct ? `✓ ${t('lesson.correct')}` : `✕ ${t('lesson.incorrect')}`}
            </AppText>
          </Motion>
          {(fb.is_correct ? feedbackLines?.correct : feedbackLines?.retry) ? (
            <AppText>{fb.is_correct ? feedbackLines?.correct : feedbackLines?.retry}</AppText>
          ) : null}
          {!fb.is_correct ? (
            <AppText>{t(isModel(fb.correct_answer) ? 'fs.modelAnswer' : 'lesson.correctAnswer', {
              answer: displayCorrectAnswer(ex, fb.correct_answer, i18n.language, [t('fs.true'), t('fs.false')]),
              text: displayCorrectAnswer(ex, fb.correct_answer, i18n.language),
            })}</AppText>
          ) : null}
          {fb.explanation ? <AppText color={colors.textMuted}>{fb.explanation}</AppText> : null}
          <Button title={t('lesson.next')} onPress={() => dispatch({ type: 'next' })} />
        </View>
      ) : undefined}>
      {header}
      <ExerciseView key={ex.id} exercise={ex} locked={!!fb} submitting={busy} onSubmit={onSubmit}
        reveal={reveal ? () => reveal(ex.id) : undefined} />
      <InlineError error={error} />
    </Screen>
  );
}

const isModel = (c: unknown) => !!c && typeof c === 'object' && typeof (c as { model?: unknown }).model === 'string';
