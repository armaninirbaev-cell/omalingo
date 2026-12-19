import { newClientKey } from '@omalingo/domain';
import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { GamePlayer } from '@/features/games/GamePlayer';
import { api } from '@/lib/api';
import { Button } from '@/ui/Button';
import { Screen } from '@/ui/Screen';
import { ErrorView, LoadingView } from '@/ui/StatusView';

export default function GameScreen() {
  const { t } = useTranslation();
  const { lessonId } = useLocalSearchParams<{ lessonId: string }>();
  // One idempotency key per visit: retries of start_game reuse the same attempt.
  const [clientKey, setClientKey] = useState(() => newClientKey());
  const start = useQuery({
    queryKey: ['game-attempt', lessonId, clientKey],
    queryFn: () => api.startGame(lessonId, clientKey),
    staleTime: Infinity, gcTime: 0, retry: 1,
  });
  if (start.isLoading) return <Screen><LoadingView /></Screen>;
  if (start.isError || !start.data) {
    return (
      <Screen>
        <ErrorView error={start.error} onRetry={() => start.refetch()} />
        <Button kind="ghost" title={t('common.back')} onPress={() => router.back()} />
      </Screen>
    );
  }
  const data = start.data;
  return (
    <GamePlayer
      key={data.attempt_id} data={data}
      submit={(round, answer) => api.submitGameRound(data.attempt_id, round, answer)}
      complete={() => api.completeGame(data.attempt_id)}
      reveal={(round) => api.revealGameText(data.attempt_id, round).then((r) => r.text)}
      onAgain={() => setClientKey(newClientKey())}
    />
  );
}
