import { type CompleteLessonResponse, type LessonContent, type LessonStyle, newClientKey } from '@omalingo/domain';
import { colors, spacing } from '@omalingo/design-tokens';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { PracticePlayer } from '@/features/lesson/PracticePlayer';
import { api } from '@/lib/api';
import { styleLine } from '@/lib/localized';
import { invalidateProgress } from '@/lib/queries';
import { playSfx } from '@/lib/sfx';
import { Motion } from '@/ui/motion/Motion';
import { LessonIntro } from '@/features/lesson/LessonIntro';
import { AppText } from '@/ui/AppText';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { Leopard } from '@/ui/Leopard';
import { Screen } from '@/ui/Screen';
import { ErrorView, LoadingView } from '@/ui/StatusView';

export default function LessonScreen() {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const { id } = useLocalSearchParams<{ id: string }>();
  // One idempotency key per screen visit: retries of start_lesson reuse the same attempt.
  const [clientKey, setClientKey] = useState(() => newClientKey());
  const [started, setStarted] = useState(false);
  const [style, setStyle] = useState<LessonStyle | null>(null);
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
  const content = data.lesson.content ?? null;
  const currentStyle = style ?? data.lesson.style ?? 'classic';
  const lang = i18n.language;
  const allDone = data.exercises.every((e) => e.answered);
  if (content && !started && !allDone) {
    return (
      <LessonIntro
        content={content} style={currentStyle} onStyle={setStyle} testMode={!!data.lesson.test_mode}
        resumed={!!data.resumed || data.exercises.some((e) => e.answered)} onStart={() => setStarted(true)} lessonId={id}
      />
    );
  }
  return (
    <PracticePlayer<CompleteLessonResponse>
      key={data.attempt_id}
      title={content?.title?.en ?? data.lesson.title}
      intro={styleLine(content?.styles, currentStyle, 'opening', lang) ?? data.lesson.objective}
      exercises={data.exercises}
      submit={(exerciseId, answer) => api.submitAnswer(data.attempt_id, exerciseId, answer)}
      complete={() => api.completeLesson(data.attempt_id)}
      onCompleted={() => invalidateProgress(qc)}
      reveal={content ? async (exerciseId) => (await api.revealListeningText(data.attempt_id, exerciseId)).text : undefined}
      feedbackLines={content ? {
        correct: styleLine(content.styles, currentStyle, 'correct', lang),
        retry: styleLine(content.styles, currentStyle, 'retry', lang),
      } : undefined}
      renderResult={(r) => (
        <LessonResult result={r} content={content} style={currentStyle} lessonId={id}
          onRestart={() => { setStarted(false); setClientKey(newClientKey()); }} />
      )}
    />
  );
}

function LessonResult({ result: r, onRestart, content, style, lessonId }: {
  result: CompleteLessonResponse; onRestart: () => void; content: LessonContent | null; style: LessonStyle; lessonId: string;
}) {
  const { t, i18n } = useTranslation();
  const evolved = r.stage !== r.stage_before;
  const completeLine = content ? styleLine(content.styles, style, 'complete', i18n.language) : null;
  const hasGame = (content?.game_ids?.length ?? 0) > 0;
  // One sound per result screen (the screen mounts once per completed attempt), only when passed.
  useEffect(() => { if (r.passed) playSfx('SFX-COMPLETE'); }, [r.passed]);
  return (
    <Screen
      footer={
        <View style={{ gap: spacing.sm }}>
          {!r.passed ? <Button title={t('lesson.tryAgain')} onPress={onRestart} /> : null}
          {r.passed && hasGame ? (
            <Button kind="secondary" title={t('fs.playGame')}
              onPress={() => router.push({ pathname: '/game/[lessonId]', params: { lessonId } })} />
          ) : null}
          {content ? (
            <Button kind="secondary" title={t('fs.askOmarito')}
              onPress={() => router.push({ pathname: '/tutor', params: { lessonId, lessonTitle: content.title?.en ?? '' } })} />
          ) : null}
          <Button kind={r.passed ? 'primary' : 'secondary'} title={t('lesson.toMap')} onPress={() => router.back()} />
        </View>
      }>
      <View style={{ alignItems: 'center', gap: spacing.lg, marginTop: spacing.xl }}>
        {r.passed ? (
          <Motion id="ANIM-COMPLETE" eventKey={lessonId}>
            <AppText variant="display" accessibilityRole="header" style={{ textAlign: 'center' }}>{t('lesson.resultPassed')}</AppText>
          </Motion>
        ) : (
          <AppText variant="display" accessibilityRole="header" style={{ textAlign: 'center' }}>{t('lesson.resultFailed')}</AppText>
        )}
        <AppText variant="heading">{t('lesson.score', { correct: r.correct, total: r.total })}</AppText>
        {!r.passed ? (
          <AppText color={colors.textMuted} style={{ textAlign: 'center' }}>{t(content ? 'fs.resultFailedBody' : 'lesson.resultFailedBody')}</AppText>
        ) : null}
        {r.passed && completeLine ? <AppText style={{ textAlign: 'center' }}>{completeLine}</AppText> : null}
      </View>
      {r.passed && r.mastered === true ? (
        <Card><AppText variant="heading" color={colors.success}>{t('fs.mastered')}</AppText></Card>
      ) : null}
      {r.passed && r.mastered === false && (r.pending_skills?.length ?? 0) > 0 ? (
        <Card>
          <AppText>{t('fs.passedNotMastered')}</AppText>
          {r.pending_skills!.map((s) => (
            <AppText key={s} color={colors.textMuted}>• {s === 'speaking' ? t('fs.pendingSpeaking') : s === 'listening' ? t('fs.pendingListening') : s}</AppText>
          ))}
        </Card>
      ) : null}
      {r.passed ? (
        <Card>
          <AppText variant="label" color={colors.textMuted}>{r.first_completion ? t('lesson.rewardFirst') : t('lesson.rewardRepeat')}</AppText>
          {/* The amount is the server's confirmed award; the animation only highlights it. */}
          <Motion id="ANIM-XP" eventKey={lessonId} style={{ alignSelf: 'flex-start' }}>
            <AppText variant="title" color={colors.xp}>+{r.xp_awarded} XP</AppText>
          </Motion>
          {r.coins_awarded > 0 ? <AppText variant="title" color={colors.lingo}>+{r.coins_awarded} Lingo</AppText> : null}
          {r.streak_extended ? <AppText color={colors.streak}>🔥 {t('lesson.streakExtended', { count: r.streak })}</AppText> : null}
        </Card>
      ) : null}
      {r.correct < r.total ? <AppText color={colors.textMuted}>{t('review.addedNote')}</AppText> : null}
      {evolved ? (
        <Motion id="ANIM-ACHIEVEMENT" eventKey={r.stage}>
          <Card style={{ alignItems: 'center', borderColor: colors.accent }}>
            <Leopard stage={r.stage} name="" size="sm" />
            <AppText variant="heading" accessibilityRole="alert">{t('lesson.evolved', { stage: `${r.stage} · ${t(`stages.${r.stage}`)}` })}</AppText>
          </Card>
        </Motion>
      ) : null}
    </Screen>
  );
}
