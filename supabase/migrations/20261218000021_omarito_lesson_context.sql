-- Omarito in the lesson (D44): the AI mentor answers about the lesson the learner opened, using only
-- learner-safe intro content (title, goal, vocabulary, rule, examples). No answer keys, no exercises, no media
-- transcripts. While a module/final test is running, the mentor is paused (no help during assessment).
-- The AI never writes progress: this function is read-only.

/** True while the learner has a test in progress (started in the last 3 hours). */
create or replace function private.assessment_running(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.assessment_attempts a
                  where a.user_id = p_user and a.status = 'in_progress' and a.started_at > now() - interval '3 hours');
$$;
revoke all on function private.assessment_running(uuid) from public;

/**
 * Lesson context for the AI mentor, called by the ai-tutor Edge Function with the learner's own JWT.
 * Only for a lesson the learner has opened (has an attempt of it), in a course still visible to them.
 * p_lesson_id null → no lesson context, only the assessment flag and learner settings.
 */
create or replace function public.ai_lesson_context(p_lesson_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  uid uuid := private.require_uid();
  v_ver public.lesson_versions; v_course uuid; v_ui text; v_style text; v_lesson jsonb := null;
begin
  select ui_locale, lesson_style into v_ui, v_style from public.profiles where id = uid;
  if p_lesson_id is not null then
    select v.* into v_ver from public.lesson_attempts a join public.lesson_versions v on v.id = a.lesson_version_id
     where a.user_id = uid and a.lesson_id = p_lesson_id order by a.started_at desc limit 1;
    select lv.course_id into v_course from public.lessons l join public.levels lv on lv.id = l.level_id where l.id = p_lesson_id;
    if v_ver.id is null or v_course is null or not private.course_visible(v_course) then
      raise exception 'lesson_not_found' using errcode = 'P0002';
    end if;
    v_lesson := jsonb_build_object(
      'id', p_lesson_id, 'title', v_ver.title, 'objective', v_ver.objective, 'cefr', v_ver.cefr,
      -- Allow-list of intro fields only (the canonical bundle with answers never leaves private.content_bundles).
      'content', jsonb_strip_nulls(jsonb_build_object(
        'title', v_ver.content->'title', 'goal', v_ver.content->'goal',
        'vocabulary', (select jsonb_agg(jsonb_build_object('id', w->>'id', 'text', w->'text'))
                         from jsonb_array_elements(coalesce(v_ver.content->'vocabulary', '[]'::jsonb)) w),
        'grammar', case when v_ver.content ? 'grammar' then jsonb_build_object(
                     'explanation', v_ver.content->'grammar'->'explanation',
                     'examples', v_ver.content->'grammar'->'examples') end)));
  end if;
  return jsonb_build_object('ui_locale', coalesce(v_ui, 'ru'), 'style', coalesce(v_style, 'classic'),
                            'assessment_running', private.assessment_running(uid), 'lesson', v_lesson);
end $$;
revoke all on function public.ai_lesson_context(uuid) from public, anon;
grant execute on function public.ai_lesson_context(uuid) to authenticated;
