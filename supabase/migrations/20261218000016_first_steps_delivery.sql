-- FIRST STEPS delivery to the app (D39): lesson intro content, lesson style, private media with signed URLs,
-- tester-only "test mode" (all published lessons open), resuming an interrupted lesson,
-- and honest listening fallback (reading the text instead of listening is practice only).

-- ------------------------------------------------------------ lesson style (Classic / Fun / Focus)
alter table public.profiles add column if not exists lesson_style text not null default 'classic'
  check (lesson_style in ('classic', 'fun', 'focus'));
grant update (lesson_style) on public.profiles to authenticated;

-- ------------------------------------------------------------ media catalogue (server-only)
-- Files live in the private Storage bucket `lesson-media`; the app gets short-lived signed URLs.
-- transcript is the spoken text: for listening tasks it IS the answer, so learners never read this table.
create table if not exists private.media_assets (
  id text primary key check (id ~ '^[A-Z0-9-]{3,64}$'),
  kind text not null check (kind in ('audio', 'video', 'image', 'subtitle')),
  storage_path text not null unique check (storage_path ~ '^[A-Za-z0-9/_.-]{3,200}$'),
  locale text,
  transcript text,
  synthetic boolean not null default false,
  voice text,
  status text not null default 'draft' check (status in ('draft', 'approved', 'blocked')),
  rights text,
  sha256 text,
  duration_sec numeric,
  updated_at timestamptz not null default now()
);
revoke all on private.media_assets from public, anon, authenticated;

alter table public.exercise_attempts drop constraint if exists exercise_attempts_evidence_check;
alter table public.exercise_attempts add constraint exercise_attempts_evidence_check
  check (evidence is null or evidence in ('text', 'transcript', 'text_fallback', 'audio'));

create table if not exists private.attempt_reveals (
  attempt_id uuid not null references public.lesson_attempts(id) on delete cascade,
  exercise_id uuid not null references public.exercises(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (attempt_id, exercise_id)
);
revoke all on private.attempt_reveals from public, anon, authenticated;

/** Staff: register (upsert) media metadata. Upload of the files is a separate Storage call. */
create or replace function public.register_media_assets(p_assets jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := private.require_staff(array['admin', 'content_editor']::public.staff_role[]); a jsonb; n int := 0;
begin
  if jsonb_typeof(p_assets) <> 'array' or jsonb_array_length(p_assets) > 500 then
    raise exception 'invalid_media' using errcode = '22023';
  end if;
  for a in select * from jsonb_array_elements(p_assets) loop
    insert into private.media_assets(id, kind, storage_path, locale, transcript, synthetic, voice, status, rights, sha256, duration_sec)
    values (a->>'id', a->>'kind', a->>'storage_path', a->>'locale', a->>'transcript',
            coalesce((a->>'synthetic')::boolean, false), a->>'voice', coalesce(a->>'status', 'draft'), a->>'rights',
            a->>'sha256', (a->>'duration_sec')::numeric)
    on conflict (id) do update set kind = excluded.kind, storage_path = excluded.storage_path, locale = excluded.locale,
      transcript = excluded.transcript, synthetic = excluded.synthetic, voice = excluded.voice, status = excluded.status,
      rights = excluded.rights, sha256 = excluded.sha256, duration_sec = excluded.duration_sec, updated_at = now();
    n := n + 1;
  end loop;
  perform private.audit('media_registered', 'media_assets', null, jsonb_build_object('count', n));
  return jsonb_build_object('ok', true, 'count', n);
end $$;
revoke all on function public.register_media_assets(jsonb) from public, anon;
grant execute on function public.register_media_assets(jsonb) to authenticated;

/** Learner-safe media list for an exercise: what to play, never the transcript. */
create or replace function private.exercise_media(p_ids text[]) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'kind', m.kind, 'path', m.storage_path,
                                               'synthetic', m.synthetic, 'approved', m.status = 'approved')
                            order by array_position(p_ids, m.id)), '[]'::jsonb)
  from private.media_assets m where m.id = any(p_ids) and m.status <> 'blocked';
$$;
revoke all on function private.exercise_media(text[]) from public, anon, authenticated;

/** Storage read rule: staff, or a learner who can see a published lesson that uses the file. */
create or replace function private.can_read_media(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_staff() or exists (
    select 1 from private.media_assets m
      join public.exercises e on m.id = any(e.asset_ids)
      join public.lessons l on l.published_version_id = e.lesson_version_id
      join public.levels lv on lv.id = l.level_id
     where m.storage_path = p_name and m.status <> 'blocked' and lv.status = 'published'
       and private.course_visible(lv.course_id));
$$;
revoke all on function private.can_read_media(text) from public, anon;
grant execute on function private.can_read_media(text) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('lesson-media', 'lesson-media', false, 60 * 1024 * 1024,
        array['audio/mpeg', 'audio/wav', 'video/mp4', 'image/webp', 'image/png', 'text/vtt'])
on conflict (id) do update set public = false;

drop policy if exists lesson_media_read on storage.objects;
create policy lesson_media_read on storage.objects for select to authenticated
  using (bucket_id = 'lesson-media' and private.can_read_media(name));
drop policy if exists lesson_media_staff_insert on storage.objects;
create policy lesson_media_staff_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'lesson-media' and public.has_staff_role(array['admin', 'content_editor']::public.staff_role[]));
drop policy if exists lesson_media_staff_update on storage.objects;
create policy lesson_media_staff_update on storage.objects for update to authenticated
  using (bucket_id = 'lesson-media' and public.has_staff_role(array['admin', 'content_editor']::public.staff_role[]));
drop policy if exists lesson_media_staff_delete on storage.objects;
create policy lesson_media_staff_delete on storage.objects for delete to authenticated
  using (bucket_id = 'lesson-media' and public.has_staff_role(array['admin']::public.staff_role[]));

-- ------------------------------------------------------------ test mode
create or replace function private.course_test_mode(p_course uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.courses where id = p_course and audience = 'testers') and public.is_tester();
$$;
revoke all on function private.course_test_mode(uuid) from public, anon, authenticated;

-- ------------------------------------------------------------ journey: tester courses open every published lesson
create or replace function public.get_journey(p_language text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  uid uuid := private.require_uid();
  v_lang text; v_course uuid; v_next uuid; v_test boolean; result jsonb;
begin
  v_lang := coalesce(p_language, (select active_language_code from public.profiles where id = uid));
  select course_id into v_course from public.language_profiles where user_id = uid and language_code = v_lang;
  if v_course is null then
    return jsonb_build_object('language', v_lang, 'course', null, 'worlds', '[]'::jsonb);
  end if;
  v_test := private.course_test_mode(v_course);

  select s.lesson_id into v_next from private.course_sequence(v_course) s
   where not exists (select 1 from public.user_lesson_progress p where p.user_id = uid and p.lesson_id = s.lesson_id)
   order by s.idx limit 1;

  select jsonb_build_object(
    'language', v_lang,
    'course', (select jsonb_build_object('id', c.id, 'title', c.title, 'cefr', c.cefr, 'is_seed', c.is_seed, 'test_mode', v_test)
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
                  when l.id = v_next or v_test then 'available'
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

-- ------------------------------------------------------------ start_lesson: intro content, style, media, resume
create or replace function public.start_lesson(p_lesson_id uuid, p_client_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := private.require_uid();
  v_attempt public.lesson_attempts;
  v_version public.lesson_versions;
  v_course uuid; v_idx bigint; v_total int; v_resumed boolean := false;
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
    if not exists (select 1 from public.language_profiles where user_id = uid and course_id = v_course)
       or not private.course_visible(v_course) then
      raise exception 'course_not_enrolled' using errcode = '42501';
    end if;
    -- Unlock rule (server-side): every earlier lesson of the course must be completed (not in tester test mode).
    select idx into v_idx from private.course_sequence(v_course) where lesson_id = p_lesson_id;
    if v_idx is null then raise exception 'lesson_not_found' using errcode = 'P0002'; end if;
    if not private.course_test_mode(v_course) and exists (
         select 1 from private.course_sequence(v_course) s
          where s.idx < v_idx and not exists (
            select 1 from public.user_lesson_progress p where p.user_id = uid and p.lesson_id = s.lesson_id)) then
      raise exception 'lesson_locked' using errcode = '42501';
    end if;

    -- Resume an interrupted attempt of the same lesson version (last 24 h): answers already given are kept.
    select * into v_attempt from public.lesson_attempts
     where user_id = uid and lesson_id = p_lesson_id and lesson_version_id = v_version.id
       and status = 'in_progress' and started_at > now() - interval '24 hours'
       and exists (select 1 from public.exercise_attempts ea where ea.attempt_id = lesson_attempts.id)
     order by started_at desc limit 1;
    if v_attempt.id is not null then
      v_resumed := true;
    else
      select count(*) into v_total from public.exercises where lesson_version_id = v_version.id;
      if v_total = 0 then raise exception 'lesson_empty' using errcode = 'P0002'; end if;
      insert into public.lesson_attempts(user_id, lesson_id, lesson_version_id, client_key, total_exercises)
      values (uid, p_lesson_id, v_version.id, p_client_key, v_total)
      returning * into v_attempt;
      perform private.log_event(uid, 'lesson_started', jsonb_build_object('lesson_version_id', v_version.id));
    end if;
  else
    select * into v_version from public.lesson_versions where id = v_attempt.lesson_version_id;
  end if;

  return jsonb_build_object(
    'attempt_id', v_attempt.id,
    'status', v_attempt.status,
    'resumed', v_resumed,
    'lesson', jsonb_build_object('id', p_lesson_id, 'version_id', v_version.id, 'version', v_version.version,
                                 'title', v_version.title, 'objective', v_version.objective, 'cefr', v_version.cefr,
                                 -- Learner-safe intro (title/goal/vocabulary/grammar/style lines), FIRST STEPS only.
                                 'content', v_version.content,
                                 'style', (select lesson_style from public.profiles where id = uid),
                                 'test_mode', private.course_test_mode(
                                   (select lv.course_id from public.lessons l join public.levels lv on lv.id = l.level_id
                                     where l.id = p_lesson_id))),
    'exercises', (select jsonb_agg(jsonb_build_object(
        'id', e.id, 'type', e.type, 'skill', e.skill, 'prompt', e.prompt, 'hint', e.hint,
        'media', private.exercise_media(e.asset_ids),
        'answered', ea.id is not null, 'is_correct', ea.is_correct,
        'text_fallback', exists (select 1 from private.attempt_reveals r where r.attempt_id = v_attempt.id and r.exercise_id = e.id)
      ) order by e.sort_order)
      from public.exercises e
      left join public.exercise_attempts ea on ea.attempt_id = v_attempt.id and ea.exercise_id = e.id
      where e.lesson_version_id = v_version.id)
  );
end $$;

/** "I can't listen now": shows the spoken text. Recorded first, so the answer counts as practice only. */
create or replace function public.reveal_listening_text(p_attempt_id uuid, p_exercise_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := private.require_uid(); v_attempt public.lesson_attempts; v_ex public.exercises; v_text text;
begin
  select * into v_attempt from public.lesson_attempts where id = p_attempt_id and user_id = uid;
  if v_attempt.id is null then raise exception 'attempt_not_found' using errcode = 'P0002'; end if;
  select * into v_ex from public.exercises where id = p_exercise_id and lesson_version_id = v_attempt.lesson_version_id;
  if v_ex.id is null or v_ex.skill <> 'listening' then raise exception 'exercise_not_found' using errcode = 'P0002'; end if;
  select string_agg(m.transcript, ' / ' order by array_position(v_ex.asset_ids, m.id)) into v_text
    from private.media_assets m where m.id = any(v_ex.asset_ids) and m.kind = 'audio' and m.transcript is not null;
  if v_text is null then raise exception 'no_text_fallback' using errcode = 'P0002'; end if;
  insert into private.attempt_reveals(attempt_id, exercise_id) values (p_attempt_id, p_exercise_id) on conflict do nothing;
  return jsonb_build_object('text', v_text);
end $$;
revoke all on function public.reveal_listening_text(uuid, uuid) from public, anon;
grant execute on function public.reveal_listening_text(uuid, uuid) to authenticated;

-- ------------------------------------------------------------ grading: listening evidence (recreated from 000014)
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
      -- Listening: reading the revealed text instead of listening is practice only (D39).
      when v_ex.skill = 'listening' and exists (select 1 from private.attempt_reveals r
                                                 where r.attempt_id = p_attempt_id and r.exercise_id = p_exercise_id) then 'text_fallback'
      when v_ex.skill = 'listening' and v_ex.asset_ids <> '{}' then 'audio'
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
  v_mastered boolean; v_pending text[] := '{}'; v_listen_fallback boolean;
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
      -- Listening answered from the revealed text (no audio) is practice only as well (D39).
      v_listen_fallback := exists (select 1 from public.exercise_attempts ea join public.exercises e on e.id = ea.exercise_id
                                    where ea.attempt_id = p_attempt_id and e.skill = 'listening' and ea.evidence = 'text_fallback');
      v_mastered := v_passed and v_open_independent = v_open_total and not v_listen_fallback;
      if v_passed and v_open_independent <> v_open_total then v_pending := v_pending || 'speaking'::text; end if;
      if v_passed and v_listen_fallback then v_pending := v_pending || 'listening'::text; end if;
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
        -- EAR: a listening task answered from the revealed text earns no listening points.
        and coalesce(ea.evidence, '') <> 'text_fallback'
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
