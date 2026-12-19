import type { AssessmentQuestion, AssessmentResult, Exercise, ExerciseAnswer, StartAssessmentResponse } from '@omalingo/domain';
import { colors, spacing } from '@omalingo/design-tokens';
import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import type { TFunction } from 'i18next';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { FirstStepsExercise } from '@/features/lesson/FirstStepsExercise';
import { api } from '@/lib/api';
import { type Loc, pick } from '@/lib/localized';
import { invalidateProgress } from '@/lib/queries';
import { AppText } from '@/ui/AppText';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { ProgressBar } from '@/ui/ProgressBar';
import { Screen } from '@/ui/Screen';
import { InlineError } from '@/ui/StatusView';

/** The exercise components need an Exercise; tests address questions by their text id, so the uuid is synthetic. */
const toExercise = (q: AssessmentQuestion, i: number): Exercise => ({
  id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, type: q.type,
  skill: q.type === 'single_choice' ? 'vocabulary' : q.type, prompt: q.prompt, hint: null, answered: q.answered, is_correct: null,
});

export const testTitle = (t: TFunction, kind: 'module' | 'final', module: number | null): string =>
  kind === 'final' ? t('test.final') : t('test.module', { n: module ?? '' });

/**
 * FIRST STEPS module test / final test (D42). Answers are saved on the server one by one; there is no feedback
 * until the end (assessment rule), then the server's result with a per-question review. Practice of knowledge: no XP.
 */
export function AssessmentPlayer({ data, onAgain }: { data: StartAssessmentResponse; onAgain: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const total = data.questions.length;
  const firstOpen = data.questions.findIndex((q) => !q.answered);
  const [phase, setPhase] = useState<'intro' | 'question' | 'finish' | 'result'>('intro');
  const [index, setIndex] = useState(firstOpen === -1 ? total : firstOpen);
  const [result, setResult] = useState<AssessmentResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const inFlight = useRef(false); // double taps must not send twice
  const title = testTitle(t, data.kind, data.module);

  const guarded = async (fn: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(null);
    try { await fn(); } catch (e) { setError(e); } finally { inFlight.current = false; setBusy(false); }
  };
  const finish = () => guarded(async () => {
    setResult(await api.finishAssessment(data.attempt_id));
    setPhase('result');
    await invalidateProgress(qc);
  });
  const answer = (a: ExerciseAnswer) => guarded(async () => {
    await api.submitAssessmentAnswer(data.attempt_id, data.questions[index]!.id, a);
    const next = data.questions.findIndex((q, i) => i > index && !q.answered);
    if (next === -1) setPhase('finish'); else setIndex(next);
  });

  if (phase === 'result' && result) return <AssessmentResultView result={result} onAgain={onAgain} />;

  if (phase === 'intro') {
    const started = firstOpen !== 0;
    return (
      <Screen footer={<Button title={t(started ? 'test.resume' : 'test.start')} onPress={() => setPhase(index >= total ? 'finish' : 'question')} />}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          <Button kind="ghost" title="✕" accessibilityLabel={t('lesson.quit')} onPress={() => router.back()} style={{ paddingHorizontal: spacing.sm }} />
          <AppText variant="title" accessibilityRole="header" style={{ flex: 1 }}>{title}</AppText>
        </View>
        <Card>
          <AppText>{t('test.rulesCount', { count: total })}</AppText>
          <AppText>{t('test.rulesPass', { pct: Math.round(data.closed_min_ratio * 100) })}</AppText>
          {data.questions.some((q) => q.type !== 'single_choice') ? <AppText>{t('test.rulesOpen')}</AppText> : null}
          {data.listening_planned > 0 ? <AppText color={colors.textMuted}>{t('test.noListening')}</AppText> : null}
          <AppText color={colors.textMuted}>{t('test.noXp')}</AppText>
        </Card>
      </Screen>
    );
  }

  const shown = Math.min(index + 1, total);
  const step = t('test.progress', { n: shown, total });
  const header = (
    <View style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <Button kind="ghost" title="✕" accessibilityLabel={t('lesson.quit')} onPress={() => router.back()} style={{ paddingHorizontal: spacing.sm }} />
        <View style={{ flex: 1 }}><ProgressBar value={phase === 'finish' ? total : index} max={total} label={step} /></View>
      </View>
      <AppText variant="caption" color={colors.textMuted}>{phase === 'finish' ? title : `${title} · ${step}`}</AppText>
    </View>
  );

  if (phase === 'finish') {
    return (
      <Screen footer={<Button title={t('lesson.finish')} loading={busy} onPress={finish} />}>
        {header}
        <AppText variant="title">{title}</AppText>
        <AppText color={colors.textMuted}>{t('test.noXp')}</AppText>
        <InlineError error={error} />
      </Screen>
    );
  }

  const q = data.questions[index]!;
  return (
    <Screen>
      {header}
      <FirstStepsExercise
        key={q.id} exercise={toExercise(q, index)} locked={false} submitting={busy} onSubmit={(a) => { void answer(a); }}
        submitLabel={t('test.answer')}
      />
      <InlineError error={error} />
    </Screen>
  );
}

export function AssessmentResultView({ result: r, onAgain }: { result: AssessmentResult; onAgain?: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const heading = r.result === 'passed' ? t('test.resultPassed') : r.result === 'pending_review' ? t('test.resultPending') : t('test.resultFailed');
  const text = (v: Loc) => pick(v, lang);
  return (
    <Screen footer={
      <View style={{ gap: spacing.sm }}>
        <Button title={t('test.done')} onPress={() => router.back()} />
        {onAgain && r.result === 'failed' ? <Button kind="secondary" title={t('test.again')} onPress={onAgain} /> : null}
      </View>}>
      <AppText variant="display" accessibilityRole="header" style={{ textAlign: 'center', marginTop: spacing.xl }}>{heading}</AppText>
      <AppText variant="heading" style={{ textAlign: 'center' }}>
        {t('test.score', { correct: r.closed_correct, total: r.closed_total, pct: Math.round(r.closed_min_ratio * 100) })}
      </AppText>
      {r.open_pending > 0 ? <AppText>{t('test.openPending', { count: r.open_pending })}</AppText> : null}
      {r.pending_skills.includes('speaking') ? <AppText color={colors.textMuted}>{t('test.speakingTyped')}</AppText> : null}
      {r.listening_planned > 0 ? <AppText color={colors.textMuted}>{t('test.noListening')}</AppText> : null}
      <AppText color={colors.textMuted}>{t('test.noXp')}</AppText>

      <AppText variant="heading" accessibilityRole="header">{t('test.reviewTitle')}</AppText>
      {r.review.map((q, i) => (
        <Card key={q.id}>
          <AppText variant="label">{i + 1}. {text(q.prompt)}</AppText>
          {q.type === 'single_choice' ? (
            <AppText color={q.is_correct ? colors.success : colors.errorText}>
              {q.is_correct ? t('test.right') : t('test.wrong', { answer: text(q.correct as Loc) })}
            </AppText>
          ) : (
            <>
              {q.review_status ? (
                <AppText color={q.review_status === 'rejected' ? colors.errorText : q.review_status === 'pending' ? colors.textMuted : colors.success}>
                  {t(`test.status_${q.review_status}`)}
                </AppText>
              ) : null}
              <AppText color={colors.textMuted}>{t('test.model', { answer: text(q.correct as Loc) })}</AppText>
            </>
          )}
          {q.type === 'single_choice' && !q.is_correct && q.feedback ? <AppText color={colors.textMuted}>{text(q.feedback)}</AppText> : null}
        </Card>
      ))}
    </Screen>
  );
}
