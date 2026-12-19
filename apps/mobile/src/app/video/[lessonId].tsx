import { newClientKey } from '@omalingo/domain';
import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { CinemaPlayer } from '@/features/cinema/CinemaPlayer';
import { api } from '@/lib/api';
import { Button } from '@/ui/Button';
import { Screen } from '@/ui/Screen';
import { ErrorView, LoadingView } from '@/ui/StatusView';

export default function VideoScreen() {
  const { t } = useTranslation();
  const { lessonId, videoId } = useLocalSearchParams<{ lessonId: string; videoId: string }>();
  const [clientKey, setClientKey] = useState(() => newClientKey());
  const start = useQuery({
    queryKey: ['video-attempt', lessonId, videoId, clientKey],
    queryFn: () => api.startVideo(lessonId, videoId, clientKey),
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
  return <CinemaPlayer key={start.data.attempt_id} data={start.data} onAgain={() => setClientKey(newClientKey())} />;
}
