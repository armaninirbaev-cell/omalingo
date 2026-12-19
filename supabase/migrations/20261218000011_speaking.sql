-- Speaking exercises «Скажи вслух» (D34): recognition runs ON THE PHONE (no audio leaves the device);
-- the server grades the recognised text like a typed answer. Typed fallback (no microphone / Expo Go)
-- is accepted for progress but earns no VOICE points. No pronunciation score is claimed.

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
    when 'speaking' then
      -- On-device recognition returns up to 5 alternatives; the answer is right if any of them
      -- matches an accepted phrase after normalisation. Typed fallback sends one text.
      if jsonb_typeof(p_answer->'texts') = 'array' then
        if jsonb_array_length(p_answer->'texts') not between 1 and 5 then return false; end if;
        return exists (
          select 1 from jsonb_array_elements_text(p_answer->'texts') g, jsonb_array_elements_text(p_accepted) a
           where public.normalize_answer(g) <> '' and public.normalize_answer(g) = public.normalize_answer(a));
      end if;
      v_given := public.normalize_answer(p_answer->>'text');
    else
      raise exception 'exercise_type_not_supported' using errcode = '0A000';
  end case;
  return v_given <> '' and exists (
    select 1 from jsonb_array_elements_text(p_accepted) a where public.normalize_answer(a) = v_given);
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
  -- Integrity: at least one exercise, every exercise has an answer key.
  if not exists (select 1 from public.exercises where lesson_version_id = v.id) then
    raise exception 'version_has_no_exercises' using errcode = '22023';
  end if;
  select count(*) into v_bad from public.exercises e
    left join public.exercise_keys k on k.exercise_id = e.id
   where e.lesson_version_id = v.id and k.exercise_id is null;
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

create or replace function public.import_lessons(p_level_id uuid, p_lessons jsonb, p_source text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_cefr public.cefr_level; v_status public.content_status;
  v_order int; v_lesson uuid; v_version uuid; v_ex uuid;
  l jsonb; e jsonb; i int; v_type public.exercise_type;
  v_ids uuid[] := '{}'; v_ex_count int := 0;
begin
  perform private.require_staff(array['admin','content_editor']::public.staff_role[]);
  if p_source is null or p_source not in ('ai_generated', 'manual') then
    raise exception 'invalid_source' using errcode = '22023';
  end if;
  select c.cefr, lv.status into v_cefr, v_status
    from public.levels lv join public.courses c on c.id = lv.course_id
   where lv.id = p_level_id for update of lv;
  if not found then raise exception 'level_not_found' using errcode = 'P0002'; end if;
  if v_status = 'archived' then raise exception 'level_archived' using errcode = '22023'; end if;
  if jsonb_typeof(p_lessons) <> 'array' or jsonb_array_length(p_lessons) not between 1 and 50 then
    raise exception 'invalid_import' using errcode = '22023', detail = 'lessons: 1..50';
  end if;

  select coalesce(max(sort_order), 0) into v_order from public.lessons where level_id = p_level_id;

  for l in select * from jsonb_array_elements(p_lessons) loop
    if jsonb_typeof(l->'exercises') <> 'array' or jsonb_array_length(l->'exercises') not between 3 and 20 then
      raise exception 'invalid_import' using errcode = '22023', detail = 'exercises: 3..20 per lesson';
    end if;
    if length(btrim(coalesce(l->>'objective', ''))) not between 1 and 400 then
      raise exception 'invalid_objective' using errcode = '22023';
    end if;
    v_order := v_order + 1;
    insert into public.lessons(level_id, sort_order) values (p_level_id, v_order) returning id into v_lesson;
    insert into public.lesson_versions(lesson_id, version, title, objective, cefr, source, created_by)
    values (v_lesson, 1, private.clean_title(l->>'title'), btrim(l->>'objective'), v_cefr, p_source, auth.uid())
    returning id into v_version;

    i := 0;
    for e in select * from jsonb_array_elements(l->'exercises') loop
      i := i + 1;
      v_type := (e->>'type')::public.exercise_type;
      if jsonb_typeof(e->'prompt') <> 'object' or jsonb_typeof(e->'answers') <> 'array'
         or jsonb_array_length(e->'answers') = 0 then
        raise exception 'invalid_import' using errcode = '22023', detail = 'prompt/answers';
      end if;
      if v_type = 'speaking' and (coalesce(btrim(e->'prompt'->>'target_text'), '') = ''
           or coalesce(btrim(e->'prompt'->>'speech_lang'), '') = '') then
        raise exception 'invalid_import' using errcode = '22023', detail = 'speaking needs target_text and speech_lang';
      end if;
      if v_type in ('multiple_choice', 'listening_choice') and exists (
           select 1 from jsonb_array_elements_text(e->'answers') a
            where a not in (select o->>'id' from jsonb_array_elements(e->'prompt'->'options') o)) then
        raise exception 'invalid_import' using errcode = '22023', detail = 'answer must be an option id';
      end if;
      insert into public.exercises(lesson_version_id, sort_order, type, skill, prompt, hint)
      values (v_version, i, v_type, (e->>'skill')::public.skill, e->'prompt', nullif(btrim(e->>'hint'), ''))
      returning id into v_ex;
      insert into public.exercise_keys(exercise_id, accepted_answers, explanation)
      values (v_ex, e->'answers', nullif(btrim(e->>'explanation'), ''));
      v_ex_count := v_ex_count + 1;
    end loop;
    v_ids := v_ids || v_lesson;
  end loop;

  perform private.audit('import_lessons', 'level', p_level_id::text,
    jsonb_build_object('lessons', cardinality(v_ids), 'exercises', v_ex_count, 'source', p_source));
  return jsonb_build_object('lesson_ids', to_jsonb(v_ids), 'lessons', cardinality(v_ids), 'exercises', v_ex_count);
end $$;
