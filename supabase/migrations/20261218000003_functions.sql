-- OMALINGO trusted server-side operations (spec §16 "Критические операции").
-- All are SECURITY DEFINER with a fixed search_path, re-check auth.uid(),
-- ownership and staff roles, and are idempotent where a client may retry.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table private.settings (
  key text primary key,
  value text not null
);
insert into private.settings(key, value)
values ('analytics_salt', encode(extensions.gen_random_bytes(32), 'hex'));

-- ======================================================= small helpers
create or replace function private.require_uid() returns uuid
language plpgsql stable as $$
declare uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  return uid;
end $$;

create or replace function private.config_int(p_key text, p_default int) returns int
language sql stable as $$
  select coalesce((select int_value from public.economy_config where key = p_key), p_default);
$$;

create or replace function private.local_date(p_user uuid) returns date
language sql stable as $$
  select (now() at time zone coalesce(
    (select timezone from public.profiles where id = p_user), 'UTC'))::date;
$$;

create or replace function private.pseudo_id(p_user uuid) returns text
language sql stable as $$
  select encode(extensions.digest(p_user::text || (select value from private.settings where key = 'analytics_salt'), 'sha256'), 'hex');
$$;

create or replace function private.log_event(p_user uuid, p_name text, p_props jsonb)
returns void language sql as $$
  insert into public.analytics_events(event_name, pseudo_user_id, props)
  values (p_name, case when p_user is null then null else private.pseudo_id(p_user) end, coalesce(p_props, '{}'::jsonb));
$$;

create or replace function public.normalize_answer(p text) returns text
language sql immutable as $$
  select btrim(regexp_replace(
    regexp_replace(
      translate(lower(coalesce(p, '')), '’‘`´“”', '''''''''""'),
      '[.,!?;:"«»()¡¿]', '', 'g'),
    '\s+', ' ', 'g'));
$$;
grant execute on function public.normalize_answer(text) to authenticated;

-- Validate IANA timezone on profile writes.
create or replace function private.validate_profile() returns trigger
language plpgsql as $$
begin
  if not exists (select 1 from pg_timezone_names where name = new.timezone) then
    raise exception 'invalid_timezone' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger profiles_validate before insert or update of timezone on public.profiles
  for each row execute function private.validate_profile();

-- ============================================== account bootstrap
create or replace function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles(id) values (new.id) on conflict do nothing;
  insert into public.wallets(user_id) values (new.id) on conflict do nothing;
  insert into public.streaks(user_id) values (new.id) on conflict do nothing;
  insert into public.avatars(user_id) values (new.id) on conflict do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_user();

-- ============================================== ledger (internal only)
create or replace function private.grant_currency(
  p_user uuid, p_currency public.currency, p_amount int,
  p_reason text, p_source_type text, p_source_id text, p_idem text
) returns boolean
language plpgsql security definer set search_path = public as $$
declare new_balance bigint;
begin
  if p_amount = 0 then return false; end if;
  -- Idempotency: the unique key makes a replay a no-op.
  if exists (select 1 from public.transactions where idempotency_key = p_idem) then
    return false;
  end if;
  if p_currency = 'xp' then
    update public.wallets set xp_total = xp_total + p_amount, updated_at = now()
      where user_id = p_user returning xp_total into new_balance;
  elsif p_currency = 'lingo' then
    update public.wallets set lingo_coins = lingo_coins + p_amount, updated_at = now()
      where user_id = p_user returning lingo_coins into new_balance;
  else
    update public.wallets set tickets = tickets + p_amount, updated_at = now()
      where user_id = p_user returning tickets into new_balance;
  end if;
  if new_balance is null then raise exception 'wallet_missing'; end if;
  insert into public.transactions(user_id, currency, amount, balance_after, reason, source_type, source_id, idempotency_key)
  values (p_user, p_currency, p_amount, new_balance, p_reason, p_source_type, p_source_id, p_idem);
  return true;
end $$;

-- ============================================== evolution
create or replace function private.recompute_stage(p_user uuid) returns public.evolution_stage
language plpgsql security definer set search_path = public as $$
declare
  v_xp bigint; v_lessons int; v_longest int; v_langs int; v_b1 boolean;
  v_current public.evolution_stage; v_best public.evolution_stage;
begin
  select xp_total into v_xp from public.wallets where user_id = p_user;
  select count(*) into v_lessons from public.user_lesson_progress where user_id = p_user;
  select longest_count into v_longest from public.streaks where user_id = p_user;
  select count(*) filter (where xp_earned > 0),
         bool_or(cefr >= 'B1' and cefr_source = 'verified')
    into v_langs, v_b1 from public.language_profiles where user_id = p_user;
  select stage into v_current from public.avatars where user_id = p_user for update;

  select r.stage into v_best from public.evolution_rules r
   where r.reachable
     and coalesce(v_xp,0) >= r.min_account_xp
     and coalesce(v_lessons,0) >= r.min_lessons_completed
     and coalesce(v_longest,0) >= r.min_longest_streak
     and coalesce(v_langs,0) >= r.min_language_profiles
     and (not r.requires_verified_b1 or coalesce(v_b1,false))
   order by r.sort_order desc limit 1;

  -- Stage never goes down.
  if v_best is not null and v_best > v_current then
    update public.avatars set stage = v_best where user_id = p_user;
    perform private.log_event(p_user, 'level_up', jsonb_build_object('stage', v_best));
    return v_best;
  end if;
  return v_current;
end $$;

-- ============================================== onboarding
create or replace function public.complete_onboarding(
  p_language text, p_display_name text, p_avatar_name text,
  p_timezone text, p_learning_goal text default null, p_ui_locale text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := private.require_uid();
  v_course uuid;
begin
  if not exists (select 1 from public.languages where code = p_language and status = 'available') then
    raise exception 'language_not_available' using errcode = '22023';
  end if;
  select id into v_course from public.courses
   where target_language_code = p_language and status = 'published'
   order by created_at limit 1;
  if v_course is null then
    raise exception 'course_not_available' using errcode = '22023';
  end if;

  update public.profiles set
    display_name = nullif(btrim(p_display_name), ''),
    timezone = coalesce(nullif(p_timezone, ''), timezone),
    learning_goal = p_learning_goal,
    ui_locale = coalesce(nullif(p_ui_locale, ''), ui_locale),
    active_language_code = p_language,
    onboarding_status = 'completed'
  where id = uid;

  update public.avatars set name = coalesce(nullif(btrim(p_avatar_name), ''), name) where user_id = uid;

  insert into public.language_profiles(user_id, language_code, course_id, cefr, cefr_source)
  values (uid, p_language, v_course, null, 'start_from_zero')
  on conflict (user_id, language_code) do update set course_id = coalesce(public.language_profiles.course_id, excluded.course_id);

  perform private.log_event(uid, 'onboarding_completed', jsonb_build_object('language', p_language));
  perform private.log_event(uid, 'language_added', jsonb_build_object('language', p_language));
  return jsonb_build_object('ok', true, 'course_id', v_course);
end $$;

-- Switch active language (adds a language profile; progress of others is kept).
create or replace function public.set_active_language(p_language text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := private.require_uid(); v_course uuid;
begin
  select id into v_course from public.courses
   where target_language_code = p_language and status = 'published' order by created_at limit 1;
  if v_course is null or not exists (select 1 from public.languages where code = p_language and status = 'available') then
    raise exception 'language_not_available' using errcode = '22023';
  end if;
  insert into public.language_profiles(user_id, language_code, course_id)
  values (uid, p_language, v_course)
  on conflict (user_id, language_code) do nothing;
  update public.profiles set active_language_code = p_language where id = uid;
  return jsonb_build_object('ok', true);
end $$;

-- ============================================== journey map
create or replace function private.course_sequence(p_course uuid)
returns table(lesson_id uuid, level_id uuid, idx bigint)
language sql stable as $$
  select l.id, l.level_id, row_number() over (order by lv.sort_order, l.sort_order)
  from public.lessons l
  join public.levels lv on lv.id = l.level_id
  where lv.course_id = p_course and lv.status = 'published' and l.published_version_id is not null;
$$;

create or replace function public.get_journey(p_language text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  uid uuid := private.require_uid();
  v_lang text; v_course uuid; v_next uuid; result jsonb;
begin
  v_lang := coalesce(p_language, (select active_language_code from public.profiles where id = uid));
  select course_id into v_course from public.language_profiles where user_id = uid and language_code = v_lang;
  if v_course is null then
    return jsonb_build_object('language', v_lang, 'course', null, 'worlds', '[]'::jsonb);
  end if;

  select s.lesson_id into v_next from private.course_sequence(v_course) s
   where not exists (select 1 from public.user_lesson_progress p where p.user_id = uid and p.lesson_id = s.lesson_id)
   order by s.idx limit 1;

  select jsonb_build_object(
    'language', v_lang,
    'course', (select jsonb_build_object('id', c.id, 'title', c.title, 'cefr', c.cefr, 'is_seed', c.is_seed)
               from public.courses c where c.id = v_course),
    'next_lesson_id', v_next,
    'worlds', coalesce((
      select jsonb_agg(jsonb_build_object(
        'code', w.code,
        'sort_order', w.sort_order,
        'levels', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', lv.id, 'title', lv.title, 'description', lv.description, 'sort_order', lv.sort_order,
            'lessons', coalesce((
              select jsonb_agg(jsonb_build_object(
                'id', l.id, 'sort_order', l.sort_order,
                'title', v.title, 'objective', v.objective,
                'xp_reward', v.xp_reward, 'coin_reward', v.coin_reward,
                'state', case
                  when p.lesson_id is not null then 'completed'
                  when l.id = v_next then 'available'
                  else 'locked' end,
                'best_score', p.best_score
              ) order by l.sort_order)
              from public.lessons l
              join public.lesson_versions v on v.id = l.published_version_id
              left join public.user_lesson_progress p on p.user_id = uid and p.lesson_id = l.id
              where l.level_id = lv.id), '[]'::jsonb)
          ) order by lv.sort_order)
          from public.levels lv
          where lv.course_id = v_course and lv.world_code = w.code and lv.status = 'published'), '[]'::jsonb)
      ) order by w.sort_order)
      from public.worlds w), '[]'::jsonb)
  ) into result;
  return result;
end $$;

-- ============================================== lessons
create or replace function public.start_lesson(p_lesson_id uuid, p_client_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := private.require_uid();
  v_attempt public.lesson_attempts;
  v_version public.lesson_versions;
  v_course uuid; v_idx bigint; v_total int;
begin
  -- Idempotent retry with the same client key returns the same attempt.
  select * into v_attempt from public.lesson_attempts where user_id = uid and client_key = p_client_key;

  if v_attempt.id is null then
    select v.* into v_version from public.lessons l
      join public.lesson_versions v on v.id = l.published_version_id
     where l.id = p_lesson_id and v.status = 'published';
    if v_version.id is null then
      raise exception 'lesson_not_found' using errcode = 'P0002';
    end if;
    select lv.course_id into v_course from public.lessons l join public.levels lv on lv.id = l.level_id where l.id = p_lesson_id;
    if not exists (select 1 from public.language_profiles where user_id = uid and course_id = v_course) then
      raise exception 'course_not_enrolled' using errcode = '42501';
    end if;
    -- Unlock rule (server-side): every earlier lesson of the course must be completed.
    select idx into v_idx from private.course_sequence(v_course) where lesson_id = p_lesson_id;
    if v_idx is null then raise exception 'lesson_not_found' using errcode = 'P0002'; end if;
    if exists (select 1 from private.course_sequence(v_course) s
               where s.idx < v_idx and not exists (
                 select 1 from public.user_lesson_progress p where p.user_id = uid and p.lesson_id = s.lesson_id)) then
      raise exception 'lesson_locked' using errcode = '42501';
    end if;
    select count(*) into v_total from public.exercises where lesson_version_id = v_version.id;
    if v_total = 0 then raise exception 'lesson_empty' using errcode = 'P0002'; end if;

    insert into public.lesson_attempts(user_id, lesson_id, lesson_version_id, client_key, total_exercises)
    values (uid, p_lesson_id, v_version.id, p_client_key, v_total)
    returning * into v_attempt;
    perform private.log_event(uid, 'lesson_started', jsonb_build_object('lesson_version_id', v_version.id));
  else
    select * into v_version from public.lesson_versions where id = v_attempt.lesson_version_id;
  end if;

  return jsonb_build_object(
    'attempt_id', v_attempt.id,
    'status', v_attempt.status,
    'lesson', jsonb_build_object('id', p_lesson_id, 'version_id', v_version.id, 'version', v_version.version,
                                 'title', v_version.title, 'objective', v_version.objective, 'cefr', v_version.cefr),
    'exercises', (select jsonb_agg(jsonb_build_object(
        'id', e.id, 'type', e.type, 'skill', e.skill, 'prompt', e.prompt, 'hint', e.hint,
        'answered', ea.id is not null, 'is_correct', ea.is_correct
      ) order by e.sort_order)
      from public.exercises e
      left join public.exercise_attempts ea on ea.attempt_id = v_attempt.id and ea.exercise_id = e.id
      where e.lesson_version_id = v_version.id)
  );
end $$;

create or replace function private.grade(p_type public.exercise_type, p_answer jsonb, p_accepted jsonb)
returns boolean language plpgsql immutable as $$
declare v_given text;
begin
  case p_type
    when 'multiple_choice', 'listening_choice' then
      v_given := p_answer->>'choice';
      return v_given is not null and p_accepted ? v_given;
    when 'text_input' then
      v_given := public.normalize_answer(p_answer->>'text');
    when 'word_order' then
      if jsonb_typeof(p_answer->'tokens') <> 'array' then return false; end if;
      select public.normalize_answer(string_agg(t, ' ' order by ord))
        into v_given from jsonb_array_elements_text(p_answer->'tokens') with ordinality as x(t, ord);
    else
      raise exception 'exercise_type_not_supported' using errcode = '0A000';
  end case;
  return v_given <> '' and exists (
    select 1 from jsonb_array_elements_text(p_accepted) a where public.normalize_answer(a) = v_given);
end $$;

create or replace function public.submit_answer(p_attempt_id uuid, p_exercise_id uuid, p_answer jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := private.require_uid();
  v_attempt public.lesson_attempts;
  v_ex public.exercises;
  v_key public.exercise_keys;
  v_prev public.exercise_attempts;
  v_correct boolean;
begin
  if p_answer is null or length(p_answer::text) > 1000 then
    raise exception 'invalid_answer' using errcode = '22023';
  end if;
  select * into v_attempt from public.lesson_attempts where id = p_attempt_id and user_id = uid;
  if v_attempt.id is null then raise exception 'attempt_not_found' using errcode = 'P0002'; end if;
  select * into v_ex from public.exercises where id = p_exercise_id and lesson_version_id = v_attempt.lesson_version_id;
  if v_ex.id is null then raise exception 'exercise_not_found' using errcode = 'P0002'; end if;
  select * into v_key from public.exercise_keys where exercise_id = v_ex.id;

  -- Replays return the first graded result (first answer counts).
  select * into v_prev from public.exercise_attempts where attempt_id = p_attempt_id and exercise_id = p_exercise_id;
  if v_prev.id is not null then
    v_correct := v_prev.is_correct;
  else
    if v_attempt.status <> 'in_progress' then raise exception 'attempt_closed' using errcode = '22023'; end if;
    v_correct := private.grade(v_ex.type, p_answer, v_key.accepted_answers);
    insert into public.exercise_attempts(attempt_id, user_id, exercise_id, answer, is_correct)
    values (p_attempt_id, uid, p_exercise_id, p_answer, v_correct)
    on conflict (attempt_id, exercise_id) do nothing;
  end if;

  -- After answering, the learner may see the correct answer and explanation.
  return jsonb_build_object(
    'is_correct', v_correct,
    'correct_answer', v_key.accepted_answers->0,
    'explanation', v_key.explanation);
end $$;

create or replace function public.complete_lesson(p_attempt_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := private.require_uid();
  v_attempt public.lesson_attempts;
  v_version public.lesson_versions;
  v_lang text;
  v_answered int; v_correct int; v_score numeric; v_passed boolean;
  v_first boolean := false; v_xp int := 0; v_coins int := 0;
  v_today date; v_streak public.streaks; v_new_count int;
  v_stage_before public.evolution_stage; v_stage_after public.evolution_stage;
  v_streak_extended boolean := false;
begin
  select * into v_attempt from public.lesson_attempts where id = p_attempt_id and user_id = uid for update;
  if v_attempt.id is null then raise exception 'attempt_not_found' using errcode = 'P0002'; end if;
  select * into v_version from public.lesson_versions where id = v_attempt.lesson_version_id;

  if v_attempt.status = 'in_progress' then
    select count(*), count(*) filter (where is_correct) into v_answered, v_correct
      from public.exercise_attempts where attempt_id = p_attempt_id;
    if v_answered < v_attempt.total_exercises then
      raise exception 'lesson_incomplete' using errcode = '22023';
    end if;
    v_score := round(v_correct::numeric / v_attempt.total_exercises, 3);
    v_passed := v_score * 100 >= private.config_int('pass_threshold_pct', 60);
    v_today := private.local_date(uid);
    select stage into v_stage_before from public.avatars where user_id = uid;
    select c.target_language_code into v_lang from public.lessons l
      join public.levels lv on lv.id = l.level_id join public.courses c on c.id = lv.course_id
     where l.id = v_attempt.lesson_id;

    -- Skill points for correct answers (account stats MIND/EAR/VOICE are derived from these).
    update public.language_profiles lp set
      vocabulary_points = vocabulary_points + coalesce(s.vocabulary, 0),
      grammar_points = grammar_points + coalesce(s.grammar, 0),
      listening_points = listening_points + coalesce(s.listening, 0),
      speaking_points = speaking_points + coalesce(s.speaking, 0),
      reading_points = reading_points + coalesce(s.reading, 0),
      writing_points = writing_points + coalesce(s.writing, 0)
    from (
      select count(*) filter (where e.skill = 'vocabulary') vocabulary,
             count(*) filter (where e.skill = 'grammar') grammar,
             count(*) filter (where e.skill = 'listening') listening,
             count(*) filter (where e.skill = 'speaking') speaking,
             count(*) filter (where e.skill = 'reading') reading,
             count(*) filter (where e.skill = 'writing') writing
      from public.exercise_attempts ea join public.exercises e on e.id = ea.exercise_id
      where ea.attempt_id = p_attempt_id and ea.is_correct
    ) s
    where lp.user_id = uid and lp.language_code = v_lang;

    if v_passed then
      v_first := not exists (select 1 from public.user_lesson_progress where user_id = uid and lesson_id = v_attempt.lesson_id);
      if v_first then
        v_xp := v_version.xp_reward; v_coins := v_version.coin_reward;
      else
        v_xp := private.config_int('repeat_lesson_xp', 2); v_coins := 0;
      end if;

      insert into public.user_lesson_progress(user_id, lesson_id, best_score)
      values (uid, v_attempt.lesson_id, v_score)
      on conflict (user_id, lesson_id) do update set
        best_score = greatest(public.user_lesson_progress.best_score, excluded.best_score),
        times_completed = public.user_lesson_progress.times_completed + 1,
        last_completed_at = now();

      perform private.grant_currency(uid, 'xp', v_xp, 'lesson_completed', 'lesson_attempt', p_attempt_id::text, 'lesson:' || p_attempt_id || ':xp');
      perform private.grant_currency(uid, 'lingo', v_coins, 'lesson_completed', 'lesson_attempt', p_attempt_id::text, 'lesson:' || p_attempt_id || ':lingo');
      update public.language_profiles set xp_earned = xp_earned + v_xp where user_id = uid and language_code = v_lang;

      insert into public.daily_activity(user_id, activity_date, lessons_completed, perfect_lessons, xp_earned)
      values (uid, v_today, 1, case when v_score = 1 then 1 else 0 end, v_xp)
      on conflict (user_id, activity_date) do update set
        lessons_completed = public.daily_activity.lessons_completed + 1,
        perfect_lessons = public.daily_activity.perfect_lessons + excluded.perfect_lessons,
        xp_earned = public.daily_activity.xp_earned + excluded.xp_earned;

      -- Streak: counted on the learner's local calendar day.
      select * into v_streak from public.streaks where user_id = uid for update;
      if v_streak.last_activity_date is null or v_streak.last_activity_date < v_today - 1 then
        v_new_count := 1; v_streak_extended := true;
      elsif v_streak.last_activity_date = v_today - 1 then
        v_new_count := v_streak.current_count + 1; v_streak_extended := true;
      else
        -- same day, or the local date moved backwards (timezone travel): unchanged
        v_new_count := greatest(v_streak.current_count, 1);
      end if;
      update public.streaks set
        current_count = v_new_count,
        longest_count = greatest(longest_count, v_new_count),
        last_activity_date = greatest(coalesce(last_activity_date, v_today), v_today),
        updated_at = now()
      where user_id = uid;
      if v_streak_extended then
        perform private.log_event(uid, 'streak_extended', jsonb_build_object('count', v_new_count));
      end if;
    end if;

    update public.lesson_attempts set
      status = 'completed', correct_count = v_correct, score = v_score, passed = v_passed,
      xp_awarded = v_xp, coins_awarded = v_coins, completed_at = now()
    where id = p_attempt_id
    returning * into v_attempt;

    v_stage_after := private.recompute_stage(uid);
    perform private.log_event(uid, 'lesson_completed', jsonb_build_object(
      'lesson_version_id', v_attempt.lesson_version_id, 'passed', v_passed, 'score', v_score, 'first', v_first));
  else
    select stage into v_stage_after from public.avatars where user_id = uid;
    v_stage_before := v_stage_after;
    v_first := false;
  end if;

  return jsonb_build_object(
    'attempt_id', v_attempt.id,
    'passed', v_attempt.passed,
    'score', v_attempt.score,
    'correct', v_attempt.correct_count,
    'total', v_attempt.total_exercises,
    'xp_awarded', v_attempt.xp_awarded,
    'coins_awarded', v_attempt.coins_awarded,
    'first_completion', v_first,
    'streak', (select current_count from public.streaks where user_id = uid),
    'streak_extended', v_streak_extended,
    'stage_before', v_stage_before,
    'stage', v_stage_after,
    'wallet', (select jsonb_build_object('xp', xp_total, 'lingo', lingo_coins) from public.wallets where user_id = uid)
  );
end $$;

-- ============================================== home & missions
create or replace function public.get_home() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  uid uuid := private.require_uid();
  v_today date := private.local_date(uid);
  v_streak public.streaks;
  v_act public.daily_activity;
begin
  select * into v_streak from public.streaks where user_id = uid;
  select * into v_act from public.daily_activity where user_id = uid and activity_date = v_today;
  return jsonb_build_object(
    'today', v_today,
    'profile', (select jsonb_build_object('display_name', display_name, 'ui_locale', ui_locale, 'timezone', timezone,
                  'onboarding_status', onboarding_status, 'active_language', active_language_code,
                  'learning_goal', learning_goal, 'daily_goal_minutes', daily_goal_minutes)
                from public.profiles where id = uid),
    'wallet', (select jsonb_build_object('xp', xp_total, 'lingo', lingo_coins, 'tickets', tickets) from public.wallets where user_id = uid),
    'streak', jsonb_build_object(
      -- A streak is "alive" if the last learning day is today or yesterday (local).
      'current', case when v_streak.last_activity_date >= v_today - 1 then v_streak.current_count else 0 end,
      'longest', coalesce(v_streak.longest_count, 0),
      'done_today', coalesce(v_streak.last_activity_date >= v_today, false)),
    'avatar', (select jsonb_build_object('name', a.name, 'stage', a.stage, 'species', a.species, 'asset_key', a.asset_key)
               from public.avatars a where a.user_id = uid),
    'stats', (select jsonb_build_object(
                'mind', coalesce(sum(vocabulary_points + grammar_points + reading_points + writing_points), 0),
                'ear', coalesce(sum(listening_points), 0),
                'voice', coalesce(sum(speaking_points), 0),
                'spirit', coalesce(v_streak.longest_count, 0))
              from public.language_profiles where user_id = uid),
    'languages', coalesce((select jsonb_agg(jsonb_build_object('code', language_code, 'cefr', cefr,
                  'cefr_source', cefr_source, 'xp', xp_earned) order by created_at)
                from public.language_profiles where user_id = uid), '[]'::jsonb),
    'missions', coalesce((select jsonb_agg(jsonb_build_object(
        'code', m.code, 'title_key', m.title_key, 'metric', m.metric, 'target', m.target,
        'xp_reward', m.xp_reward, 'coin_reward', m.coin_reward,
        'progress', least(m.target, case m.metric
            when 'lessons_completed' then coalesce(v_act.lessons_completed, 0)
            when 'perfect_lessons' then coalesce(v_act.perfect_lessons, 0)
            else coalesce(v_act.xp_earned, 0) end),
        'claimed', c.user_id is not null
      ) order by m.sort_order)
      from public.mission_defs m
      left join public.user_mission_claims c on c.user_id = uid and c.mission_code = m.code and c.activity_date = v_today
      where m.active), '[]'::jsonb)
  );
end $$;

create or replace function public.claim_mission_reward(p_mission_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := private.require_uid();
  v_today date := private.local_date(uid);
  v_def public.mission_defs;
  v_act public.daily_activity;
  v_progress int;
  v_inserted int;
begin
  select * into v_def from public.mission_defs where code = p_mission_code and active;
  if v_def.code is null then raise exception 'mission_not_found' using errcode = 'P0002'; end if;
  select * into v_act from public.daily_activity where user_id = uid and activity_date = v_today;
  v_progress := case v_def.metric
    when 'lessons_completed' then coalesce(v_act.lessons_completed, 0)
    when 'perfect_lessons' then coalesce(v_act.perfect_lessons, 0)
    else coalesce(v_act.xp_earned, 0) end;
  if v_progress < v_def.target then
    raise exception 'mission_not_completed' using errcode = '22023';
  end if;

  insert into public.user_mission_claims(user_id, mission_code, activity_date)
  values (uid, p_mission_code, v_today) on conflict do nothing;
  get diagnostics v_inserted = row_count;

  if v_inserted = 1 then
    perform private.grant_currency(uid, 'xp', v_def.xp_reward, 'daily_mission', 'mission', p_mission_code,
      'mission:' || p_mission_code || ':' || v_today || ':' || uid || ':xp');
    perform private.grant_currency(uid, 'lingo', v_def.coin_reward, 'daily_mission', 'mission', p_mission_code,
      'mission:' || p_mission_code || ':' || v_today || ':' || uid || ':lingo');
    perform private.recompute_stage(uid);
    perform private.log_event(uid, 'daily_completed', jsonb_build_object('mission', p_mission_code));
  end if;

  return jsonb_build_object(
    'claimed', true, 'newly_claimed', v_inserted = 1,
    'xp_awarded', case when v_inserted = 1 then v_def.xp_reward else 0 end,
    'coins_awarded', case when v_inserted = 1 then v_def.coin_reward else 0 end,
    'wallet', (select jsonb_build_object('xp', xp_total, 'lingo', lingo_coins) from public.wallets where user_id = uid));
end $$;

-- ============================================== analytics (client events)
create or replace function public.track_event(p_name text, p_props jsonb default '{}'::jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  -- Allow-list of client-originated events; server-side events are logged by the RPCs themselves.
  if p_name not in ('app_open','onboarding_started','paywall_viewed','ai_session_started',
                    'ai_session_completed','ai_session_failed','lesson_error') then
    raise exception 'event_not_allowed' using errcode = '22023';
  end if;
  if length(coalesce(p_props, '{}'::jsonb)::text) > 2000 then
    raise exception 'event_too_large' using errcode = '22023';
  end if;
  perform private.log_event(uid, p_name, p_props);
end $$;

-- ============================================== account deletion
create or replace function public.delete_my_account(p_confirm text) returns jsonb
language plpgsql security definer set search_path = public, auth as $$
declare uid uuid := private.require_uid();
begin
  if p_confirm is distinct from 'DELETE' then
    raise exception 'confirmation_required' using errcode = '22023';
  end if;
  if exists (select 1 from public.staff_roles where user_id = uid and role = 'owner') then
    raise exception 'owner_cannot_self_delete' using errcode = '42501';
  end if;
  -- Analytics rows are already pseudonymous (salted hash) and keep no link to the deleted account.
  perform private.log_event(null, 'account_deleted', '{}'::jsonb);
  delete from auth.users where id = uid;  -- cascades to all user-owned rows, revokes sessions
  return jsonb_build_object('deleted', true);
end $$;

-- ============================================== staff: content workflow
create or replace function private.audit(p_action text, p_type text, p_id text, p_details jsonb)
returns void language sql security definer set search_path = public as $$
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, details)
  values (auth.uid(), p_action, p_type, p_id, coalesce(p_details, '{}'::jsonb));
$$;

create or replace function public.submit_for_review(p_version_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.lesson_versions;
begin
  perform private.require_uid();
  if not public.has_staff_role(array['admin','content_editor']::public.staff_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.lesson_versions set status = 'review', submitted_at = now()
   where id = p_version_id and status = 'draft' returning * into v;
  if v.id is null then raise exception 'version_not_in_draft' using errcode = '22023'; end if;
  perform private.audit('submit_for_review', 'lesson_version', p_version_id::text, jsonb_build_object('version', v.version));
  return jsonb_build_object('ok', true, 'status', v.status);
end $$;

create or replace function public.return_to_draft(p_version_id uuid, p_comment text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.lesson_versions;
begin
  perform private.require_uid();
  if not public.has_staff_role(array['admin','reviewer']::public.staff_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.lesson_versions set status = 'draft', submitted_at = null
   where id = p_version_id and status = 'review' returning * into v;
  if v.id is null then raise exception 'version_not_in_review' using errcode = '22023'; end if;
  perform private.audit('return_to_draft', 'lesson_version', p_version_id::text, jsonb_build_object('comment', p_comment));
  return jsonb_build_object('ok', true, 'status', v.status);
end $$;

create or replace function public.publish_lesson_version(p_version_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.lesson_versions; v_prev uuid; v_bad int;
begin
  perform private.require_uid();
  if not public.has_staff_role(array['admin','reviewer']::public.staff_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v from public.lesson_versions where id = p_version_id for update;
  if v.id is null or v.status <> 'review' then
    raise exception 'version_not_in_review' using errcode = '22023';
  end if;
  -- Integrity: at least one exercise, every exercise has an answer key, no unsupported types.
  if not exists (select 1 from public.exercises where lesson_version_id = v.id) then
    raise exception 'version_has_no_exercises' using errcode = '22023';
  end if;
  select count(*) into v_bad from public.exercises e
    left join public.exercise_keys k on k.exercise_id = e.id
   where e.lesson_version_id = v.id and (k.exercise_id is null or e.type = 'speaking');
  if v_bad > 0 then raise exception 'version_has_invalid_exercises' using errcode = '22023'; end if;

  select published_version_id into v_prev from public.lessons where id = v.lesson_id for update;
  if v_prev is not null then
    update public.lesson_versions set status = 'archived' where id = v_prev;
  end if;
  update public.lesson_versions set status = 'published', published_at = now(), published_by = auth.uid()
   where id = v.id;
  update public.lessons set published_version_id = v.id where id = v.lesson_id;
  perform private.audit('publish', 'lesson_version', v.id::text,
    jsonb_build_object('lesson_id', v.lesson_id, 'version', v.version, 'previous', v_prev));
  perform private.log_event(null, 'content_published', jsonb_build_object('lesson_version_id', v.id));
  return jsonb_build_object('ok', true, 'status', 'published', 'version', v.version);
end $$;

-- Create a new editable draft for a lesson, copying the latest version's content and keys.
create or replace function public.create_lesson_draft(p_lesson_id uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_src public.lesson_versions; v_new uuid; v_next int;
begin
  perform private.require_uid();
  if not public.has_staff_role(array['admin','content_editor']::public.staff_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if exists (select 1 from public.lesson_versions where lesson_id = p_lesson_id and status in ('draft','review')) then
    raise exception 'draft_already_exists' using errcode = '22023';
  end if;
  select * into v_src from public.lesson_versions where lesson_id = p_lesson_id order by version desc limit 1;
  select coalesce(max(version), 0) + 1 into v_next from public.lesson_versions where lesson_id = p_lesson_id;
  insert into public.lesson_versions(lesson_id, version, title, objective, cefr, xp_reward, coin_reward, source, created_by)
  values (p_lesson_id, v_next, coalesce(v_src.title, 'New lesson'), coalesce(v_src.objective, 'Objective'),
          coalesce(v_src.cefr, 'A1'), coalesce(v_src.xp_reward, 10), coalesce(v_src.coin_reward, 5), v_src.source, auth.uid())
  returning id into v_new;
  if v_src.id is not null then
    with src as (
      select e.*, gen_random_uuid() as new_id from public.exercises e where e.lesson_version_id = v_src.id
    ), ins as (
      insert into public.exercises(id, lesson_version_id, sort_order, type, skill, prompt, hint, difficulty)
      select new_id, v_new, sort_order, type, skill, prompt, hint, difficulty from src returning id
    )
    insert into public.exercise_keys(exercise_id, accepted_answers, explanation)
    select s.new_id, k.accepted_answers, k.explanation
      from src s join public.exercise_keys k on k.exercise_id = s.id;
  end if;
  perform private.audit('create_draft', 'lesson', p_lesson_id::text, jsonb_build_object('version', v_next));
  return v_new;
end $$;

create or replace function public.grant_staff_role(p_user uuid, p_role public.staff_role) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform private.require_uid();
  if not exists (select 1 from public.staff_roles where user_id = auth.uid() and role = 'owner') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_user = auth.uid() then raise exception 'cannot_grant_self' using errcode = '42501'; end if;
  insert into public.staff_roles(user_id, role, granted_by) values (p_user, p_role, auth.uid()) on conflict do nothing;
  perform private.audit('grant_role', 'user', p_user::text, jsonb_build_object('role', p_role));
end $$;

-- Aggregated analytics only (no per-user data) for analyst/admin.
create or replace function public.analytics_summary(p_days int default 7) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform private.require_uid();
  if not public.has_staff_role(array['admin','analyst']::public.staff_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'days', p_days,
    'events', coalesce((select jsonb_agg(jsonb_build_object('event', event_name, 'count', n, 'unique_users', u) order by n desc)
      from (select event_name, count(*) n, count(distinct pseudo_user_id) u from public.analytics_events
            where created_at >= now() - make_interval(days => p_days) and not is_test group by event_name) t), '[]'::jsonb),
    'learners', (select count(*) from public.profiles where onboarding_status = 'completed'),
    'lessons_completed', (select count(*) from public.lesson_attempts where status = 'completed' and passed
                          and completed_at >= now() - make_interval(days => p_days))
  );
end $$;

-- ============================================== AI quota (service role only)
create or replace function public.ai_reserve_request(p_user uuid, p_input_chars int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cfg public.ai_config; v_today date := private.local_date(p_user); v_used int; v_spent bigint;
begin
  select * into cfg from public.ai_config where id;
  if cfg.id is null or not cfg.enabled then
    return jsonb_build_object('allowed', false, 'reason', 'ai_disabled');
  end if;
  if p_input_chars > cfg.max_input_chars then
    return jsonb_build_object('allowed', false, 'reason', 'input_too_long', 'max_input_chars', cfg.max_input_chars);
  end if;
  select coalesce(sum(cost_micros), 0) into v_spent from public.ai_usage where usage_date = current_date;
  if v_spent >= cfg.global_daily_budget_micros and cfg.global_daily_budget_micros > 0 then
    return jsonb_build_object('allowed', false, 'reason', 'budget_exhausted');
  end if;
  insert into public.ai_usage(user_id, usage_date, requests) values (p_user, v_today, 1)
  on conflict (user_id, usage_date) do update set requests = public.ai_usage.requests + 1
  where public.ai_usage.requests < cfg.daily_requests_per_user
  returning requests into v_used;
  if v_used is null then
    return jsonb_build_object('allowed', false, 'reason', 'daily_limit', 'limit', cfg.daily_requests_per_user);
  end if;
  return jsonb_build_object('allowed', true, 'used', v_used, 'limit', cfg.daily_requests_per_user);
end $$;

create or replace function public.ai_record_usage(p_user uuid, p_in int, p_out int, p_cost_micros bigint) returns void
language sql security definer set search_path = public as $$
  update public.ai_usage set input_tokens = input_tokens + greatest(p_in, 0),
    output_tokens = output_tokens + greatest(p_out, 0), cost_micros = cost_micros + greatest(p_cost_micros, 0)
  where user_id = p_user and usage_date = private.local_date(p_user);
$$;

-- ============================================== grants

revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function
  public.complete_onboarding(text, text, text, text, text, text),
  public.set_active_language(text),
  public.get_journey(text),
  public.start_lesson(uuid, text),
  public.submit_answer(uuid, uuid, jsonb),
  public.complete_lesson(uuid),
  public.get_home(),
  public.claim_mission_reward(text),
  public.track_event(text, jsonb),
  public.delete_my_account(text),
  public.submit_for_review(uuid),
  public.return_to_draft(uuid, text),
  public.publish_lesson_version(uuid),
  public.create_lesson_draft(uuid),
  public.grant_staff_role(uuid, public.staff_role),
  public.analytics_summary(int)
to authenticated;
revoke all on function public.ai_reserve_request(uuid, int), public.ai_record_usage(uuid, int, int, bigint)
  from public, anon, authenticated;
grant execute on function public.ai_reserve_request(uuid, int), public.ai_record_usage(uuid, int, int, bigint)
  to service_role;
