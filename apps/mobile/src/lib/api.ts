import {
  claimMissionResponse, completeLessonResponse, homeResponse, journeyResponse, startLessonResponse, submitAnswerResponse,
  aiTutorResponse, type AiTutorRequest, type ExerciseAnswer,
  completeReviewResponse, reviewSummaryResponse, startReviewResponse,
  completeGameResponse, type GameAnswer, type LessonStyle, startGameResponse, submitGameRoundResponse,
  completeVideoResponse, startVideoResponse, type SubtitleLocale,
  assessmentResult, assessmentSummaries, startAssessmentResponse,
} from '@omalingo/domain';
import { z as zod } from 'zod';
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
  /** "I can't listen now": the server records it first, so the answer counts as practice only. */
  revealListeningText: (attemptId: string, exerciseId: string) =>
    call('reveal_listening_text', { p_attempt_id: attemptId, p_exercise_id: exerciseId }, zod.object({ text: zod.string() })),
  startGame: (lessonId: string, clientKey: string) => call('start_game', { p_lesson_id: lessonId, p_client_key: clientKey }, startGameResponse),
  submitGameRound: (attemptId: string, round: number, answer: GameAnswer) =>
    call('submit_game_round', { p_attempt_id: attemptId, p_round: round, p_answer: answer }, submitGameRoundResponse),
  /** Sound Hunter "I can't listen now": recorded on the server first, so the round is marked as a text answer. */
  revealGameText: (attemptId: string, round: number) =>
    call('reveal_game_text', { p_attempt_id: attemptId, p_round: round }, zod.object({ text: zod.string() })),
  completeGame: (attemptId: string) => call('complete_game', { p_attempt_id: attemptId }, completeGameResponse),
  /** Module tests and the final test (D42): no feedback until the end, no XP. */
  assessments: (language?: string) => call('get_assessments', language ? { p_language: language } : {}, assessmentSummaries),
  startAssessment: (id: string, clientKey: string) => call('start_assessment', { p_id: id, p_client_key: clientKey }, startAssessmentResponse),
  submitAssessmentAnswer: (attemptId: string, questionId: string, answer: ExerciseAnswer) =>
    call('submit_assessment_answer', { p_attempt_id: attemptId, p_question_id: questionId, p_answer: answer },
      zod.object({ saved: zod.literal(true), answered: zod.number().int(), total: zod.number().int() })),
  finishAssessment: (attemptId: string) => call('finish_assessment', { p_attempt_id: attemptId }, assessmentResult),
  assessmentResult: (attemptId: string) => call('get_assessment_result', { p_attempt_id: attemptId }, assessmentResult),
  startVideo: (lessonId: string, videoId: string, clientKey: string) =>
    call('start_video', { p_lesson_id: lessonId, p_video_id: videoId, p_client_key: clientKey }, startVideoResponse),
  submitVideoAnswer: (attemptId: string, index: number, answer: ExerciseAnswer, subtitles: SubtitleLocale | null) =>
    call('submit_video_answer', { p_attempt_id: attemptId, p_index: index, p_answer: answer, p_subtitles: subtitles }, submitAnswerResponse),
  completeVideo: (attemptId: string) => call('complete_video', { p_attempt_id: attemptId }, completeVideoResponse),
  lessonHasGame: (lessonId: string) => call('lesson_has_game', { p_lesson_id: lessonId }, zod.boolean()),
  isTester: () => call('is_tester', {}, zod.boolean()),
  /** Testers only: switch the learning path to a tester course (external id) or back to the regular one (null). */
  setTestCourse: (externalId: string | null) =>
    call('set_test_course', { p_course_external_id: externalId }, zod.object({ ok: zod.boolean() }).loose()),

  async lessonStyle(userId: string): Promise<LessonStyle> {
    const { data, error } = await supabase.from('profiles').select('lesson_style').eq('id', userId).single();
    if (error) throw new Error(error.message);
    return (data?.lesson_style as LessonStyle | undefined) ?? 'classic';
  },

  async setLessonStyle(style: LessonStyle, userId: string): Promise<void> {
    const { error } = await supabase.from('profiles').update({ lesson_style: style }).eq('id', userId);
    if (error) throw new Error(error.message);
  },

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
