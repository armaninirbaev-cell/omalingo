import { useQuery } from '@tanstack/react-query';

import { useAuth } from '@/providers/AuthProvider';

import { api } from './api';

export const qk = {
  home: (uid?: string) => ['home', uid] as const,
  journey: (uid?: string, lang?: string | null) => ['journey', uid, lang] as const,
  languages: ['languages'] as const,
  evolution: ['evolution-rules'] as const,
  lessonsCount: (uid?: string) => ['lessons-count', uid] as const,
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
