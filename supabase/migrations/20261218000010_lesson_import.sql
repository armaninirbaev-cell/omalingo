-- Lesson import (D32): staff upload a validated file of lessons (e.g. drafted with an AI assistant).
-- Everything is created as DRAFT in one transaction (all or nothing); `lesson_versions.source`
-- records where the content came from. Publishing still goes through review → publish.
-- Full validation runs in the admin (packages/domain lessonImport.ts); the checks below are the
-- server-side guard rails so the RPC can't store a broken lesson even if called directly.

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
      if v_type = 'speaking' then raise exception 'exercise_type_not_supported' using errcode = '22023'; end if;
      if jsonb_typeof(e->'prompt') <> 'object' or jsonb_typeof(e->'answers') <> 'array'
         or jsonb_array_length(e->'answers') = 0 then
        raise exception 'invalid_import' using errcode = '22023', detail = 'prompt/answers';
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

revoke all on function public.import_lessons(uuid, jsonb, text) from public, anon;
grant execute on function public.import_lessons(uuid, jsonb, text) to authenticated;
