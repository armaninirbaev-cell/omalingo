import { z } from 'zod';
import { CEFR_LEVELS, EVOLUTION_STAGES, EXERCISE_TYPES, SKILLS, WORLD_CODES } from './constants';

// ------------------------------------------------------------ exercise prompts
const option = z.object({ id: z.string().min(1).max(8), text: z.string().min(1).max(200) });

export const multipleChoicePrompt = z.object({
  question: z.string().min(1).max(300),
  options: z.array(option).min(2).max(6),
});
export const listeningChoicePrompt = multipleChoicePrompt.extend({
  audio_text: z.string().min(1).max(300),
  audio_lang: z.string().min(2).max(10),
});
export const textInputPrompt = z.object({
  question: z.string().min(1).max(300),
  placeholder: z.string().max(100).optional(),
});
export const wordOrderPrompt = z.object({
  question: z.string().min(1).max(300),
  tokens: z.array(z.string().min(1).max(40)).min(2).max(16),
});
/** "Say it aloud": learner reads target_text; recognition runs on the device in speech_lang (BCP-47, e.g. en-US). */
export const speakingPrompt = z.object({
  question: z.string().min(1).max(300),
  target_text: z.string().min(1).max(300),
  speech_lang: z.string().min(2).max(10),
});

// FIRST STEPS learner DTOs (private.exercise_dto): localized instruction + type-specific fields, never answers.
const localized = z.object({ ru: z.string(), kk: z.string() }).partial().refine((o) => !!(o.ru || o.kk), 'ru or kk required');
const fsText = z.union([z.string().min(1), localized]);
const fsItem = z.object({ id: z.string().min(1).max(16), text: fsText });
export const singleChoiceDto = z.object({ instruction: localized, options: z.array(fsItem).min(2).max(8) });
export const fillGapDto = singleChoiceDto.extend({ sentence: fsText });
export const matchDto = z.object({ instruction: localized, left: z.array(fsItem).min(2).max(8), right: z.array(fsItem).min(2).max(8) });
export const trueFalseDto = z.object({ instruction: localized, statement: fsText });
export const tokensDto = z.object({ instruction: localized, tokens: z.array(fsItem).min(2).max(20) });
export const writingDto = z.object({ instruction: localized, max_chars: z.number().int().positive().max(1000).optional() });
export const openSpeakingDto = z.object({ instruction: localized, max_seconds: z.number().int().positive().max(120).optional(), text_fallback: z.boolean().optional() });
export type LocalizedText = z.infer<typeof localized>;

export const promptSchemaByType = {
  single_choice: singleChoiceDto,
  fill_gap: fillGapDto,
  match: matchDto,
  true_false: trueFalseDto,
  order: tokensDto,
  word_builder: tokensDto,
  writing: writingDto,
  dictation: writingDto,
  picture_choice: singleChoiceDto,
  multiple_choice: multipleChoicePrompt,
  listening_choice: listeningChoicePrompt,
  text_input: textInputPrompt,
  word_order: wordOrderPrompt,
  speaking: speakingPrompt,
} as const;

export type MultipleChoicePrompt = z.infer<typeof multipleChoicePrompt>;
export type ListeningChoicePrompt = z.infer<typeof listeningChoicePrompt>;
export type TextInputPrompt = z.infer<typeof textInputPrompt>;
export type WordOrderPrompt = z.infer<typeof wordOrderPrompt>;
export type SpeakingPrompt = z.infer<typeof speakingPrompt>;

// ------------------------------------------------------------ answers
export const choiceAnswer = z.object({ choice: z.string().min(1).max(8) });
export const textAnswer = z.object({ text: z.string().min(1).max(300) });
export const tokensAnswer = z.object({ tokens: z.array(z.string().max(40)).min(1).max(16) });
/** Speaking: recognised alternatives (voice) or one typed text (fallback without microphone). Text only, never audio. */
export const speakingAnswer = z.union([
  z.object({ mode: z.literal('voice'), texts: z.array(z.string().max(300)).min(1).max(5) }),
  z.object({ mode: z.literal('typed'), text: z.string().min(1).max(300) }),
]);
export type SpeakingAnswer = z.infer<typeof speakingAnswer>;
// FIRST STEPS answers (graded by private.grade_structured)
export const optionAnswer = z.object({ option_id: z.string().min(1).max(16) });
export const booleanAnswer = z.object({ value: z.boolean() });
export const tokenIdsAnswer = z.object({ token_ids: z.array(z.string().min(1).max(16)).min(1).max(20) });
export const pairsAnswer = z.object({ pairs: z.array(z.tuple([z.string().max(16), z.string().max(16)])).min(1).max(8) });
export type ExerciseAnswer = z.infer<typeof choiceAnswer> | z.infer<typeof textAnswer> | z.infer<typeof tokensAnswer> | SpeakingAnswer
  | z.infer<typeof optionAnswer> | z.infer<typeof booleanAnswer> | z.infer<typeof tokenIdsAnswer> | z.infer<typeof pairsAnswer>;

// ------------------------------------------------------------ RPC payloads
export const mediaRef = z.object({
  id: z.string(), kind: z.enum(['audio', 'video', 'image', 'subtitle']), path: z.string(),
  synthetic: z.boolean(), approved: z.boolean(),
});
export type MediaRef = z.infer<typeof mediaRef>;

const triText = z.object({ en: z.string().optional(), ru: z.string().optional(), kk: z.string().optional() });
export const LESSON_STYLES = ['classic', 'fun', 'focus'] as const;
export type LessonStyle = (typeof LESSON_STYLES)[number];
/** Learner-safe lesson intro (FIRST STEPS); null for older lessons. */
export const lessonContent = z.object({
  title: triText.optional(),
  goal: triText.optional(),
  duration_minutes: z.number().optional(),
  vocabulary: z.array(z.object({ id: z.string(), role: z.string().optional(), text: triText })).optional(),
  grammar: z.object({ id: z.string().optional(), explanation: triText, examples: z.array(triText).optional() }).nullable().optional(),
  styles: z.array(z.object({
    id: z.enum(LESSON_STYLES), opening: triText, correct: triText, retry: triText, complete: triText,
  })).optional(),
  game_ids: z.array(z.string()).optional(),
  video_ids: z.array(z.string()).optional(),
});
export type LessonContent = z.infer<typeof lessonContent>;

export const exerciseSchema = z.object({
  id: z.uuid(),
  type: z.enum(EXERCISE_TYPES),
  skill: z.enum(SKILLS),
  prompt: z.record(z.string(), z.unknown()),
  hint: z.string().nullable(),
  answered: z.boolean(),
  is_correct: z.boolean().nullable(),
  /** FIRST STEPS: private media to play (signed URL on demand). Never includes the transcript. */
  media: z.array(mediaRef).optional(),
  /** The learner chose to read the text instead of listening (practice only). */
  text_fallback: z.boolean().optional(),
});
export type Exercise = z.infer<typeof exerciseSchema>;

export const startLessonResponse = z.object({
  attempt_id: z.uuid(),
  status: z.enum(['in_progress', 'completed', 'abandoned']),
  lesson: z.object({
    id: z.uuid(),
    version_id: z.uuid(),
    version: z.number().int(),
    title: z.string(),
    objective: z.string(),
    cefr: z.enum(CEFR_LEVELS),
    content: lessonContent.nullable().optional(),
    style: z.enum(LESSON_STYLES).optional(),
    test_mode: z.boolean().optional(),
  }),
  resumed: z.boolean().optional(),
  exercises: z.array(exerciseSchema),
});
export type StartLessonResponse = z.infer<typeof startLessonResponse>;

export const submitAnswerResponse = z.object({
  is_correct: z.boolean(),
  correct_answer: z.unknown(),
  explanation: z.string().nullable(),
});
export type SubmitAnswerResponse = z.infer<typeof submitAnswerResponse>;

export const completeLessonResponse = z.object({
  attempt_id: z.uuid(),
  passed: z.boolean(),
  score: z.number(),
  correct: z.number().int(),
  total: z.number().int(),
  xp_awarded: z.number().int(),
  coins_awarded: z.number().int(),
  first_completion: z.boolean(),
  streak: z.number().int(),
  streak_extended: z.boolean(),
  stage_before: z.enum(EVOLUTION_STAGES),
  stage: z.enum(EVOLUTION_STAGES),
  /** FIRST STEPS: mastered needs real evidence; skills answered by the text fallback stay pending. */
  mastered: z.boolean().nullable().optional(),
  pending_skills: z.array(z.string()).optional(),
  wallet: z.object({ xp: z.number(), lingo: z.number() }),
});
export type CompleteLessonResponse = z.infer<typeof completeLessonResponse>;

export const lessonNode = z.object({
  id: z.uuid(),
  sort_order: z.number().int(),
  title: z.string(),
  objective: z.string(),
  xp_reward: z.number().int(),
  coin_reward: z.number().int(),
  state: z.enum(['completed', 'available', 'locked']),
  best_score: z.number().nullable(),
  /** FIRST STEPS cinema on its canonical lesson (link from the map). */
  videos: z.array(z.object({ id: z.string(), title: z.string(), duration_seconds: z.number().int().nullable() })).optional(),
});
export type LessonNode = z.infer<typeof lessonNode>;

export const journeyResponse = z.object({
  language: z.string().nullable(),
  course: z.object({ id: z.uuid(), title: z.string(), cefr: z.enum(CEFR_LEVELS), is_seed: z.boolean(), test_mode: z.boolean().optional() }).nullable(),
  next_lesson_id: z.uuid().nullable().optional(),
  worlds: z.array(z.object({
    code: z.enum(WORLD_CODES),
    sort_order: z.number().int(),
    levels: z.array(z.object({
      id: z.uuid(),
      title: z.string(),
      description: z.string().nullable(),
      sort_order: z.number().int(),
      lessons: z.array(lessonNode),
    })),
  })),
});
export type JourneyResponse = z.infer<typeof journeyResponse>;

export const missionSchema = z.object({
  code: z.string(),
  title_key: z.string(),
  metric: z.enum(['lessons_completed', 'xp_earned', 'perfect_lessons']),
  target: z.number().int(),
  xp_reward: z.number().int(),
  coin_reward: z.number().int(),
  progress: z.number().int(),
  claimed: z.boolean(),
});
export type Mission = z.infer<typeof missionSchema>;

export const homeResponse = z.object({
  today: z.string(),
  profile: z.object({
    display_name: z.string().nullable(),
    ui_locale: z.string(),
    timezone: z.string(),
    onboarding_status: z.enum(['not_started', 'in_progress', 'completed']),
    active_language: z.string().nullable(),
    learning_goal: z.string().nullable(),
    daily_goal_minutes: z.number().int(),
  }),
  wallet: z.object({ xp: z.number(), lingo: z.number(), tickets: z.number() }),
  streak: z.object({ current: z.number().int(), longest: z.number().int(), done_today: z.boolean() }),
  avatar: z.object({ name: z.string(), stage: z.enum(EVOLUTION_STAGES), species: z.string(), asset_key: z.string() }),
  stats: z.object({ mind: z.number(), ear: z.number(), voice: z.number(), spirit: z.number() }),
  languages: z.array(z.object({
    code: z.string(), cefr: z.enum(CEFR_LEVELS).nullable(), cefr_source: z.string(), xp: z.number(),
  })),
  missions: z.array(missionSchema),
});
export type HomeResponse = z.infer<typeof homeResponse>;

export const claimMissionResponse = z.object({
  claimed: z.boolean(),
  newly_claimed: z.boolean(),
  xp_awarded: z.number().int(),
  coins_awarded: z.number().int(),
  wallet: z.object({ xp: z.number(), lingo: z.number() }),
});
export type ClaimMissionResponse = z.infer<typeof claimMissionResponse>;

// ------------------------------------------------------------ AI tutor
export const aiTutorRequest = z.object({
  message: z.string().min(1).max(600),
  language: z.string().min(2).max(10),
  /** 'lesson' (D44): grounded in the intro of a lesson the learner opened; lesson_id is required then. */
  mode: z.enum(['explain', 'lesson']).default('explain'),
  lesson_id: z.uuid().optional(),
  history: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(1200) })).max(10).default([]),
});
export type AiTutorRequest = z.infer<typeof aiTutorRequest>;

export const aiTutorResponse = z.object({
  status: z.enum(['ok', 'unavailable', 'limited', 'error']),
  reply: z.string().optional(),
  is_test_mode: z.boolean(),
  reason: z.string().optional(),
  used: z.number().int().optional(),
  limit: z.number().int().optional(),
  lesson_title: z.string().nullable().optional(),
});
export type AiTutorResponse = z.infer<typeof aiTutorResponse>;

// ------------------------------------------------------------ mistakes review
export const reviewSummaryResponse = z.object({
  language: z.string().nullable(),
  open_mistakes: z.number().int(),
  resolved_mistakes: z.number().int(),
});
export type ReviewSummary = z.infer<typeof reviewSummaryResponse>;

export const startReviewResponse = z.object({
  session_id: z.uuid(),
  status: z.enum(['in_progress', 'completed', 'abandoned']),
  exercises: z.array(exerciseSchema),
});
export type StartReviewResponse = z.infer<typeof startReviewResponse>;

export const completeReviewResponse = z.object({
  session_id: z.uuid(),
  correct: z.number().int(),
  total: z.number().int(),
  xp_awarded: z.number().int(),
  streak: z.number().int(),
  streak_extended: z.boolean(),
  open_mistakes: z.number().int(),
  wallet: z.object({ xp: z.number(), lingo: z.number() }),
});
export type CompleteReviewResponse = z.infer<typeof completeReviewResponse>;

// ------------------------------------------------------------ FIRST STEPS games (D40, practice: no XP)
export const GAME_TYPES = ['word_match', 'memory', 'word_puzzle', 'true_false', 'quick_quiz', 'sound_hunter', 'guess_the_picture', 'sentence_puzzle'] as const;
export type GameType = (typeof GAME_TYPES)[number];
const gameItem = z.object({ id: z.string(), text: fsText });
export const gameRound = z.object({
  index: z.number().int(),
  answered: z.boolean(),
  is_correct: z.boolean().nullable(),
  prompt: localized.optional(),
  options: z.array(gameItem).optional(),
  media: z.array(mediaRef).optional(),
  tokens: z.array(gameItem).optional(),
  statement: fsText.optional(),
  left: z.array(gameItem).optional(),
  right: z.array(gameItem).optional(),
});
export type GameRound = z.infer<typeof gameRound>;
export const startGameResponse = z.object({
  attempt_id: z.uuid(),
  status: z.enum(['in_progress', 'completed', 'abandoned']),
  game: z.object({
    id: z.string(), type: z.enum(GAME_TYPES), skill: z.string(),
    timer_required: z.boolean(), duration_seconds: z.number().int().nullable(),
    rounds: z.array(gameRound).min(1),
  }),
});
export type StartGameResponse = z.infer<typeof startGameResponse>;
export const gameAnswer = z.union([
  z.object({ option_id: z.string().min(1).max(16), mode: z.literal('text_fallback').optional() }),
  z.object({ value: z.boolean() }),
  z.object({ order: z.array(z.string().max(4)).min(1).max(30) }),
  z.object({ pairs: z.array(z.tuple([z.string(), z.string()])).min(1).max(12) }),
]);
export type GameAnswer = z.infer<typeof gameAnswer>;
export const submitGameRoundResponse = z.object({ is_correct: z.boolean(), correct_answer: z.record(z.string(), z.unknown()) });
export type SubmitGameRoundResponse = z.infer<typeof submitGameRoundResponse>;
export const completeGameResponse = z.object({ attempt_id: z.uuid(), correct: z.number().int(), total: z.number().int(), xp_awarded: z.literal(0) });
export type CompleteGameResponse = z.infer<typeof completeGameResponse>;

// ------------------------------------------------------------ FIRST STEPS cinema (D41, practice: no XP)
export const SUBTITLE_LOCALES = ['en', 'ru', 'kk'] as const;
export type SubtitleLocale = (typeof SUBTITLE_LOCALES)[number];
export const startVideoResponse = z.object({
  attempt_id: z.uuid(),
  status: z.enum(['in_progress', 'completed', 'abandoned']),
  video: z.object({
    id: z.string(), title: z.string(), duration_seconds: z.number().int().nullable(),
    brief: localized.nullable().optional(),
    file: z.object({ path: z.string(), synthetic: z.boolean(), approved: z.boolean() }).nullable(),
    cover: z.string().nullable(),
    subtitles: z.array(z.object({ locale: z.enum(SUBTITLE_LOCALES), path: z.string() })),
  }),
  questions: z.array(z.object({
    index: z.number().int(), type: z.enum(EXERCISE_TYPES), skill: z.enum(SKILLS),
    prompt: z.record(z.string(), z.unknown()), answered: z.boolean(), is_correct: z.boolean().nullable(),
  })),
});
export type StartVideoResponse = z.infer<typeof startVideoResponse>;
export const completeVideoResponse = completeGameResponse;
export type CompleteVideoResponse = CompleteGameResponse;

// ------------------------------------------------------------ FIRST STEPS tests (D42): module tests + final
export const ASSESSMENT_RESULTS = ['passed', 'pending_review', 'failed'] as const;
export const assessmentSummary = z.object({
  id: z.string(), kind: z.enum(['module', 'final']), module: z.number().int().nullable(), level_id: z.uuid().nullable(),
  status: z.enum(['draft', 'approved']), questions: z.number().int(), open_questions: z.number().int(),
  listening_planned: z.number().int(), closed_min_ratio: z.number(), available: z.boolean(), in_progress: z.boolean(),
  passed: z.boolean(),
  last: z.object({
    attempt_id: z.uuid(), result: z.enum(ASSESSMENT_RESULTS), closed_correct: z.number().int(), closed_total: z.number().int(),
    open_pending: z.number().int(), completed_at: z.string(),
  }).nullable(),
});
export type AssessmentSummary = z.infer<typeof assessmentSummary>;
export const assessmentSummaries = z.array(assessmentSummary);
export const assessmentQuestion = z.object({
  id: z.string(), type: z.enum(['single_choice', 'writing', 'speaking']),
  prompt: z.record(z.string(), z.unknown()), answered: z.boolean(),
});
export type AssessmentQuestion = z.infer<typeof assessmentQuestion>;
export const startAssessmentResponse = z.object({
  attempt_id: z.uuid(), status: z.enum(['in_progress', 'completed']), id: z.string(), kind: z.enum(['module', 'final']),
  module: z.number().int().nullable(), closed_min_ratio: z.number(), open_required: z.boolean(), listening_planned: z.number().int(),
  questions: z.array(assessmentQuestion).min(1),
});
export type StartAssessmentResponse = z.infer<typeof startAssessmentResponse>;
export const assessmentResult = z.object({
  attempt_id: z.uuid(), id: z.string(), kind: z.enum(['module', 'final']), module: z.number().int().nullable(),
  status: z.literal('completed'), result: z.enum(ASSESSMENT_RESULTS),
  closed_correct: z.number().int(), closed_total: z.number().int(), closed_min_ratio: z.number(),
  open_total: z.number().int(), open_accepted: z.number().int(), open_pending: z.number().int(),
  listening_planned: z.number().int(), pending_skills: z.array(z.enum(['speaking', 'listening'])), xp_awarded: z.literal(0),
  review: z.array(z.object({
    id: z.string(), type: z.enum(['single_choice', 'writing', 'speaking']), prompt: localized,
    is_correct: z.boolean().optional(), review_status: z.enum(['auto_accepted', 'pending', 'accepted', 'rejected']).optional(),
    correct: z.union([z.string(), localized]).optional(), feedback: localized.optional(),
  })),
});
export type AssessmentResult = z.infer<typeof assessmentResult>;
