/** Maps server error codes (raised by RPCs) to i18n keys. Unknown errors → generic. */
const KNOWN = [
  'not_authenticated', 'language_not_available', 'course_not_available', 'invalid_timezone',
  'lesson_not_found', 'lesson_locked', 'lesson_empty', 'lesson_incomplete', 'attempt_not_found',
  'attempt_closed', 'invalid_answer', 'mission_not_completed', 'mission_not_found',
  'confirmation_required', 'owner_cannot_self_delete', 'exercise_type_not_supported', 'no_mistakes_to_review', 'exercise_not_found', 'onboarding_required',
  'video_not_found', 'video_incomplete', 'question_not_found', 'game_not_found', 'round_not_found', 'game_incomplete', 'no_text_fallback',
  'course_not_enrolled', 'assessment_not_found', 'assessment_locked', 'assessment_incomplete',
] as const;

export type ErrorKey = `errors.${(typeof KNOWN)[number] | 'network' | 'generic' | 'invalid_credentials' | 'weak_password' | 'email_taken' | 'invalid_code'}`;

export function errorKey(err: unknown): ErrorKey {
  const msg = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  for (const k of KNOWN) if (msg.includes(k)) return `errors.${k}`;
  const lower = msg.toLowerCase();
  if (lower.includes('invalid login credentials')) return 'errors.invalid_credentials';
  if (lower.includes('password should') || lower.includes('weak')) return 'errors.weak_password';
  if (lower.includes('already registered') || lower.includes('already been registered')) return 'errors.email_taken';
  if (lower.includes('token has expired') || lower.includes('otp')) return 'errors.invalid_code';
  if (lower.includes('network') || lower.includes('fetch') || lower.includes('timeout')) return 'errors.network';
  return 'errors.generic';
}
