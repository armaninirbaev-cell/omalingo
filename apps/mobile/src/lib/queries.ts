import { type QueryClient, useQuery } from '@tanstack/react-query';

import { useAuth } from '@/providers/AuthProvider';

import { api } from './api';

export const qk = {
  home: (uid?: string) => ['home', uid] as const,
  journey: (uid?: string, lang?: string | null) => ['journey', uid, lang] as const,
  languages: ['languages'] as const,
  evolution: ['evolution-rules'] as const,
  lessonsCount: (uid?: string) => ['lessons-count', uid] as const,
  reviewSummary: (uid?: string, lang?: string | null) => ['review-summary', uid, lang] as const,
  assessments: (uid?: string, lang?: string | null) => ['assessments', uid, lang] as const,
};

export function useHome() {
  const { session } = useAuth();
  return useQuery({ queryKey: qk.home(session?.user.id), queryFn: api.home, enabled: !!session });
}

export function useJourney(language?: string | null) {
  const { session } = useAuth();
  return useQuery({
    queryKey: qk.journey(session?.user.id, language ?? null),
    queryFn: () => api.journey(language ?? undefined),
    enabled: !!session,
  });
}

export function useAssessments(language?: string | null) {
  const { session } = useAuth();
  return useQuery({
    queryKey: qk.assessments(session?.user.id, language ?? null),
    queryFn: () => api.assessments(language ?? undefined),
    enabled: !!session,
  });
}

export function useReviewSummary(language?: string | null) {
  const { session } = useAuth();
  return useQuery({
    queryKey: qk.reviewSummary(session?.user.id, language ?? null),
    queryFn: () => api.reviewSummary(language ?? undefined),
    enabled: !!session,
  });
}

/** After any graded practice, server-derived screens must refetch. */
export async function invalidateProgress(qc: QueryClient): Promise<void> {
  await Promise.all(['home', 'journey', 'lessons-count', 'review-summary', 'assessments'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
}
