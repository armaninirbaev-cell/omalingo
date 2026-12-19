-- FIRST STEPS cinema (D41): the 4 animatics with EN/RU/KK subtitles and their 20 questions, played from the canonical
-- bundle. Videos stay on their canonical lessons (L05/L10/L15/L20); the map links to them. Practice only: no XP.

alter table private.media_assets add column if not exists lesson_external_id text;
alter table private.media_assets add column if not exists video_external_id text;

/** Staff: register (upsert) media metadata, now with the lesson / video the file belongs to. */
create or replace function public.register_media_assets(p_assets jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := private.require_staff(array['admin', 'content_editor']::public.staff_role[]); a jsonb; n int := 0;
begin
  if jsonb_typeof(p_assets) <> 'array' or jsonb_array_length(p_assets) > 500 then
    raise exception 'invalid_media' using errcode = '22023';
  end if;
  for a in select * from jsonb_array_elements(p_assets) loop
    insert into private.media_assets(id, kind, storage_path, locale, transcript, synthetic, voice, status, rights, sha256, duration_sec,
                                     lesson_external_id, video_external_id)
    values (a->>'id', a->>'kind', a->>'storage_path', a->>'locale', a->>'transcript',
            coalesce((a->>'synthetic')::boolean, false), a->>'voice', coalesce(a->>'status', 'draft'), a->>'rights',
            a->>'sha256', (a->>'duration_sec')::numeric, a->>'lesson_external_id', a->>'video_external_id')
    on conflict (id) do update set kind = excluded.kind, storage_path = excluded.storage_path, locale = excluded.locale,
      transcript = excluded.transcript, synthetic = excluded.synthetic, voice = excluded.voice, status = excluded.status,
      rights = excluded.rights, sha256 = excluded.sha256, duration_sec = excluded.duration_sec,
      lesson_external_id = excluded.lesson_external_id, video_external_id = excluded.video_external_id, updated_at = now();
    n := n + 1;
  end loop;
  perform private.audit('media_registered', 'media_assets', null, jsonb_build_object('count', n));
  return jsonb_build_object('ok', true, 'count', n);
end $$;

/** Storage read rule: staff, or a learner who can see a published lesson that uses the file or owns it (video, cover, subtitles). */
create or replace function private.can_read_media(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_staff() or exists (
    select 1 from private.media_assets m
      join public.exercises e on m.id = any(e.asset_ids)
      join public.lessons l on l.published_version_id = e.lesson_version_id
      join public.levels lv on lv.id = l.level_id
     where m.storage_path = p_name and m.status <> 'blocked' and lv.status = 'published'
       and private.course_visible(lv.course_id))
  or exists (
    select 1 from private.media_assets m
      join public.lessons l on l.external_id = m.lesson_external_id and l.published_version_id is not null
      join public.levels lv on lv.id = l.level_id
     where m.storage_path = p_name and m.status <> 'blocked' and m.kind in ('video', 'subtitle', 'image')
       and lv.status = 'published' and private.course_visible(lv.course_id));
$$;

/** Videos of a lesson version (learner-safe: id, title, duration). */
create or replace function private.lesson_videos(p_version uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((
    select jsonb_agg(jsonb_build_object('id', v->>'id', 'title', v->>'title', 'duration_seconds', (v->>'duration_seconds')::int))
      from private.content_bundles b, jsonb_array_elements(b.bundle->'videos') v
     where b.lesson_version_id = p_version), '[]'::jsonb);
$$;
revoke all on function private.lesson_videos(uuid) from public, anon, authenticated;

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
                'best_score', p.best_score,
                'videos', private.lesson_videos(l.published_version_id)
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


create table if not exists public.video_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  lesson_id uuid not null references public.lessons(id) on delete cascade,
  lesson_version_id uuid not null references public.lesson_versions(id) on delete cascade,
  video_external_id text not null,
  client_key text not null check (char_length(client_key) between 8 and 80),
  questions_total int not null check (questions_total between 0 and 20),
  correct_count int not null default 0,
  status public.attempt_status not null default 'in_progress',
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (user_id, client_key)
);
create table if not exists public.video_answers (
  attempt_id uuid not null references public.video_attempts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  question_index int not null check (question_index >= 0),
  answer jsonb not null,
  is_correct boolean not null,
  subtitles text,
  created_at timestamptz not null default now(),
  primary key (attempt_id, question_index)
);
alter table public.video_attempts enable row level security;
alter table public.video_answers enable row level security;
grant select on public.video_attempts, public.video_answers to authenticated;
drop policy if exists video_attempts_own on public.video_attempts;
create policy video_attempts_own on public.video_attempts for select to authenticated using (user_id = auth.uid());
drop policy if exists video_answers_own on public.video_answers;
create policy video_answers_own on public.video_answers for select to authenticated using (user_id = auth.uid());

create or replace function private.bundle_video(p_version uuid, p_video text) returns jsonb
language sql stable security definer set search_path = public as $$
  select v || jsonb_build_object('questions', coalesce((
           select jsonb_agg(q order by o) from jsonb_array_elements_text(v->'exercise_ids') with ordinality ids(qid, o)
             join lateral (select x as q from jsonb_array_elements(b.bundle->'exercises') x where x->>'id' = ids.qid) z on true), '[]'::jsonb))
    from private.content_bundles b, jsonb_array_elements(b.bundle->'videos') v
   where b.lesson_version_id = p_version and v->>'id' = p_video
   limit 1;
$$;
revoke all on function private.bundle_video(uuid, text) from public, anon, authenticated;

create or replace function public.start_video(p_lesson_id uuid, p_video_id text, p_client_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := private.require_uid();
  v_att public.video_attempts; v_ver uuid; v_course uuid; v_idx bigint; v_video jsonb;
begin
  select * into v_att from public.video_attempts where user_id = uid and client_key = p_client_key;
  if v_att.id is null then
    select l.published_version_id, lv.course_id into v_ver, v_course
      from public.lessons l join public.levels lv on lv.id = l.level_id
     where l.id = p_lesson_id and lv.status = 'published';
    if v_ver is null or not private.course_visible(v_course)
       or not exists (select 1 from public.language_profiles where user_id = uid and course_id = v_course) then
      raise exception 'lesson_not_found' using errcode = 'P0002';
    end if;
    select idx into v_idx from private.course_sequence(v_course) where lesson_id = p_lesson_id;
    if not private.course_test_mode(v_course) and exists (
         select 1 from private.course_sequence(v_course) s
          where s.idx < v_idx and not exists (
            select 1 from public.user_lesson_progress p where p.user_id = uid and p.lesson_id = s.lesson_id)) then
      raise exception 'lesson_locked' using errcode = '42501';
    end if;
    v_video := private.bundle_video(v_ver, p_video_id);
    if v_video is null then raise exception 'video_not_found' using errcode = 'P0002'; end if;
    insert into public.video_attempts(user_id, lesson_id, lesson_version_id, video_external_id, client_key, questions_total)
    values (uid, p_lesson_id, v_ver, p_video_id, p_client_key, jsonb_array_length(v_video->'questions'))
    returning * into v_att;
    perform private.log_event(uid, 'video_started', jsonb_build_object('video', p_video_id));
  else
    v_video := private.bundle_video(v_att.lesson_version_id, v_att.video_external_id);
  end if;

  return jsonb_build_object(
    'attempt_id', v_att.id,
    'status', v_att.status,
    'video', jsonb_build_object(
      'id', v_video->>'id', 'title', v_video->>'title', 'duration_seconds', (v_video->>'duration_seconds')::int,
      'brief', v_video->'scene_brief',
      'file', (select jsonb_build_object('path', m.storage_path, 'synthetic', m.synthetic, 'approved', m.status = 'approved')
                 from private.media_assets m where m.id = v_video->>'asset_id' and m.kind = 'video' and m.status <> 'blocked'),
      'cover', (select m.storage_path from private.media_assets m
                 where m.video_external_id = v_video->>'id' and m.kind = 'image' and m.status <> 'blocked' limit 1),
      'subtitles', coalesce((select jsonb_agg(jsonb_build_object('locale', m.locale, 'path', m.storage_path) order by m.locale)
                               from private.media_assets m
                              where m.video_external_id = v_video->>'id' and m.kind = 'subtitle' and m.status <> 'blocked'), '[]'::jsonb)),
    'questions', coalesce((select jsonb_agg(jsonb_build_object(
        'index', o - 1, 'type', q->>'type', 'skill', q->>'skill', 'prompt', private.exercise_dto(q),
        'answered', a.attempt_id is not null, 'is_correct', a.is_correct) order by o)
      from jsonb_array_elements(v_video->'questions') with ordinality u(q, o)
      left join public.video_answers a on a.attempt_id = v_att.id and a.question_index = o - 1), '[]'::jsonb)
  );
end $$;

create or replace function public.submit_video_answer(p_attempt_id uuid, p_index int, p_answer jsonb, p_subtitles text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  uid uuid := private.require_uid();
  v_att public.video_attempts; v_q jsonb; v_prev public.video_answers; v_ok boolean; v_loc text;
begin
  if p_answer is null or length(p_answer::text) > 1000 then raise exception 'invalid_answer' using errcode = '22023'; end if;
  if p_subtitles is not null and p_subtitles not in ('en', 'ru', 'kk') then raise exception 'invalid_answer' using errcode = '22023'; end if;
  select * into v_att from public.video_attempts where id = p_attempt_id and user_id = uid;
  if v_att.id is null then raise exception 'attempt_not_found' using errcode = 'P0002'; end if;
  v_q := private.bundle_video(v_att.lesson_version_id, v_att.video_external_id)->'questions'->p_index;
  if v_q is null or p_index < 0 then raise exception 'question_not_found' using errcode = 'P0002'; end if;

  select * into v_prev from public.video_answers where attempt_id = p_attempt_id and question_index = p_index;
  if v_prev.attempt_id is not null then
    v_ok := v_prev.is_correct;
  else
    if v_att.status <> 'in_progress' then raise exception 'attempt_closed' using errcode = '22023'; end if;
    v_ok := private.grade_structured((v_q->>'type')::public.exercise_type, p_answer, v_q->'answer', private.exercise_dto(v_q));
    insert into public.video_answers(attempt_id, user_id, question_index, answer, is_correct, subtitles)
    values (p_attempt_id, uid, p_index, p_answer, v_ok, p_subtitles) on conflict do nothing;
  end if;
  select case when ui_locale like 'kk%' then 'kk' else 'ru' end into v_loc from public.profiles where id = uid;
  return jsonb_build_object('is_correct', v_ok, 'correct_answer', v_q->'answer',
                            'explanation', coalesce(v_q->'feedback'->>v_loc, v_q->'feedback'->>'ru'));
end $$;

create or replace function public.complete_video(p_attempt_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := private.require_uid(); v_att public.video_attempts; v_answered int; v_ok int;
begin
  select * into v_att from public.video_attempts where id = p_attempt_id and user_id = uid for update;
  if v_att.id is null then raise exception 'attempt_not_found' using errcode = 'P0002'; end if;
  if v_att.status = 'in_progress' then
    select count(*), count(*) filter (where is_correct) into v_answered, v_ok from public.video_answers where attempt_id = p_attempt_id;
    if v_answered < v_att.questions_total then raise exception 'video_incomplete' using errcode = '22023'; end if;
    update public.video_attempts set status = 'completed', correct_count = v_ok, completed_at = now()
     where id = p_attempt_id returning * into v_att;
    perform private.log_event(uid, 'video_completed', jsonb_build_object('video', v_att.video_external_id, 'correct', v_ok));
  end if;
  -- Practice only (D41): no XP, coins or skill points.
  return jsonb_build_object('attempt_id', v_att.id, 'correct', v_att.correct_count, 'total', v_att.questions_total, 'xp_awarded', 0);
end $$;

revoke all on function public.start_video(uuid, text, text), public.submit_video_answer(uuid, int, jsonb, text),
  public.complete_video(uuid) from public, anon;
grant execute on function public.start_video(uuid, text, text), public.submit_video_answer(uuid, int, jsonb, text),
  public.complete_video(uuid) to authenticated;
