-- FIRST STEPS, part 3: server grading of the 8 lesson types + lesson mastery rule (D37).
-- Port of closed_grade() from the package's mentor.py (exact, never trusts a client verdict), extended with:
--  * order/word_builder: also correct when the visible token TEXT sequence matches (duplicate letters swapped);
--  * open tasks (writing/speaking): deterministic match against accepted_patterns, <name> = any 1–2 word name.
--    Patterns are examples, not exhaustive: an unmatched answer is "retry" now and can be re-graded by the
--    rubric-based AI mentor later. Pronunciation is never scored from a transcript.
--  * evidence per attempt: writing → 'text'; speaking voice → 'transcript'; speaking typed → 'text_fallback'
--    (practice only: counts for the lesson, not for speaking mastery).

alter table public.exercise_attempts add column if not exists evidence text
  check (evidence is null or evidence in ('text', 'transcript', 'text_fallback'));
alter table public.user_lesson_progress add column if not exists mastered boolean not null default false;

create or replace function private.norm_open(p text) returns text
language sql immutable as $$
  select btrim(regexp_replace(regexp_replace(
    translate(lower(coalesce(p, '')), '’‘`´', ''''''''''),
    '[.,!?;:"«»()¡¿…]', ' ', 'g'), '\s+', ' ', 'g'));
$$;

/** Does a free answer match one of the accepted patterns? Lists ("cat, dog") match in any order. */
create or replace function private.open_matches(p_given text, p_patterns jsonb) returns boolean
language plpgsql immutable as $$
declare pat text; rx text; g text := private.norm_open(p_given); items_g text[]; items_p text[];
  name_rx constant text := '[[:alpha:]][[:alpha:]''-]{0,29}( [[:alpha:]][[:alpha:]''-]{0,29})?';
begin
  if g = '' or length(g) > 300 then return false; end if;
  for pat in select jsonb_array_elements_text(p_patterns) loop
    rx := private.norm_open(replace(pat, '<name>', 'zzname'));
    rx := regexp_replace(rx, '([\\^$.|?*+()\[\]{}])', '\\\1', 'g');
    rx := replace(rx, 'zzname', name_rx);
    if g ~ ('^' || rx || '$') then return true; end if;
    if position(',' in pat) > 0 and position('<name>' in pat) = 0 then
      select array_agg(x order by x) into items_p from (
        select btrim(private.norm_open(t)) x from regexp_split_to_table(pat, ',') t) s where x <> '';
      select array_agg(x order by x) into items_g from (
        select btrim(t) x from regexp_split_to_table(regexp_replace(lower(coalesce(p_given, '')), '\s+and\s+', ',', 'g'), ',') t0,
          lateral (select private.norm_open(t0) t) s0) s where x <> '';
      if items_g = items_p then return true; end if;
    end if;
  end loop;
  return false;
end $$;

/** Grades a FIRST STEPS answer against the structured key. p_prompt is the learner DTO (token texts). */
create or replace function private.grade_structured(p_type public.exercise_type, p_answer jsonb, p_key jsonb, p_prompt jsonb)
returns boolean language plpgsql immutable as $$
declare ids text[]; key_ids text[]; texts text; key_texts text; n int;
begin
  if jsonb_typeof(p_answer) <> 'object' then return false; end if;
  case p_type
    when 'single_choice', 'fill_gap', 'picture_choice' then
      return jsonb_typeof(p_answer->'option_id') = 'string' and p_answer->>'option_id' = p_key->>'option_id';
    when 'true_false' then
      return jsonb_typeof(p_answer->'value') = 'boolean' and (p_answer->'value') = (p_key->'value');
    when 'order', 'word_builder' then
      if jsonb_typeof(p_answer->'token_ids') <> 'array' then return false; end if;
      select array_agg(x order by o) into ids from jsonb_array_elements_text(p_answer->'token_ids') with ordinality t(x, o);
      select array_agg(x order by o) into key_ids from jsonb_array_elements_text(p_key->'token_ids') with ordinality t(x, o);
      n := jsonb_array_length(p_prompt->'tokens');
      -- every visible token exactly once
      if coalesce(array_length(ids, 1), 0) <> n or (select count(distinct x) from unnest(ids) x) <> n
         or exists (select 1 from unnest(ids) x where x not in (select t->>'id' from jsonb_array_elements(p_prompt->'tokens') t)) then
        return false;
      end if;
      if ids = key_ids then return true; end if;
      select string_agg((select t->>'text' from jsonb_array_elements(p_prompt->'tokens') t where t->>'id' = x), '' order by o)
        into texts from unnest(ids) with ordinality u(x, o);
      select string_agg((select t->>'text' from jsonb_array_elements(p_prompt->'tokens') t where t->>'id' = x), '' order by o)
        into key_texts from unnest(key_ids) with ordinality u(x, o);
      return texts = key_texts;
    when 'match' then
      if jsonb_typeof(p_answer->'pairs') <> 'array'
         or jsonb_array_length(p_answer->'pairs') <> jsonb_array_length(p_key->'pairs')
         or exists (select 1 from jsonb_array_elements(p_answer->'pairs') p
                     where jsonb_typeof(p) <> 'array' or jsonb_array_length(p) <> 2
                        or jsonb_typeof(p->0) <> 'string' or jsonb_typeof(p->1) <> 'string') then
        return false;
      end if;
      return (select array_agg(p::text order by p::text) from jsonb_array_elements(p_answer->'pairs') p)
           = (select array_agg(p::text order by p::text) from jsonb_array_elements(p_key->'pairs') p);
    when 'writing' then
      return jsonb_typeof(p_answer->'text') = 'string'
         and length(p_answer->>'text') <= least(coalesce((p_prompt->>'max_chars')::int, 300), 300)
         and private.open_matches(p_answer->>'text', p_key->'accepted_patterns');
    when 'speaking' then
      if jsonb_typeof(p_answer->'texts') = 'array' then
        if jsonb_array_length(p_answer->'texts') not between 1 and 5 then return false; end if;
        return exists (select 1 from jsonb_array_elements_text(p_answer->'texts') g
                        where private.open_matches(g, p_key->'accepted_patterns'));
      end if;
      return jsonb_typeof(p_answer->'text') = 'string' and private.open_matches(p_answer->>'text', p_key->'accepted_patterns');
    else
      raise exception 'exercise_type_not_supported' using errcode = '0A000';
  end case;
end $$;

revoke all on function private.norm_open(text), private.open_matches(text, jsonb),
  private.grade_structured(public.exercise_type, jsonb, jsonb, jsonb) from public, anon, authenticated;

create or replace function public.submit_answer(p_attempt_id uuid, p_exercise_id uuid, p_answer jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := private.require_uid();
  v_attempt public.lesson_attempts;
  v_ex public.exercises;
  v_key public.exercise_keys;
  v_prev public.exercise_attempts;
  v_correct boolean;
  v_evidence text;
  v_loc text;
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
    if v_key.answer is not null then
      v_correct := private.grade_structured(v_ex.type, p_answer, v_key.answer, v_ex.prompt);
    else
      v_correct := private.grade(v_ex.type, p_answer, v_key.accepted_answers);
    end if;
    v_evidence := case
      when v_ex.type = 'writing' then 'text'
      when v_ex.type = 'speaking' and p_answer->>'mode' = 'voice' and jsonb_typeof(p_answer->'texts') = 'array' then 'transcript'
      when v_ex.type = 'speaking' then 'text_fallback'
      else null end;
    insert into public.exercise_attempts(attempt_id, user_id, exercise_id, answer, is_correct, evidence)
    values (p_attempt_id, uid, p_exercise_id, p_answer, v_correct, v_evidence)
    on conflict (attempt_id, exercise_id) do nothing;
  end if;

  -- After answering, the learner may see the correct answer and explanation (in their interface language).
  if v_key.answer is not null then
    select case when ui_locale like 'kk%' then 'kk' else 'ru' end into v_loc from public.profiles where id = uid;
    return jsonb_build_object(
      'is_correct', v_correct,
      'correct_answer', case when v_ex.type in ('writing', 'speaking') then jsonb_build_object('model', v_key.answer->'model')
                             else v_key.answer end,
      'explanation', coalesce(v_key.feedback->>coalesce(v_loc, 'ru'), v_key.feedback->>'ru'));
  end if;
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
  v_closed int; v_closed_ok int; v_open_ok int; v_open_total int; v_open_independent int;
  v_mastered boolean; v_pending text[] := '{}';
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
    if v_version.mastery is null then
      v_passed := v_score * 100 >= private.config_int('pass_threshold_pct', 60);
    else
      -- FIRST STEPS rule (D37): closed tasks >= closed_min_ratio of at least min_closed_count independent tasks
      -- (80% of 8 = 7) AND every required open task passed. Server-graded attempts only.
      select count(*), count(*) filter (where ea.is_correct)
        into v_closed, v_closed_ok
        from public.exercises e left join public.exercise_attempts ea on ea.exercise_id = e.id and ea.attempt_id = p_attempt_id
       where e.lesson_version_id = v_version.id and e.required and e.type not in ('writing', 'speaking');
      select count(*) filter (where coalesce(ea.is_correct, false)),
             count(*),
             count(*) filter (where coalesce(ea.is_correct, false) and (
               (e.type = 'writing' and ea.evidence = 'text') or (e.type = 'speaking' and ea.evidence = 'transcript')))
        into v_open_ok, v_open_total, v_open_independent
        from public.exercises e left join public.exercise_attempts ea on ea.exercise_id = e.id and ea.attempt_id = p_attempt_id
       where e.lesson_version_id = v_version.id
         and e.external_id in (select jsonb_array_elements_text(v_version.mastery->'open_required_ids'));
      v_passed := v_closed >= coalesce((v_version.mastery->>'min_closed_count')::int, 8)
              and v_closed_ok >= ceil(v_closed * coalesce((v_version.mastery->>'closed_min_ratio')::numeric, 0.8) - 1e-9)
              and v_open_ok = v_open_total;
      -- Mastery additionally needs real evidence: typed speaking is practice only (text_fallback).
      v_mastered := v_passed and v_open_independent = v_open_total;
      if v_passed and not v_mastered then v_pending := array['speaking']; end if;
    end if;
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
        -- VOICE: a speaking exercise answered by typing (no microphone) earns no speaking points.
        and not (e.type = 'speaking' and coalesce(ea.answer->>'mode', '') <> 'voice')
    ) s
    where lp.user_id = uid and lp.language_code = v_lang;

    if v_passed then
      v_first := not exists (select 1 from public.user_lesson_progress where user_id = uid and lesson_id = v_attempt.lesson_id);
      if v_first then
        v_xp := v_version.xp_reward; v_coins := v_version.coin_reward;
      else
        v_xp := private.config_int('repeat_lesson_xp', 2); v_coins := 0;
      end if;

      insert into public.user_lesson_progress(user_id, lesson_id, best_score, mastered)
      values (uid, v_attempt.lesson_id, v_score, coalesce(v_mastered, false))
      on conflict (user_id, lesson_id) do update set
        best_score = greatest(public.user_lesson_progress.best_score, excluded.best_score),
        mastered = public.user_lesson_progress.mastered or excluded.mastered,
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
    'mastered', (select mastered from public.user_lesson_progress where user_id = uid and lesson_id = v_attempt.lesson_id),
    'pending_skills', to_jsonb(v_pending),
    'wallet', (select jsonb_build_object('xp', xp_total, 'lingo', lingo_coins) from public.wallets where user_id = uid)
  );
end $$;
-- Mistakes review uses the same structured grading for FIRST STEPS exercises.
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
    v_correct := case when v_key.answer is not null
      then private.grade_structured(v_ex.type, p_answer, v_key.answer, v_ex.prompt)
      else private.grade(v_ex.type, p_answer, v_key.accepted_answers) end;
    insert into public.review_answers(session_id, user_id, exercise_id, answer, is_correct)
    values (p_session_id, uid, p_exercise_id, p_answer, v_correct) on conflict do nothing;
    update public.user_mistakes set
      resolved_at = case when v_correct then now() else null end,
      wrong_count = wrong_count + case when v_correct then 0 else 1 end,
      last_wrong_at = case when v_correct then last_wrong_at else now() end
    where user_id = uid and exercise_id = p_exercise_id;
  end if;

  if v_key.answer is not null then
    return jsonb_build_object('is_correct', v_correct,
      'correct_answer', case when v_ex.type in ('writing', 'speaking') then jsonb_build_object('model', v_key.answer->'model') else v_key.answer end,
      'explanation', coalesce(v_key.feedback->>(select case when ui_locale like 'kk%' then 'kk' else 'ru' end from public.profiles where id = auth.uid()), v_key.feedback->>'ru'));
  end if;
  return jsonb_build_object('is_correct', v_correct, 'correct_answer', v_key.accepted_answers->0, 'explanation', v_key.explanation);
end $$;
