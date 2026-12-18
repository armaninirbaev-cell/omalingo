import { type CompleteReviewResponse, newClientKey } from '@omalingo/domain';
import { colors, spacing } from '@omalingo/design-tokens';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { PracticePlayer } from '@/features/lesson/PracticePlayer';
import { api } from '@/lib/api';
import { invalidateProgress } from '@/lib/queries';
import { AppText } from '@/ui/AppText';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { Screen } from '@/ui/Screen';
import { ErrorView, LoadingView } from '@/ui/StatusView';

/** Mistakes review: re-practise exercises answered wrongly (server-graded, rewards once). */
export default function ReviewScreen() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [clientKey, setClientKey] = useState(() => newClientKey());
  const start = useQuery({
    queryKey: ['review-session', clientKey],
    queryFn: () => api.startReview(clientKey),
    staleTime: Infinity, gcTime: 0, retry: 1,
  });

  if (start.isLoading) return <Screen><LoadingView /></Screen>;
  if (start.isError || !start.data) {
    return (
      <Screen>
        <ErrorView error={start.error} onRetry={() => start.refetch()} />
        <Button kind="ghost" title={t('review.toHome')} onPress={() => router.back()} />
      </Screen>
    );
  }
  const s = start.data;
  return (
    <PracticePlayer<CompleteReviewResponse>
      key={s.session_id}
      title={t('review.title')}
      intro={t('review.intro')}
      exercises={s.exercises}
      submit={(exerciseId, answer) => api.submitReviewAnswer(s.session_id, exerciseId, answer)}
      complete={() => api.completeReview(s.session_id)}
      onCompleted={() => invalidateProgress(qc)}
      renderResult={(r) => (
        <Screen
          footer={
            <View style={{ gap: spacing.sm }}>
              {r.open_mistakes > 0 ? <Button title={t('review.again')} onPress={() => setClientKey(newClientKey())} /> : null}
              <Button kind={r.open_mistakes > 0 ? 'secondary' : 'primary'} title={t('review.toHome')} onPress={() => router.back()} />
            </View>
          }>
          <View style={{ alignItems: 'center', gap: spacing.lg, marginTop: spacing.xl }}>
            <AppText variant="display" accessibilityRole="header" style={{ textAlign: 'center' }}>{t('review.resultTitle')}</AppText>
            <AppText variant="heading">{t('review.resultBody', { correct: r.correct, total: r.total })}</AppText>
          </View>
          {r.xp_awarded > 0 ? (
            <Card>
              <AppText variant="title" color={colors.xp}>{t('review.reward', { xp: r.xp_awarded })}</AppText>
              {r.streak_extended ? <AppText color={colors.streak}>🔥 {t('lesson.streakExtended', { count: r.streak })}</AppText> : null}
            </Card>
          ) : null}
          <AppText color={r.open_mistakes ? colors.textMuted : colors.success} style={{ textAlign: 'center' }}>
            {r.open_mistakes ? t('review.remaining', { count: r.open_mistakes }) : t('review.allClear')}
          </AppText>
        </Screen>
      )}
    />
  );
}
