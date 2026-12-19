-- FIRST STEPS (Master Integration Package 1.0), part 1: enum values only.
-- Kept in its own migration: new enum values must be committed before other migrations use them.
-- Owner approved adding Pre-A1 on 19.12.2026 (D35). Enum values cannot be dropped easily: this is a one-way change.
alter type public.cefr_level add value if not exists 'Pre-A1' before 'A1';

-- Exercise types of lesson_schema.json 1.0.0. dictation and picture_choice are kept for schema compatibility
-- but are not deliverable yet (SUPPORTED_EXERCISE_TYPES / private.grade reject them).
alter type public.exercise_type add value if not exists 'single_choice';
alter type public.exercise_type add value if not exists 'fill_gap';
alter type public.exercise_type add value if not exists 'match';
alter type public.exercise_type add value if not exists 'order';
alter type public.exercise_type add value if not exists 'true_false';
alter type public.exercise_type add value if not exists 'writing';
alter type public.exercise_type add value if not exists 'word_builder';
alter type public.exercise_type add value if not exists 'dictation';
alter type public.exercise_type add value if not exists 'picture_choice';

alter type public.skill add value if not exists 'interaction';
alter type public.skill add value if not exists 'pronunciation';
alter type public.skill add value if not exists 'mediation';
