-- 000008: multiple language profiles per account (spec §3, CORE: one account, one hero, many languages).
-- set_active_language now reports whether a new profile was created and logs `language_added` once.
-- Switching never touches account XP, the wallet or other languages' progress.
create or replace function public.set_active_language(p_language text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := private.require_uid(); v_course uuid; v_added int;
begin
  if not exists (select 1 from public.languages where code = p_language and status = 'available') then
    raise exception 'language_not_available' using errcode = '22023';
  end if;
  select id into v_course from public.courses
   where target_language_code = p_language and status = 'published' order by created_at limit 1;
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
