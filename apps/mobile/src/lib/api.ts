import {
  claimMissionResponse, completeLessonResponse, homeResponse, journeyResponse, startLessonResponse, submitAnswerResponse,
  aiTutorResponse, type AiTutorRequest, type ExerciseAnswer,
  completeReviewResponse, reviewSummaryResponse, startReviewResponse,
} from '@omalingo/domain';
import type { z } from 'zod';

import { supabase } from './supabase';

async function call<S extends z.ZodType>(fn: string, args: Record<string, unknown>, schema: S): Promise<z.infer<S>> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return schema.parse(data);
}

export const api = {
  home: () => call('get_home', {}, homeResponse),
  journey: (language?: string) => call('get_journey', language ? { p_language: language } : {}, journeyResponse),
  startLesson: (lessonId: string, clientKey: string) =>
    call('start_lesson', { p_lesson_id: lessonId, p_client_key: clientKey }, startLessonResponse),
  submitAnswer: (attemptId: string, exerciseId: string, answer: ExerciseAnswer) =>
    call('submit_answer', { p_attempt_id: attemptId, p_exercise_id: exerciseId, p_answer: answer }, submitAnswerResponse),
  completeLesson: (attemptId: string) => call('complete_lesson', { p_attempt_id: attemptId }, completeLessonResponse),
  reviewSummary: (language?: string) => call('get_review_summary', language ? { p_language: language } : {}, reviewSummaryResponse),
  startReview: (clientKey: string) => call('start_review', { p_client_key: clientKey }, startReviewResponse),
  submitReviewAnswer: (sessionId: string, exerciseId: string, answer: ExerciseAnswer) =>
    call('submit_review_answer', { p_session_id: sessionId, p_exercise_id: exerciseId, p_answer: answer }, submitAnswerResponse),
  completeReview: (sessionId: string) => call('complete_review', { p_session_id: sessionId }, completeReviewResponse),
  claimMission: (code: string) => call('claim_mission_reward', { p_mission_code: code }, claimMissionResponse),

  async completeOnboarding(input: {
    language: string; displayName: string; avatarName: string; timezone: string; goal: string | null; uiLocale: string;
  }): Promise<void> {
    const { error } = await supabase.rpc('complete_onboarding', {
      p_language: input.language, p_display_name: input.displayName, p_avatar_name: input.avatarName,
      p_timezone: input.timezone, p_learning_goal: input.goal, p_ui_locale: input.uiLocale,
    });
    if (error) throw new Error(error.message);
  },

  async languages(): Promise<{ code: string; name_native: string; status: 'available' | 'coming_soon' | 'hidden' }[]> {
    const { data, error } = await supabase.from('languages').select('code, name_native, status').order('sort_order');
    if (error) throw new Error(error.message);
    return data ?? [];
  },

  /** Adds the language profile if needed and makes it active. Account XP, wallet and hero are shared. */
  async setActiveLanguage(code: string): Promise<{ added: boolean }> {
    const { data, error } = await supabase.rpc('set_active_language', { p_language: code });
    if (error) throw new Error(error.message);
    return { added: Boolean((data as { added?: boolean } | null)?.added) };
  },

  async evolutionRules() {
    const { data, error } = await supabase.from('evolution_rules').select('*').order('sort_order');
    if (error) throw new Error(error.message);
    return data ?? [];
  },

  async lessonsCompletedCount(): Promise<number> {
    const { count, error } = await supabase.from('user_lesson_progress').select('*', { count: 'exact', head: true });
    if (error) throw new Error(error.message);
    return count ?? 0;
  },

  async updateProfile(patch: { display_name?: string; ui_locale?: string; timezone?: string }, userId: string) {
    const { error } = await supabase.from('profiles').update(patch).eq('id', userId);
    if (error) throw new Error(error.message);
  },

  async renameHero(name: string, userId: string) {
    const { error } = await supabase.from('avatars').update({ name }).eq('user_id', userId);
    if (error) throw new Error(error.message);
  },

  async deleteAccount(): Promise<void> {
    const { error } = await supabase.rpc('delete_my_account', { p_confirm: 'DELETE' });
    if (error) throw new Error(error.message);
  },

  async track(name: 'app_open' | 'onboarding_started' | 'ai_session_started' | 'ai_session_completed' | 'ai_session_failed' | 'lesson_error',
    props: Record<string, string | number | boolean> = {}): Promise<void> {
    // Analytics must never break the app.
    await supabase.rpc('track_event', { p_name: name, p_props: props }).then(() => undefined, () => undefined);
  },

  async askTutor(req: AiTutorRequest) {
    const { data, error } = await supabase.functions.invoke('ai-tutor', { body: req });
    if (error) {
      // Function not deployed / network → honest "unavailable".
      return aiTutorResponse.parse({ status: 'unavailable', is_test_mode: false, reason: 'not_reachable' });
    }
    return aiTutorResponse.parse(data);
  },
};
