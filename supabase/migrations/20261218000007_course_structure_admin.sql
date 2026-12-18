-- 000007: course & level management for the admin panel (spec §14, §17).
-- Before this migration content editors could UPDATE courses/levels directly, including `status`,
-- which let an editor publish a level without review. All structural writes now go through
-- audited SECURITY DEFINER functions with role and integrity checks.

-- ------------------------------------------------------------------ privileges
drop policy if exists courses_staff_write on public.courses;
drop policy if exists courses_staff_update on public.courses;
drop policy if exists levels_staff_write on public.levels;
drop policy if exists levels_staff_update on public.levels;
revoke insert, update on public.courses, public.levels from authenticated;

-- ------------------------------------------------------------------ helpers
create or replace function private.require_staff(p_roles public.staff_role[]) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := private.require_uid();
begin
  if not public.has_staff_role(p_roles) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return uid;
end $$;

create or replace function private.clean_title(p_title text) returns text
language plpgsql immutable as $$
declare t text := btrim(coalesce(p_title, ''));
begin
  if length(t) < 2 or length(t) > 120 then
    raise exception 'invalid_title' using errcode = '22023';
  end if;
  return t;
end $$;

-- ------------------------------------------------------------------ courses
create or replace function public.create_course(p_language text, p_cefr public.cefr_level, p_title text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform private.require_staff(array['admin','content_editor']::public.staff_role[]);
  if not exists (select 1 from public.languages where code = p_language) then
    raise exception 'language_not_found' using errcode = 'P0002';
  end if;
  insert into public.courses(target_language_code, cefr, title, status, is_seed)
  values (p_language, p_cefr, private.clean_title(p_title), 'draft', false)
  returning id into v_id;
  perform private.audit('create_course', 'course', v_id::text,
    jsonb_build_object('language', p_language, 'cefr', p_cefr));
  return v_id;
end $$;

-- Editors may rename/re-level a course only while it is a draft; admins at any time.
create or replace function public.update_course(p_course_id uuid, p_title text, p_cefr public.cefr_level) returns void
language plpgsql security definer set search_path = public as $$
declare c public.courses;
begin
  perform private.require_staff(array['admin','content_editor']::public.staff_role[]);
  select * into c from public.courses where id = p_course_id for update;
  if not found then raise exception 'course_not_found' using errcode = 'P0002'; end if;
  if c.status <> 'draft' and not public.has_staff_role(array['admin']::public.staff_role[]) then
    raise exception 'not_draft' using errcode = '22023';
  end if;
  update public.courses set title = private.clean_title(p_title), cefr = p_cefr where id = p_course_id;
  perform private.audit('update_course', 'course', p_course_id::text,
    jsonb_build_object('title', btrim(p_title), 'cefr', p_cefr));
end $$;

-- draft -> published (reviewer/admin): needs at least one published level with a published lesson.
-- published -> archived (admin): refused if it would leave an 'available' language without a course.
-- archived -> draft (admin): to rework a retired course.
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
                          and status = 'published' and id <> p_course_id) then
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

-- ------------------------------------------------------------------ levels
create or replace function public.create_level(p_course_id uuid, p_world public.world_code, p_title text, p_description text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_order int;
begin
  perform private.require_staff(array['admin','content_editor']::public.staff_role[]);
  perform 1 from public.courses where id = p_course_id for update;  -- serialises sort_order allocation
  if not found then raise exception 'course_not_found' using errcode = 'P0002'; end if;
  if length(coalesce(p_description, '')) > 500 then raise exception 'invalid_description' using errcode = '22023'; end if;
  select coalesce(max(sort_order), 0) + 1 into v_order from public.levels where course_id = p_course_id;
  insert into public.levels(course_id, world_code, sort_order, title, description, status)
  values (p_course_id, p_world, v_order, private.clean_title(p_title), nullif(btrim(p_description), ''), 'draft')
  returning id into v_id;
  perform private.audit('create_level', 'level', v_id::text,
    jsonb_build_object('course_id', p_course_id, 'world', p_world));
  return v_id;
end $$;

create or replace function public.update_level(p_level_id uuid, p_world public.world_code, p_title text, p_description text)
returns void
language plpgsql security definer set search_path = public as $$
declare lv public.levels;
begin
  perform private.require_staff(array['admin','content_editor']::public.staff_role[]);
  select * into lv from public.levels where id = p_level_id for update;
  if not found then raise exception 'level_not_found' using errcode = 'P0002'; end if;
  if lv.status <> 'draft' and not public.has_staff_role(array['admin']::public.staff_role[]) then
    raise exception 'not_draft' using errcode = '22023';
  end if;
  if length(coalesce(p_description, '')) > 500 then raise exception 'invalid_description' using errcode = '22023'; end if;
  update public.levels set world_code = p_world, title = private.clean_title(p_title),
         description = nullif(btrim(p_description), '')
   where id = p_level_id;
  perform private.audit('update_level', 'level', p_level_id::text,
    jsonb_build_object('world', p_world, 'title', btrim(p_title)));
end $$;

-- Swap a level with its neighbour (direction -1 = up, 1 = down). Editors: draft levels only.
create or replace function public.move_level(p_level_id uuid, p_direction int) returns void
language plpgsql security definer set search_path = public as $$
declare lv public.levels; other public.levels;
begin
  perform private.require_staff(array['admin','content_editor']::public.staff_role[]);
  if p_direction not in (-1, 1) then raise exception 'invalid_direction' using errcode = '22023'; end if;
  select * into lv from public.levels where id = p_level_id;
  if not found then raise exception 'level_not_found' using errcode = 'P0002'; end if;
  perform 1 from public.courses where id = lv.course_id for update;
  select * into other from public.levels
   where course_id = lv.course_id
     and case when p_direction < 0 then sort_order < lv.sort_order else sort_order > lv.sort_order end
   order by case when p_direction < 0 then -sort_order else sort_order end
   limit 1;
  if not found then return; end if;  -- already first/last
  -- Reordering published levels changes learners' unlock order: admin only.
  if (lv.status <> 'draft' or other.status <> 'draft')
     and not public.has_staff_role(array['admin']::public.staff_role[]) then
    raise exception 'not_draft' using errcode = '22023';
  end if;
  -- unique(course_id, sort_order): move through a temporary free slot.
  update public.levels set sort_order = -lv.sort_order where id = lv.id;
  update public.levels set sort_order = lv.sort_order where id = other.id;
  update public.levels set sort_order = other.sort_order where id = lv.id;
  perform private.audit('move_level', 'level', p_level_id::text,
    jsonb_build_object('from', lv.sort_order, 'to', other.sort_order));
end $$;

-- draft -> published (reviewer/admin): needs at least one lesson with a published version.
-- published -> archived (admin): hides the level from the journey; learner progress is kept.
--   Refused if the course is published and would be left without published content.
-- archived -> draft (admin).
create or replace function public.set_level_status(p_level_id uuid, p_status public.content_status) returns void
language plpgsql security definer set search_path = public as $$
declare lv public.levels; v_course_status public.content_status;
begin
  perform private.require_staff(array['admin','reviewer']::public.staff_role[]);
  select * into lv from public.levels where id = p_level_id for update;
  if not found then raise exception 'level_not_found' using errcode = 'P0002'; end if;

  if p_status = 'published' then
    if lv.status not in ('draft','review') then raise exception 'invalid_transition' using errcode = '22023'; end if;
    if not exists (select 1 from public.lessons where level_id = p_level_id and published_version_id is not null) then
      raise exception 'level_has_no_published_lessons' using errcode = '22023';
    end if;
  elsif p_status = 'archived' then
    perform private.require_staff(array['admin']::public.staff_role[]);
    if lv.status <> 'published' then raise exception 'invalid_transition' using errcode = '22023'; end if;
    select status into v_course_status from public.courses where id = lv.course_id for update;
    if v_course_status = 'published' and not exists (
      select 1 from public.levels o join public.lessons l on l.level_id = o.id
       where o.course_id = lv.course_id and o.id <> p_level_id and o.status = 'published'
         and l.published_version_id is not null) then
      raise exception 'course_needs_content' using errcode = '22023';
    end if;
  elsif p_status = 'draft' then
    perform private.require_staff(array['admin']::public.staff_role[]);
    if lv.status <> 'archived' then raise exception 'invalid_transition' using errcode = '22023'; end if;
  else
    raise exception 'invalid_transition' using errcode = '22023';
  end if;

  update public.levels set status = p_status where id = p_level_id;
  perform private.audit('set_level_status', 'level', p_level_id::text,
    jsonb_build_object('from', lv.status, 'to', p_status));
end $$;

-- ------------------------------------------------------------------ lessons
-- New lessons inherit the course's CEFR level instead of a hard-coded A1.
create or replace function public.create_lesson(p_level_id uuid, p_title text, p_objective text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_lesson uuid; v_order int; v_version uuid; v_cefr public.cefr_level;
begin
  perform private.require_staff(array['admin','content_editor']::public.staff_role[]);
  select c.cefr into v_cefr from public.levels lv join public.courses c on c.id = lv.course_id
   where lv.id = p_level_id for update of lv;
  if not found then raise exception 'level_not_found' using errcode = 'P0002'; end if;
  if length(btrim(coalesce(p_objective, ''))) not between 1 and 400 then
    raise exception 'invalid_objective' using errcode = '22023';
  end if;
  select coalesce(max(sort_order), 0) + 1 into v_order from public.lessons where level_id = p_level_id;
  insert into public.lessons(level_id, sort_order) values (p_level_id, v_order) returning id into v_lesson;
  insert into public.lesson_versions(lesson_id, version, title, objective, cefr, created_by)
  values (v_lesson, 1, private.clean_title(p_title), btrim(p_objective), v_cefr, auth.uid())
  returning id into v_version;
  perform private.audit('create_lesson', 'lesson', v_lesson::text, jsonb_build_object('level_id', p_level_id));
  return v_lesson;
end $$;

-- ------------------------------------------------------------------ grants
revoke all on function private.require_staff(public.staff_role[]), private.clean_title(text) from public, anon, authenticated;
revoke all on function
  public.create_course(text, public.cefr_level, text),
  public.update_course(uuid, text, public.cefr_level),
  public.set_course_status(uuid, public.content_status),
  public.create_level(uuid, public.world_code, text, text),
  public.update_level(uuid, public.world_code, text, text),
  public.move_level(uuid, int),
  public.set_level_status(uuid, public.content_status)
  from public, anon;
grant execute on function
  public.create_course(text, public.cefr_level, text),
  public.update_course(uuid, text, public.cefr_level),
  public.set_course_status(uuid, public.content_status),
  public.create_level(uuid, public.world_code, text, text),
  public.update_level(uuid, public.world_code, text, text),
  public.move_level(uuid, int),
  public.set_level_status(uuid, public.content_status)
  to authenticated;
