-- FIRST STEPS (Master Integration Package 1.0), part 2: content model + canonical import (D35).
--
-- The canonical lesson JSON (lesson_schema.json 1.0.0) contains answers and grading criteria, so it is stored
-- server-side only (private.content_bundles, no grants). Lessons and exercises are materialised into the
-- existing tables so the current lesson/attempt/reward flow keeps working:
--   course "English Pre-A1 · First Steps" → level per module (EN-PREA1-M01…) → lesson per lesson id.
-- Learners only ever see exercises.prompt, which is an allow-listed DTO per type (no answer, no feedback).
-- Import is idempotent by (lesson.id, content_version): same version + same content = unchanged; same version
-- with different content or an older version = conflict (logged, nothing applied). Every run is logged in
-- content_imports; a dry run executes everything inside a sub-transaction and rolls it back.
-- Rollback of an applied import: public.rollback_content_import archives the draft it created.

-- ------------------------------------------------------------------ columns
alter table public.courses add column if not exists external_id text unique;
alter table public.levels add column if not exists external_id text unique;
alter table public.lessons add column if not exists external_id text unique;
alter table public.lesson_versions
  add column if not exists content_version int,
  add column if not exists content_sha256 text,
  add column if not exists content jsonb,       -- learner-safe: localized title/goal, vocabulary, grammar, styles
  add column if not exists mastery jsonb;       -- server rule: closed_min_ratio, min_closed_count, open_required_ids…
alter table public.exercises
  add column if not exists external_id text,
  add column if not exists required boolean not null default true,
  add column if not exists asset_ids text[] not null default '{}';
create index if not exists exercises_external_id_idx on public.exercises(external_id);
alter table public.exercise_keys
  add column if not exists answer jsonb,        -- structured key: option_id / value / token_ids / pairs / rubric
  add column if not exists feedback jsonb;      -- localized {ru, kk}; shown only after the answer is graded

-- Structured keys (answer) do not need accepted_answers.
alter table public.exercise_keys drop constraint if exists exercise_keys_accepted_answers_check;
alter table public.exercise_keys add constraint exercise_keys_accepted_answers_check check (
  jsonb_typeof(accepted_answers) = 'array'
  and (jsonb_array_length(accepted_answers) > 0 or answer is not null));

-- ------------------------------------------------------------------ server-only canonical store + import log
create table if not exists private.content_bundles (
  lesson_external_id text not null,
  content_version int not null,
  sha256 text not null,
  bundle jsonb not null,
  lesson_version_id uuid references public.lesson_versions(id) on delete set null,
  imported_at timestamptz not null default now(),
  primary key (lesson_external_id, content_version)
);
revoke all on private.content_bundles from public, anon, authenticated;

create table if not exists public.content_imports (
  id uuid primary key default gen_random_uuid(),
  lesson_external_id text not null,
  content_version int,
  sha256 text,
  dry_run boolean not null,
  outcome text not null check (outcome in ('created', 'unchanged', 'conflict', 'invalid', 'rolled_back')),
  details jsonb not null default '{}'::jsonb,
  lesson_version_id uuid references public.lesson_versions(id) on delete set null,
  actor_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.content_imports enable row level security;
create policy content_imports_staff_read on public.content_imports for select to authenticated
  using (public.has_staff_role(array['admin','content_editor','reviewer']::public.staff_role[]));
grant select on public.content_imports to authenticated;

-- ------------------------------------------------------------------ helpers
/** Learner-safe prompt DTO per exercise type (allow-list). Never includes answer/feedback/criteria. */
create or replace function private.exercise_dto(e jsonb) returns jsonb
language plpgsql immutable as $$
declare t text := e->>'type'; p jsonb := coalesce(e->'payload', '{}'::jsonb); base jsonb;
begin
  base := jsonb_build_object('instruction', e->'prompt');
  case t
    when 'single_choice', 'picture_choice' then return base || jsonb_build_object('options', p->'options');
    when 'fill_gap' then return base || jsonb_build_object('sentence', p->'sentence', 'options', p->'options');
    when 'match' then return base || jsonb_build_object('left', p->'left', 'right', p->'right');
    when 'true_false' then return base || jsonb_build_object('statement', p->'statement');
    when 'order', 'word_builder' then return base || jsonb_build_object('tokens', p->'tokens');
    when 'writing' then return base || jsonb_build_object('max_chars', p->'max_chars');
    when 'speaking' then return base || jsonb_build_object('max_seconds', p->'max_seconds', 'text_fallback', coalesce(p->'text_fallback', 'true'::jsonb));
    when 'dictation' then return base || jsonb_build_object('max_chars', p->'max_chars');
    else raise exception 'exercise_type_not_supported' using errcode = '0A000', detail = coalesce(t, 'null');
  end case;
end $$;

/** Structural checks the server relies on for grading (JSON Schema validation runs in the importer). */
create or replace function private.check_canonical_exercise(e jsonb) returns text
language plpgsql immutable as $$
declare t text := e->>'type'; a jsonb := e->'answer'; p jsonb := e->'payload';
begin
  if coalesce(e->>'id', '') = '' or jsonb_typeof(e->'prompt') <> 'object' or jsonb_typeof(a) <> 'object' then
    return 'exercise must have id, prompt and answer';
  end if;
  case t
    when 'single_choice', 'fill_gap', 'picture_choice' then
      if not exists (select 1 from jsonb_array_elements(p->'options') o where o->>'id' = a->>'option_id') then
        return 'answer.option_id is not one of the options';
      end if;
    when 'true_false' then
      if jsonb_typeof(a->'value') <> 'boolean' then return 'answer.value must be boolean'; end if;
    when 'order', 'word_builder' then
      if jsonb_typeof(a->'token_ids') <> 'array' or (
        select array_agg(x order by x) from jsonb_array_elements_text(a->'token_ids') x)
        is distinct from (select array_agg(o->>'id' order by o->>'id') from jsonb_array_elements(p->'tokens') o) then
        return 'answer.token_ids must use every token exactly once';
      end if;
    when 'match' then
      if jsonb_typeof(a->'pairs') <> 'array' or jsonb_array_length(a->'pairs') <> jsonb_array_length(p->'left') then
        return 'answer.pairs must pair every left item';
      end if;
    when 'writing', 'speaking' then
      if jsonb_typeof(a->'accepted_patterns') <> 'array' or jsonb_typeof(a->'criteria') <> 'array'
         or jsonb_typeof(a->'pass_points') <> 'number' then
        return 'open task needs accepted_patterns, criteria and pass_points';
      end if;
    when 'dictation' then null;
    else return 'unsupported type ' || coalesce(t, 'null');
  end case;
  return null;
end $$;

revoke all on function private.exercise_dto(jsonb), private.check_canonical_exercise(jsonb) from public, anon, authenticated;

-- ------------------------------------------------------------------ import of one canonical lesson bundle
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
      insert into public.courses(target_language_code, base_language_code, cefr, title, status, external_id)
      values ('en', 'ru', 'Pre-A1', 'English Pre-A1 · First Steps', 'draft', 'EN-PREA1-FIRST-STEPS') returning id into v_course;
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

/** Rollback: archive the draft an import created (published content is never touched). */
create or replace function public.rollback_content_import(p_import_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := private.require_staff(array['admin','content_editor']::public.staff_role[]);
  imp public.content_imports; v public.lesson_versions;
begin
  select * into imp from public.content_imports where id = p_import_id and outcome = 'created' and not dry_run;
  if imp.id is null then raise exception 'import_not_found' using errcode = 'P0002'; end if;
  select * into v from public.lesson_versions where id = imp.lesson_version_id for update;
  if v.id is null or v.status not in ('draft', 'review') then
    raise exception 'import_not_reversible' using errcode = '22023', detail = 'version already published or archived';
  end if;
  update public.lesson_versions set status = 'archived' where id = v.id;
  delete from private.content_bundles where lesson_version_id = v.id;
  insert into public.content_imports(lesson_external_id, content_version, sha256, dry_run, outcome, details, lesson_version_id, actor_id)
  values (imp.lesson_external_id, imp.content_version, imp.sha256, false, 'rolled_back', jsonb_build_object('import_id', imp.id), v.id, uid);
  perform private.audit('rollback_content_import', 'lesson_version', v.id::text, jsonb_build_object('import_id', imp.id));
  return jsonb_build_object('archived_version_id', v.id);
end $$;

revoke all on function public.import_canonical_lesson(jsonb, boolean), public.rollback_content_import(uuid) from public, anon;
grant execute on function public.import_canonical_lesson(jsonb, boolean), public.rollback_content_import(uuid) to authenticated;
