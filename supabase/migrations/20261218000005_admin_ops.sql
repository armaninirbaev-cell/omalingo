-- Admin operations used by the staff panel (spec §17). All audited, all role-checked.

create or replace function public.set_language_status(p_code text, p_status public.language_status) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform private.require_uid();
  if not public.has_staff_role(array['admin']::public.staff_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- A language can only be offered to learners when it has a published course (no fake courses).
  if p_status = 'available' and not exists (
    select 1 from public.courses where target_language_code = p_code and status = 'published') then
    raise exception 'no_published_course' using errcode = '22023';
  end if;
  update public.languages set status = p_status where code = p_code;
  if not found then raise exception 'language_not_found' using errcode = 'P0002'; end if;
  perform private.audit('set_language_status', 'language', p_code, jsonb_build_object('status', p_status));
end $$;

-- Create a new lesson slot at the end of a level, with an empty v1 draft.
create or replace function public.create_lesson(p_level_id uuid, p_title text, p_objective text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_lesson uuid; v_order int; v_version uuid;
begin
  perform private.require_uid();
  if not public.has_staff_role(array['admin','content_editor']::public.staff_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select coalesce(max(sort_order), 0) + 1 into v_order from public.lessons where level_id = p_level_id;
  insert into public.lessons(level_id, sort_order) values (p_level_id, v_order) returning id into v_lesson;
  insert into public.lesson_versions(lesson_id, version, title, objective, cefr, created_by)
  values (v_lesson, 1, p_title, p_objective, 'A1', auth.uid()) returning id into v_version;
  perform private.audit('create_lesson', 'lesson', v_lesson::text, jsonb_build_object('level_id', p_level_id));
  return v_lesson;
end $$;

grant execute on function public.set_language_status(text, public.language_status), public.create_lesson(uuid, text, text) to authenticated;
