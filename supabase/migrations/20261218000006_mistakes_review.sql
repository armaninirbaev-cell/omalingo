-- Mistakes review (spec §6: "повторение ошибок и слов"). V1 scope: re-practise exercises the learner
-- answered wrongly in lessons. Spaced repetition proper (PROPOSED) can extend user_mistakes later
-- (e.g. due_at/interval columns) without breaking this contract.

create table public.user_mistakes (
  user_id uuid not null references auth.users(id) on delete cascade,
  exercise_id uuid not null references public.exercises(id) on delete cascade,
  language_code text not null references public.languages(code),
  wrong_count int not null default 1 check (wrong_count > 0),
  first_wrong_at timestamptz not null default now(),
  last_wrong_at timestamptz not null default now(),
  resolved_at timestamptz,
  primary key (user_id, exercise_id)
);
create index user_mistakes_open_idx on public.user_mistakes(user_id, language_code, last_wrong_at desc) where resolved_at is null;

create table public.review_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  language_code text not null references public.languages(code),
  client_key text not null check (char_length(client_key) between 8 and 80),
  exercise_ids uuid[] not null check (cardinality(exercise_ids) between 1 and 20),
  status public.attempt_status not null default 'in_progress',
  correct_count int not null default 0,
  xp_awarded int not null default 0,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (user_id, client_key)
);

create table public.review_answers (
  session_id uuid not null references public.review_sessions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  exercise_id uuid not null references public.exercises(id) on delete cascade,
  answer jsonb not null,
  is_correct boolean not null,
  created_at timestamptz not null default now(),
  primary key (session_id, exercise_id)
);

alter table public.user_mistakes enable row level security;
alter table public.user_mistakes force row level security;
alter table public.review_sessions enable row level security;
alter table public.review_sessions force row level security;
alter table public.review_answers enable row level security;
alter table public.review_answers force row level security;
grant select on public.user_mistakes, public.review_sessions, public.review_answers to authenticated;
create policy um_own on public.user_mistakes for select to authenticated using (user_id = auth.uid());
create policy rs_own on public.review_sessions for select to authenticated using (user_id = auth.uid());
create policy ra_own on public.review_answers for select to authenticated using (user_id = auth.uid());

insert into public.economy_config(key, int_value, note) values
  ('review_xp_per_correct', 1, 'PROPOSED: XP per correctly re-answered mistake; no coins for review'),
  ('review_session_size', 8, 'PROPOSED: max exercises per review session');

-- Record mistakes from lesson answers (trigger keeps submit_answer unchanged).
create or replace function private.record_mistake() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_lang text;
begin
  if new.is_correct then
    -- Answering correctly later (e.g. when replaying the lesson) also resolves the mistake.
    update public.user_mistakes set resolved_at = now()
     where user_id = new.user_id and exercise_id = new.exercise_id and resolved_at is null;
    return new;
  end if;
  select c.target_language_code into v_lang
    from public.lesson_attempts a join public.lessons l on l.id = a.lesson_id
    join public.levels lv on lv.id = l.level_id join public.courses c on c.id = lv.course_id
   where a.id = new.attempt_id;
  insert into public.user_mistakes(user_id, exercise_id, language_code)
  values (new.user_id, new.exercise_id, v_lang)
  on conflict (user_id, exercise_id) do update set
    wrong_count = public.user_mistakes.wrong_count + 1, last_wrong_at = now(), resolved_at = null;
  return new;
end $$;
create trigger exercise_attempts_record_mistake after insert on public.exercise_attempts
  for each row execute function private.record_mistake();

-- Count of open mistakes for the active language (shown on Home).
create or replace function public.get_review_summary(p_language text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := private.require_uid(); v_lang text;
begin
  v_lang := coalesce(p_language, (select active_language_code from public.profiles where id = uid));
  return jsonb_build_object(
    'language', v_lang,
    'open_mistakes', (select count(*) from public.user_mistakes where user_id = uid and language_code = v_lang and resolved_at is null),
    'resolved_mistakes', (select count(*) from public.user_mistakes where user_id = uid and language_code = v_lang and resolved_at is not null));
end $$;

create or replace function public.start_review(p_client_key text, p_language text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := private.require_uid();
  v_lang text;
  v_session public.review_sessions;
  v_ids uuid[];
begin
  select * into v_session from public.review_sessions where user_id = uid and client_key = p_client_key;
  if v_session.id is null then
    v_lang := coalesce(p_language, (select active_language_code from public.profiles where id = uid));
    -- Only exercises from published/archived (i.e. once-reviewed) versions; never drafts.
    select array_agg(exercise_id) into v_ids from (
      select m.exercise_id from public.user_mistakes m
        join public.exercises e on e.id = m.exercise_id
        join public.lesson_versions v on v.id = e.lesson_version_id
       where m.user_id = uid and m.language_code = v_lang and m.resolved_at is null
         and v.status in ('published', 'archived') and e.type <> 'speaking'
       order by m.last_wrong_at desc
       limit private.config_int('review_session_size', 8)) t;
    if v_ids is null then raise exception 'no_mistakes_to_review' using errcode = 'P0002'; end if;
    insert into public.review_sessions(user_id, language_code, client_key, exercise_ids)
    values (uid, v_lang, p_client_key, v_ids) returning * into v_session;
  end if;

  return jsonb_build_object(
    'session_id', v_session.id,
    'status', v_session.status,
    'exercises', (select jsonb_agg(jsonb_build_object(
        'id', e.id, 'type', e.type, 'skill', e.skill, 'prompt', e.prompt, 'hint', e.hint,
        'answered', ra.exercise_id is not null, 'is_correct', ra.is_correct
      ) order by array_position(v_session.exercise_ids, e.id))
      from public.exercises e
      left join public.review_answers ra on ra.session_id = v_session.id and ra.exercise_id = e.id
      where e.id = any(v_session.exercise_ids)));
end $$;

create or replace function public.submit_review_answer(p_session_id uuid, p_exercise_id uuid, p_answer jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := private.require_uid();
  v_session public.review_sessions;
  v_ex public.exercises;
  v_key public.exercise_keys;
  v_prev public.review_answers;
  v_correct boolean;
begin
  if p_answer is null or length(p_answer::text) > 1000 then
    raise exception 'invalid_answer' using errcode = '22023';
  end if;
  select * into v_session from public.review_sessions where id = p_session_id and user_id = uid;
  if v_session.id is null then raise exception 'attempt_not_found' using errcode = 'P0002'; end if;
  if not (p_exercise_id = any(v_session.exercise_ids)) then raise exception 'exercise_not_found' using errcode = 'P0002'; end if;
  select * into v_ex from public.exercises where id = p_exercise_id;
  select * into v_key from public.exercise_keys where exercise_id = p_exercise_id;

  select * into v_prev from public.review_answers where session_id = p_session_id and exercise_id = p_exercise_id;
  if v_prev.exercise_id is not null then
    v_correct := v_prev.is_correct;
  else
    if v_session.status <> 'in_progress' then raise exception 'attempt_closed' using errcode = '22023'; end if;
    v_correct := private.grade(v_ex.type, p_answer, v_key.accepted_answers);
    insert into public.review_answers(session_id, user_id, exercise_id, answer, is_correct)
    values (p_session_id, uid, p_exercise_id, p_answer, v_correct) on conflict do nothing;
    update public.user_mistakes set
      resolved_at = case when v_correct then now() else null end,
      wrong_count = wrong_count + case when v_correct then 0 else 1 end,
      last_wrong_at = case when v_correct then last_wrong_at else now() end
    where user_id = uid and exercise_id = p_exercise_id;
  end if;

  return jsonb_build_object('is_correct', v_correct, 'correct_answer', v_key.accepted_answers->0, 'explanation', v_key.explanation);
end $$;

create or replace function public.complete_review(p_session_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := private.require_uid();
  v_session public.review_sessions;
  v_answered int; v_correct int; v_xp int := 0;
  v_today date; v_streak public.streaks; v_new_count int; v_extended boolean := false;
begin
  select * into v_session from public.review_sessions where id = p_session_id and user_id = uid for update;
  if v_session.id is null then raise exception 'attempt_not_found' using errcode = 'P0002'; end if;

  if v_session.status = 'in_progress' then
    select count(*), count(*) filter (where is_correct) into v_answered, v_correct
      from public.review_answers where session_id = p_session_id;
    if v_answered < cardinality(v_session.exercise_ids) then
      raise exception 'lesson_incomplete' using errcode = '22023';
    end if;
    v_xp := v_correct * private.config_int('review_xp_per_correct', 1);
    perform private.grant_currency(uid, 'xp', v_xp, 'mistakes_review', 'review_session', p_session_id::text, 'review:' || p_session_id || ':xp');
    update public.language_profiles set xp_earned = xp_earned + v_xp where user_id = uid and language_code = v_session.language_code;

    -- A review with at least one correct answer is real practice: it counts as a learning day (PROPOSED).
    if v_correct > 0 then
      v_today := private.local_date(uid);
      insert into public.daily_activity(user_id, activity_date, xp_earned) values (uid, v_today, v_xp)
      on conflict (user_id, activity_date) do update set xp_earned = public.daily_activity.xp_earned + excluded.xp_earned;
      select * into v_streak from public.streaks where user_id = uid for update;
      if v_streak.last_activity_date is null or v_streak.last_activity_date < v_today - 1 then
        v_new_count := 1; v_extended := true;
      elsif v_streak.last_activity_date = v_today - 1 then
        v_new_count := v_streak.current_count + 1; v_extended := true;
      else
        v_new_count := greatest(v_streak.current_count, 1);
      end if;
      update public.streaks set current_count = v_new_count, longest_count = greatest(longest_count, v_new_count),
        last_activity_date = greatest(coalesce(last_activity_date, v_today), v_today), updated_at = now()
      where user_id = uid;
      if v_extended then perform private.log_event(uid, 'streak_extended', jsonb_build_object('count', v_new_count)); end if;
    end if;

    update public.review_sessions set status = 'completed', correct_count = v_correct, xp_awarded = v_xp, completed_at = now()
     where id = p_session_id returning * into v_session;
    perform private.recompute_stage(uid);
    perform private.log_event(uid, 'review_completed', jsonb_build_object('total', cardinality(v_session.exercise_ids), 'correct', v_correct));
  end if;

  return jsonb_build_object(
    'session_id', v_session.id,
    'correct', v_session.correct_count,
    'total', cardinality(v_session.exercise_ids),
    'xp_awarded', v_session.xp_awarded,
    'streak', (select current_count from public.streaks where user_id = uid),
    'streak_extended', v_extended,
    'open_mistakes', (select count(*) from public.user_mistakes where user_id = uid and language_code = v_session.language_code and resolved_at is null),
    'wallet', (select jsonb_build_object('xp', xp_total, 'lingo', lingo_coins) from public.wallets where user_id = uid));
end $$;

revoke all on function private.record_mistake() from public, anon, authenticated;
grant execute on function public.get_review_summary(text), public.start_review(text, text),
  public.submit_review_answer(uuid, uuid, jsonb), public.complete_review(uuid) to authenticated;
