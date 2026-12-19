import { newClientKey } from '@omalingo/domain';
import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { AssessmentPlayer, AssessmentResultView } from '@/features/assessment/AssessmentPlayer';
import { api } from '@/lib/api';
import { Button } from '@/ui/Button';
import { Screen } from '@/ui/Screen';
import { ErrorView, LoadingView } from '@/ui/StatusView';

/** /test/<id> starts or resumes a test; /test/<id>?result=<attempt> shows a finished attempt (e.g. after a review). */
export default function TestScreen() {
  const { t } = useTranslation();
  const { id, result } = useLocalSearchParams<{ id: string; result?: string }>();
  const [clientKey, setClientKey] = useState(() => newClientKey());
  const q = useQuery({
    queryKey: ['assessment', id, result ?? clientKey],
    queryFn: async () => (result
      ? { kind: 'result' as const, data: await api.assessmentResult(result) }
      : { kind: 'attempt' as const, data: await api.startAssessment(id, clientKey) }),
    staleTime: Infinity, gcTime: 0, retry: 1,
  });
  if (q.isLoading) return <Screen><LoadingView /></Screen>;
  if (q.isError || !q.data) {
    return (
      <Screen>
        <ErrorView error={q.error} onRetry={() => q.refetch()} />
        <Button kind="ghost" title={t('common.back')} onPress={() => router.back()} />
      </Screen>
    );
  }
  if (q.data.kind === 'result') return <AssessmentResultView result={q.data.data} />;
  return (
    <AssessmentPlayer
      key={q.data.data.attempt_id} data={q.data.data}
      onAgain={() => { router.setParams({ result: undefined }); setClientKey(newClientKey()); }}
    />
  );
}
