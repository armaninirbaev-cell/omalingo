-- OMALINGO core schema (MVP / V1).
-- Source of truth for product rules: OMALINGO_MASTER_SPEC.md sections 3-9, 16.
-- Conventions: uuid PKs, timestamptz, integer currencies, content versioning,
-- RLS enabled on every table (policies in 0002), mutations of XP/wallet/CEFR
-- only through SECURITY DEFINER functions (0003).

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------- enums
create type public.cefr_level as enum ('A1','A2','B1','B2','C1','C2');
create type public.cefr_source as enum ('start_from_zero','placement','verified');
create type public.content_status as enum ('draft','review','published','archived');
create type public.language_status as enum ('available','coming_soon','hidden');
create type public.world_code as enum ('NOVA','LEXORA','SONARA','VERBIA','DIALOGA','VIVORA','FLUENTA','OMNIA');
create type public.evolution_stage as enum ('CUB','SCOUT','EXPLORER','VOYAGER','GUARDIAN','LEGEND');
create type public.exercise_type as enum ('multiple_choice','text_input','word_order','listening_choice','speaking');
create type public.skill as enum ('vocabulary','grammar','listening','speaking','reading','writing');
create type public.onboarding_status as enum ('not_started','in_progress','completed');
create type public.attempt_status as enum ('in_progress','completed','abandoned');
create type public.currency as enum ('xp','lingo','ticket');
create type public.staff_role as enum ('owner','admin','content_editor','reviewer','support','analyst');
create type public.mission_metric as enum ('lessons_completed','xp_earned','perfect_lessons');

-- ------------------------------------------------------------- helpers
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ------------------------------------------------------------ languages
-- Learnable / interface languages. 'available' only when a real course exists.
create table public.languages (
  code text primary key check (code ~ '^[a-z]{2,3}(-[A-Z]{2})?$'),
  name_native text not null,
  name_en text not null,
  status public.language_status not null default 'coming_soon',
  sort_order int not null default 0
);

-- ------------------------------------------------------------- profiles
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text check (char_length(display_name) between 1 and 40),
  ui_locale text not null default 'ru' check (ui_locale ~ '^[a-z]{2,3}(-[A-Z]{2})?$'),
  timezone text not null default 'UTC' check (char_length(timezone) between 1 and 64),
  onboarding_status public.onboarding_status not null default 'not_started',
  active_language_code text references public.languages(code),
  learning_goal text check (learning_goal in ('travel','career','study','conversation','fun')),
  daily_goal_minutes smallint not null default 15 check (daily_goal_minutes between 5 and 60),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();

-- ------------------------------------------------------------- universe
create table public.worlds (
  code public.world_code primary key,
  sort_order smallint not null unique,
  theme_key text not null          -- i18n key for the world's meaning
);

create table public.courses (
  id uuid primary key default gen_random_uuid(),
  target_language_code text not null references public.languages(code),
  base_language_code text references public.languages(code), -- OPEN: support language
  cefr public.cefr_level not null,
  title text not null,
  status public.content_status not null default 'draft',
  is_seed boolean not null default false,  -- true = local test content, not methodologically reviewed
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger courses_touch before update on public.courses
  for each row execute function public.touch_updated_at();
create index courses_target_idx on public.courses(target_language_code, status);

create table public.levels (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  world_code public.world_code not null references public.worlds(code),
  sort_order int not null,
  title text not null,
  description text,
  status public.content_status not null default 'draft',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (course_id, sort_order)
);
create trigger levels_touch before update on public.levels
  for each row execute function public.touch_updated_at();

-- A lesson is the stable identity of a journey "mission" (UI name).
-- Its content lives in immutable-once-published lesson_versions.
create table public.lessons (
  id uuid primary key default gen_random_uuid(),
  level_id uuid not null references public.levels(id) on delete cascade,
  sort_order int not null,
  published_version_id uuid,  -- FK added below
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (level_id, sort_order)
);
create trigger lessons_touch before update on public.lessons
  for each row execute function public.touch_updated_at();

create table public.lesson_versions (
  id uuid primary key default gen_random_uuid(),
  lesson_id uuid not null references public.lessons(id) on delete cascade,
  version int not null check (version > 0),
  title text not null check (char_length(title) between 1 and 120),
  objective text not null check (char_length(objective) between 1 and 400),
  cefr public.cefr_level not null,
  xp_reward int not null default 10 check (xp_reward between 0 and 1000),
  coin_reward int not null default 5 check (coin_reward between 0 and 1000),
  status public.content_status not null default 'draft',
  source text,                 -- authorship / source of content
  created_by uuid references auth.users(id) on delete set null,
  submitted_at timestamptz,
  published_at timestamptz,
  published_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (lesson_id, version)
);
create trigger lesson_versions_touch before update on public.lesson_versions
  for each row execute function public.touch_updated_at();
alter table public.lessons
  add constraint lessons_published_version_fk
  foreign key (published_version_id) references public.lesson_versions(id) on delete set null;

-- Public part of an exercise. Never contains the correct answer.
create table public.exercises (
  id uuid primary key default gen_random_uuid(),
  lesson_version_id uuid not null references public.lesson_versions(id) on delete cascade,
  sort_order int not null,
  type public.exercise_type not null,
  skill public.skill not null,
  prompt jsonb not null,   -- validated by packages/domain schemas
  hint text,
  difficulty smallint not null default 1 check (difficulty between 1 and 5),
  unique (lesson_version_id, sort_order)
);
create index exercises_version_idx on public.exercises(lesson_version_id);

-- Private answer keys. No grants to anon/authenticated at all.
create table public.exercise_keys (
  exercise_id uuid primary key references public.exercises(id) on delete cascade,
  accepted_answers jsonb not null check (jsonb_typeof(accepted_answers) = 'array' and jsonb_array_length(accepted_answers) > 0),
  explanation text
);

-- ---------------------------------------------------- learner progress
create table public.language_profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  language_code text not null references public.languages(code),
  course_id uuid references public.courses(id) on delete set null,
  cefr public.cefr_level,           -- null = not assessed; never derived from XP
  cefr_source public.cefr_source not null default 'start_from_zero',
  xp_earned bigint not null default 0 check (xp_earned >= 0),
  vocabulary_points int not null default 0,
  grammar_points int not null default 0,
  listening_points int not null default 0,
  speaking_points int not null default 0,
  reading_points int not null default 0,
  writing_points int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, language_code)
);
create trigger language_profiles_touch before update on public.language_profiles
  for each row execute function public.touch_updated_at();

create table public.lesson_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  lesson_id uuid not null references public.lessons(id) on delete cascade,
  lesson_version_id uuid not null references public.lesson_versions(id) on delete cascade,
  client_key text not null check (char_length(client_key) between 8 and 80),
  status public.attempt_status not null default 'in_progress',
  total_exercises int not null,
  correct_count int not null default 0,
  score numeric(4,3),
  passed boolean,
  xp_awarded int not null default 0,
  coins_awarded int not null default 0,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (user_id, client_key)
);
create index lesson_attempts_user_idx on public.lesson_attempts(user_id, lesson_id);

create table public.exercise_attempts (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references public.lesson_attempts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  exercise_id uuid not null references public.exercises(id) on delete cascade,
  answer jsonb not null,
  is_correct boolean not null,
  created_at timestamptz not null default now(),
  unique (attempt_id, exercise_id)
);

create table public.user_lesson_progress (
  user_id uuid not null references auth.users(id) on delete cascade,
  lesson_id uuid not null references public.lessons(id) on delete cascade,
  best_score numeric(4,3) not null,
  times_completed int not null default 1,
  first_completed_at timestamptz not null default now(),
  last_completed_at timestamptz not null default now(),
  primary key (user_id, lesson_id)
);

-- --------------------------------------------------------- hero (avatar)
create table public.avatars (
  user_id uuid primary key references auth.users(id) on delete cascade,
  species text not null default 'snow_leopard',
  name text not null default 'Barsik' check (char_length(name) between 1 and 24),
  stage public.evolution_stage not null default 'CUB',
  asset_key text not null default 'placeholder_v0',  -- placeholder until art is approved
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger avatars_touch before update on public.avatars
  for each row execute function public.touch_updated_at();

-- Evolution thresholds. is_placeholder = numbers are NOT approved (spec §5 OPEN).
create table public.evolution_rules (
  stage public.evolution_stage primary key,
  sort_order smallint not null unique,
  min_account_xp int not null default 0,
  min_lessons_completed int not null default 0,
  min_longest_streak int not null default 0,
  min_language_profiles int not null default 1,
  requires_verified_b1 boolean not null default false,
  reachable boolean not null default true,  -- false = cannot be reached in current release
  is_placeholder boolean not null default true
);

-- --------------------------------------------------------------- economy
create table public.wallets (
  user_id uuid primary key references auth.users(id) on delete cascade,
  xp_total bigint not null default 0 check (xp_total >= 0),
  lingo_coins bigint not null default 0 check (lingo_coins >= 0),
  tickets int not null default 0 check (tickets >= 0),
  updated_at timestamptz not null default now()
);

-- Immutable ledger. Every credit/debit has a unique idempotency key.
create table public.transactions (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  currency public.currency not null,
  amount int not null check (amount <> 0),
  balance_after bigint not null check (balance_after >= 0),
  reason text not null,
  source_type text not null,
  source_id text,
  idempotency_key text not null unique,
  created_at timestamptz not null default now()
);
create index transactions_user_idx on public.transactions(user_id, created_at desc);

create or replace function public.block_ledger_mutation() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then
    return old; -- cascade from account deletion
  end if;
  raise exception 'transactions ledger is append-only';
end $$;
create trigger transactions_no_update before update on public.transactions
  for each row execute function public.block_ledger_mutation();

-- Economy tuning. All values PROPOSED placeholders (spec §21 OPEN).
create table public.economy_config (
  key text primary key,
  int_value int not null,
  note text
);

-- ---------------------------------------------------- streak & daily loop
create table public.streaks (
  user_id uuid primary key references auth.users(id) on delete cascade,
  current_count int not null default 0 check (current_count >= 0),
  longest_count int not null default 0 check (longest_count >= 0),
  last_activity_date date,
  updated_at timestamptz not null default now()
);

create table public.daily_activity (
  user_id uuid not null references auth.users(id) on delete cascade,
  activity_date date not null,       -- user's local date at the time of activity
  lessons_completed int not null default 0,
  perfect_lessons int not null default 0,
  xp_earned int not null default 0,
  primary key (user_id, activity_date)
);

create table public.mission_defs (
  code text primary key,
  title_key text not null,
  metric public.mission_metric not null,
  target int not null check (target > 0),
  xp_reward int not null default 0 check (xp_reward >= 0),
  coin_reward int not null default 0 check (coin_reward >= 0),
  sort_order smallint not null default 0,
  active boolean not null default true,
  is_placeholder boolean not null default true
);

create table public.user_mission_claims (
  user_id uuid not null references auth.users(id) on delete cascade,
  mission_code text not null references public.mission_defs(code),
  activity_date date not null,
  claimed_at timestamptz not null default now(),
  primary key (user_id, mission_code, activity_date)
);

-- ------------------------------------------------------------------ AI
create table public.ai_config (
  id boolean primary key default true check (id),
  enabled boolean not null default false,          -- budget kill switch
  daily_requests_per_user int not null default 20,
  max_input_chars int not null default 600,
  global_daily_budget_micros bigint not null default 0, -- USD micros; 0 = no paid usage
  updated_at timestamptz not null default now()
);

-- Usage only; conversation text is NOT stored (privacy by default, spec §7).
create table public.ai_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  usage_date date not null,
  requests int not null default 0,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  cost_micros bigint not null default 0,
  primary key (user_id, usage_date)
);

-- ------------------------------------------------------------- analytics
create table public.analytics_events (
  id bigint generated always as identity primary key,
  event_name text not null,
  schema_version smallint not null default 1,
  pseudo_user_id text,   -- salted hash, never the auth id or e-mail
  props jsonb not null default '{}'::jsonb,
  is_test boolean not null default false,
  created_at timestamptz not null default now()
);
create index analytics_events_name_idx on public.analytics_events(event_name, created_at);

-- ------------------------------------------------------- staff & audit
create table public.staff_roles (
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.staff_role not null,
  granted_by uuid references auth.users(id) on delete set null,
  granted_at timestamptz not null default now(),
  primary key (user_id, role)
);

create table public.audit_logs (
  id bigint generated always as identity primary key,
  actor_id uuid references auth.users(id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create trigger audit_logs_no_update before update on public.audit_logs
  for each row execute function public.block_ledger_mutation();
