-- FIRST STEPS, part 4: tester-only courses (D38).
-- The FIRST STEPS course is content status "draft" in the package, so learners must not get it automatically.
-- courses.audience = 'testers' makes a published course visible only to accounts in public.testers (and staff).
-- Testers switch their language profile to such a course explicitly (set_test_course); onboarding, language
-- switching and "language available" checks only ever use courses for everyone.

alter table public.courses add column if not exists audience text not null default 'everyone'
  check (audience in ('everyone', 'testers'));
update public.courses set audience = 'testers' where external_id = 'EN-PREA1-FIRST-STEPS';

create table if not exists public.testers (
  user_id uuid primary key references auth.users(id) on delete cascade,
  added_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.testers enable row level security;
drop policy if exists testers_self_read on public.testers;
create policy testers_self_read on public.testers for select to authenticated
  using (user_id = auth.uid() or public.has_staff_role(array['admin']::public.staff_role[]));
grant select on public.testers to authenticated;

create or replace function public.is_tester() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.testers where user_id = auth.uid());
$$;
grant execute on function public.is_tester() to authenticated;

create or replace function private.course_visible(p_course uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.courses c where c.id = p_course and c.status = 'published'
                   and (c.audience = 'everyone' or public.is_tester()));
$$;
grant usage on schema private to authenticated;
grant execute on function private.course_visible(uuid) to authenticated;

drop policy if exists courses_read on public.courses;
create policy courses_read on public.courses for select to authenticated
  using ((status = 'published' and (audience = 'everyone' or public.is_tester())) or public.is_staff());
drop policy if exists levels_read on public.levels;
create policy levels_read on public.levels for select to authenticated
  using ((status = 'published' and private.course_visible(course_id)) or public.is_staff());
drop policy if exists lessons_read on public.lessons;
create policy lessons_read on public.lessons for select to authenticated
  using ((published_version_id is not null
          and private.course_visible((select lv.course_id from public.levels lv where lv.id = lessons.level_id)))
         or public.is_staff());

/** Admin adds/removes a tester by e-mail (test accounts only). */
create or replace function public.set_tester(p_email text, p_enabled boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := private.require_staff(array['admin']::public.staff_role[]); v_user uuid;
begin
  select id into v_user from auth.users where lower(email) = lower(btrim(p_email));
  if v_user is null then raise exception 'user_not_found' using errcode = 'P0002'; end if;
  if p_enabled then
    insert into public.testers(user_id, added_by) values (v_user, uid) on conflict do nothing;
  else
    delete from public.testers where user_id = v_user;
    -- Leaving the program moves the learner back to the default course of each language.
    update public.language_profiles lp set course_id = d.id
      from (select distinct on (target_language_code) id, target_language_code from public.courses
             where status = 'published' and audience = 'everyone' order by target_language_code, created_at) d
     where lp.user_id = v_user and lp.language_code = d.target_language_code
       and lp.course_id in (select id from public.courses where audience = 'testers');
  end if;
  perform private.audit('set_tester', 'user', v_user::text, jsonb_build_object('enabled', p_enabled));
  return jsonb_build_object('user_id', v_user, 'tester', p_enabled);
end $$;

/** Tester switches the language profile to a test course (or back to the default with null). */
create or replace function public.set_test_course(p_course_external_id text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := private.require_uid(); c public.courses;
begin
  if not public.is_tester() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_course_external_id is null then
    update public.language_profiles lp set course_id = d.id
      from (select distinct on (target_language_code) id, target_language_code from public.courses
             where status = 'published' and audience = 'everyone' order by target_language_code, created_at) d
     where lp.user_id = uid and lp.language_code = d.target_language_code
       and lp.course_id in (select id from public.courses where audience = 'testers');
    return jsonb_build_object('ok', true, 'course_id', null);
  end if;
  select * into c from public.courses where external_id = p_course_external_id and status = 'published';
  if c.id is null then raise exception 'course_not_available' using errcode = '22023'; end if;
  update public.language_profiles set course_id = c.id where user_id = uid and language_code = c.target_language_code;
  if not found then raise exception 'language_profile_required' using errcode = '22023'; end if;
  perform private.log_event(uid, 'test_course_selected', jsonb_build_object('course', c.external_id));
  return jsonb_build_object('ok', true, 'course_id', c.id);
end $$;
revoke all on function public.set_tester(text, boolean), public.set_test_course(text) from public, anon;
grant execute on function public.set_tester(text, boolean), public.set_test_course(text) to authenticated;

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
   where target_language_code = p_language and status = 'published' and audience = 'everyone'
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

create or replace function public.set_active_language(p_language text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := private.require_uid(); v_course uuid; v_added int;
begin
  if not exists (select 1 from public.languages where code = p_language and status = 'available') then
    raise exception 'language_not_available' using errcode = '22023';
  end if;
  select id into v_course from public.courses
   where target_language_code = p_language and status = 'published' and audience = 'everyone' order by created_at limit 1;
  if v_course is null then
    raise exception 'course_not_available' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles where id = uid and onboarding_status = 'completed') then
    raise exception 'onboarding_required' using errcode = '22023';
  end if;
  insert into public.language_profiles(user_id, language_code, course_id)
  values (uid, p_language, v_course)
  on conflict (user_id, language_code) do nothing;
  get diagnostics v_added = row_count;
  update public.profiles set active_language_code = p_language where id = uid;
  if v_added = 1 then
    perform private.log_event(uid, 'language_added', jsonb_build_object('language', p_language));
  end if;
  return jsonb_build_object('ok', true, 'language', p_language, 'added', v_added = 1);
end $$;

create or replace function public.set_course_status(p_course_id uuid, p_status public.content_status) returns void
language plpgsql security definer set search_path = public as $$
declare c public.courses;
begin
  perform private.require_staff(array['admin','reviewer']::public.staff_role[]);
  select * into c from public.courses where id = p_course_id for update;
  if not found then raise exception 'course_not_found' using errcode = 'P0002'; end if;

  if p_status = 'published' then
    if c.status not in ('draft','review') then raise exception 'invalid_transition' using errcode = '22023'; end if;
    if not exists (
      select 1 from public.levels lv join public.lessons l on l.level_id = lv.id
       where lv.course_id = p_course_id and lv.status = 'published' and l.published_version_id is not null) then
      raise exception 'course_has_no_published_content' using errcode = '22023';
    end if;
  elsif p_status = 'archived' then
    perform private.require_staff(array['admin']::public.staff_role[]);
    if c.status <> 'published' then raise exception 'invalid_transition' using errcode = '22023'; end if;
    if exists (select 1 from public.languages where code = c.target_language_code and status = 'available')
       and not exists (select 1 from public.courses where target_language_code = c.target_language_code
                          and status = 'published' and audience = 'everyone' and id <> p_course_id) then
      raise exception 'language_needs_course' using errcode = '22023';
    end if;
  elsif p_status = 'draft' then
    perform private.require_staff(array['admin']::public.staff_role[]);
    if c.status <> 'archived' then raise exception 'invalid_transition' using errcode = '22023'; end if;
  else
    raise exception 'invalid_transition' using errcode = '22023';
  end if;

  update public.courses set status = p_status where id = p_course_id;
  perform private.audit('set_course_status', 'course', p_course_id::text,
    jsonb_build_object('from', c.status, 'to', p_status));
end $$;

create or replace function public.set_language_status(p_code text, p_status public.language_status) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform private.require_uid();
  if not public.has_staff_role(array['admin']::public.staff_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- A language can only be offered to learners when it has a published course (no fake courses).
  if p_status = 'available' and not exists (
    select 1 from public.courses where target_language_code = p_code and status = 'published' and audience = 'everyone') then
    raise exception 'no_published_course' using errcode = '22023';
  end if;
  update public.languages set status = p_status where code = p_code;
  if not found then raise exception 'language_not_found' using errcode = 'P0002'; end if;
  perform private.audit('set_language_status', 'language', p_code, jsonb_build_object('status', p_status));
end $$;

create or replace function public.import_canonical_lesson(p_bundle jsonb, p_dry_run boolean default true)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  uid uuid := private.require_staff(array['admin','content_editor']::public.staff_role[]);
  l jsonb := p_bundle->'lesson';
  v_ext text := l->>'id';
  v_cv int;
  v_sha text;
  v_prev private.content_bundles;
  v_course uuid; v_level uuid; v_lesson uuid; v_version uuid; v_ver int;
  v_mod text; v_mod_no int; v_les_no int;
  e jsonb; v_ex uuid; v_err text; i int := 0;
  v_report jsonb; v_outcome text;
begin
  if jsonb_typeof(l) <> 'object' or coalesce(v_ext, '') = '' or v_ext !~ '^[A-Z]{2}-[A-Z0-9]+-M[0-9]{2}-L[0-9]{2}$' then
    raise exception 'invalid_import' using errcode = '22023', detail = 'lesson.id';
  end if;
  if jsonb_typeof(p_bundle->'content_version') <> 'number' then
    raise exception 'invalid_import' using errcode = '22023', detail = 'content_version';
  end if;
  v_cv := (p_bundle->>'content_version')::int;
  v_sha := encode(extensions.digest(convert_to(p_bundle::text, 'UTF8'), 'sha256'), 'hex');

  -- Idempotency / conflicts.
  select * into v_prev from private.content_bundles where lesson_external_id = v_ext order by content_version desc limit 1;
  if v_prev.lesson_external_id is not null then
    if v_prev.content_version = v_cv and v_prev.sha256 = v_sha then v_outcome := 'unchanged';
    elsif v_prev.content_version = v_cv then v_outcome := 'conflict'; v_err := 'same content_version, different content: increase content_version';
    elsif v_prev.content_version > v_cv then v_outcome := 'conflict'; v_err := 'older content_version than imported ' || v_prev.content_version;
    end if;
  end if;
  if v_outcome is not null then
    insert into public.content_imports(lesson_external_id, content_version, sha256, dry_run, outcome, details, lesson_version_id, actor_id)
    values (v_ext, v_cv, v_sha, p_dry_run, v_outcome, jsonb_build_object('reason', v_err), v_prev.lesson_version_id, uid);
    return jsonb_build_object('lesson', v_ext, 'content_version', v_cv, 'outcome', v_outcome, 'reason', v_err);
  end if;

  v_mod := l->>'module_id';
  v_mod_no := substring(v_ext from '-M([0-9]{2})-')::int;
  v_les_no := substring(v_ext from '-L([0-9]{2})$')::int;
  if v_mod is distinct from substring(v_ext from '^(.*)-L[0-9]{2}$') then
    raise exception 'invalid_import' using errcode = '22023', detail = 'module_id';
  end if;

  begin
    -- Course and level (module) are created once, as drafts.
    select id into v_course from public.courses where external_id = 'EN-PREA1-FIRST-STEPS';
    if v_course is null then
      insert into public.courses(target_language_code, base_language_code, cefr, title, status, external_id, audience)
      values ('en', 'ru', 'Pre-A1', 'English Pre-A1 · First Steps', 'draft', 'EN-PREA1-FIRST-STEPS', 'testers') returning id into v_course;
    end if;
    select id into v_level from public.levels where external_id = v_mod;
    if v_level is null then
      insert into public.levels(course_id, world_code, sort_order, title, description, status, external_id)
      values (v_course, 'NOVA', v_mod_no, 'Module ' || v_mod_no, v_mod, 'draft', v_mod) returning id into v_level;
    end if;
    select id into v_lesson from public.lessons where external_id = v_ext;
    if v_lesson is null then
      insert into public.lessons(level_id, sort_order, external_id) values (v_level, v_les_no, v_ext) returning id into v_lesson;
    end if;
    -- A previous import's unpublished draft is superseded by the new content version.
    update public.lesson_versions set status = 'archived'
     where lesson_id = v_lesson and status in ('draft', 'review') and content_version is not null;
    select coalesce(max(version), 0) + 1 into v_ver from public.lesson_versions where lesson_id = v_lesson;

    insert into public.lesson_versions(lesson_id, version, title, objective, cefr, status, source, created_by,
                                       content_version, content_sha256, content, mastery)
    values (v_lesson, v_ver, private.clean_title(l->'title'->>'en'), btrim(l->'goal'->>'ru'), 'Pre-A1', 'draft', 'first_steps', uid,
            v_cv, v_sha,
            jsonb_build_object('title', l->'title', 'goal', l->'goal', 'duration_minutes', l->'duration_minutes',
                               'vocabulary', l->'vocabulary', 'grammar', l->'grammar', 'styles', p_bundle->'styles',
                               'game_ids', l->'game_ids', 'video_ids', l->'video_ids', 'locales', p_bundle->'locales'),
            l->'assessment')
    returning id into v_version;

    -- Core exercises in lesson.exercise_ids order (video questions are imported with videos).
    for e in select x.e from jsonb_array_elements_text(l->'exercise_ids') with ordinality as ids(id, ord)
             join lateral (select ex as e from jsonb_array_elements(p_bundle->'exercises') ex where ex->>'id' = ids.id) x on true
             order by ids.ord loop
      i := i + 1;
      v_err := private.check_canonical_exercise(e);
      if v_err is not null then
        raise exception 'invalid_import' using errcode = '22023', detail = (e->>'id') || ': ' || v_err;
      end if;
      insert into public.exercises(lesson_version_id, sort_order, type, skill, prompt, hint, external_id, required, asset_ids)
      values (v_version, i, (e->>'type')::public.exercise_type, (e->>'skill')::public.skill, private.exercise_dto(e), null,
              e->>'id', coalesce((e->>'required')::boolean, true),
              coalesce((select array_agg(a) from jsonb_array_elements_text(e->'asset_ids') a), '{}'))
      returning id into v_ex;
      insert into public.exercise_keys(exercise_id, accepted_answers, explanation, answer, feedback)
      values (v_ex, '[]'::jsonb, e->'feedback'->>'ru', e->'answer', e->'feedback');
    end loop;
    if i <> jsonb_array_length(l->'exercise_ids') or i = 0 then
      raise exception 'invalid_import' using errcode = '22023', detail = 'exercise_ids do not resolve to exercises';
    end if;

    insert into private.content_bundles(lesson_external_id, content_version, sha256, bundle, lesson_version_id)
    values (v_ext, v_cv, v_sha, p_bundle, v_version);

    v_report := jsonb_build_object('lesson', v_ext, 'content_version', v_cv, 'outcome', 'created',
                                   'lesson_version_id', v_version, 'version', v_ver, 'exercises', i);
    if p_dry_run then
      raise exception 'dry_run_rollback' using errcode = 'P0001';
    end if;
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'dry_run_rollback' then raise; end if;
    -- Dry run: everything above was rolled back; report what would happen.
    v_report := v_report || jsonb_build_object('dry_run', true, 'lesson_version_id', null);
  end;

  insert into public.content_imports(lesson_external_id, content_version, sha256, dry_run, outcome, details, lesson_version_id, actor_id)
  values (v_ext, v_cv, v_sha, p_dry_run, 'created', jsonb_build_object('exercises', i, 'version', v_ver),
          case when p_dry_run then null else v_version end, uid);
  if not p_dry_run then
    perform private.audit('import_canonical_lesson', 'lesson', v_lesson::text,
      jsonb_build_object('external_id', v_ext, 'content_version', v_cv, 'exercises', i));
  end if;
  return v_report;
end $$;
