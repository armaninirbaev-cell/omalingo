/** Fixed product vocabulary (spec §4, §5, §6). Do not rename. */
export const WORLD_CODES = ['NOVA', 'LEXORA', 'SONARA', 'VERBIA', 'DIALOGA', 'VIVORA', 'FLUENTA', 'OMNIA'] as const;
export type WorldCode = (typeof WORLD_CODES)[number];

export const EVOLUTION_STAGES = ['CUB', 'SCOUT', 'EXPLORER', 'VOYAGER', 'GUARDIAN', 'LEGEND'] as const;
export type EvolutionStage = (typeof EVOLUTION_STAGES)[number];

/** Pre-A1 added for FIRST STEPS (D35); CEFR is never derived from XP. */
export const CEFR_LEVELS = ['Pre-A1', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const;
export type CefrLevel = (typeof CEFR_LEVELS)[number];

/** Hero stats: MIND = vocabulary+grammar(+reading/writing), EAR = listening, VOICE = speaking, SPIRIT = regularity. */
export const HERO_STATS = ['mind', 'ear', 'voice', 'spirit'] as const;
export type HeroStat = (typeof HERO_STATS)[number];

export const EXERCISE_TYPES = [
  'multiple_choice', 'text_input', 'word_order', 'listening_choice', 'speaking',
  // FIRST STEPS / lesson_schema.json 1.0.0 (D35). dictation and picture_choice: schema compatibility only.
  'single_choice', 'fill_gap', 'match', 'order', 'true_false', 'writing', 'word_builder', 'dictation', 'picture_choice',
] as const;
export type ExerciseType = (typeof EXERCISE_TYPES)[number];

/** Types an editor can author in the admin form and in the "omalingo.lessons.v1" import. */
export const AUTHORING_EXERCISE_TYPES: readonly ExerciseType[] = ['multiple_choice', 'text_input', 'word_order', 'listening_choice', 'speaking'];
/** FIRST STEPS types graded by the server (private.grade_structured). */
export const FIRST_STEPS_EXERCISE_TYPES: readonly ExerciseType[] = ['single_choice', 'fill_gap', 'match', 'order', 'true_false', 'writing', 'speaking', 'word_builder'];
/** Exercise types the mobile app can render now. Speaking uses on-device recognition (D34). */
export const SUPPORTED_EXERCISE_TYPES: readonly ExerciseType[] = ['multiple_choice', 'text_input', 'word_order', 'listening_choice', 'speaking'];
/** Max recognition alternatives a speaking answer may carry. */
export const MAX_SPEECH_ALTERNATIVES = 5;

export const SKILLS = ['vocabulary', 'grammar', 'listening', 'speaking', 'reading', 'writing', 'interaction', 'pronunciation', 'mediation'] as const;
export type Skill = (typeof SKILLS)[number];

export const CONTENT_STATUSES = ['draft', 'review', 'published', 'archived'] as const;
export type ContentStatus = (typeof CONTENT_STATUSES)[number];

export const LEARNING_GOALS = ['travel', 'career', 'study', 'conversation', 'fun'] as const;
export type LearningGoal = (typeof LEARNING_GOALS)[number];

export const STAFF_ROLES = ['owner', 'admin', 'content_editor', 'reviewer', 'support', 'analyst'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];
