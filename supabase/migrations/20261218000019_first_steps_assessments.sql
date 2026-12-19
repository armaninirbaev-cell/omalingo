-- FIRST STEPS assessments (D42): four module tests and one final test as separate entities (not lessons).
-- * Canonical test JSON (with answers) is server-only (private.assessments); import is idempotent by sha256,
--   dry run by default, logged in content_imports, and an unused version can be rolled back.
-- * Learners get questions without answers; no feedback until the server ends the attempt.
-- * Closed questions are graded by the server; open answers (writing/speaking) are auto-accepted only when they
--   match the model answer (or listed patterns), otherwise they wait for an independent staff review.
-- * Tests are practice evidence: no XP, coins, skill points or CEFR change (PROPOSED, owner decision).
-- * Draft tests are visible only in tester mode; listening items ("listening_draft", status planned) are not served.

-- ------------------------------------------------------------ canonical store
create table if not exists private.assessments (
  external_id text not null,
  version int not null,
  sha256 text not null,
  kind text not null check (kind in ('module', 'final')),
  course_external_id text not null,
  module_no int,
  status text not null default 'draft' check (status in ('draft', 'approved')),
  bundle jsonb not null,
  imported_by uuid references auth.users(id) on delete set null,
  imported_at timestamptz not null default now(),
  primary key (external_id, version),
  check ((kind = 'module') = (module_no is not null))
);
revoke all on private.assessments from public, anon, authenticated;

create or replace function private.assessment_latest(p_id text) returns private.assessments
language sql stable security definer set search_path = public as $$
  select * from private.assessments where external_id = p_id order by version desc limit 1;
$$;
revoke all on function private.assessment_latest(text) from public, anon, authenticated;

/** Validates one canonical test. Returns an error text or null. */
create or replace function private.check_assessment(t jsonb) returns text
language plpgsql immutable as $$
declare q jsonb; ids text[] := '{}'; oids text[];
begin
  if jsonb_typeof(t) <> 'object' or coalesce(t->>'id', '') !~ '^TEST-[A-Z0-9]+-(MODULE-[0-9]{2}|FINAL)$' then return 'id'; end if;
  if jsonb_typeof(t->'closed_min_ratio') <> 'number' or (t->>'closed_min_ratio')::numeric <= 0 or (t->>'closed_min_ratio')::numeric > 1 then
    return 'closed_min_ratio';
  end if;
  if jsonb_typeof(t->'open_required') <> 'boolean' then return 'open_required'; end if;
  if jsonb_typeof(t->'questions') <> 'array' or jsonb_array_length(t->'questions') not between 1 and 40 then return 'questions'; end if;
  for q in select x from jsonb_array_elements(t->'questions') x loop
    if coalesce(q->>'id', '') = '' or q->>'id' = any(ids) or left(q->>'id', length(t->>'id') + 2) <> (t->>'id') || '-Q' then
      return 'question id ' || coalesce(q->>'id', '?');
    end if;
    ids := ids || (q->>'id');
    if jsonb_typeof(q->'prompt') <> 'object' or coalesce(q->'prompt'->>'ru', '') = '' then return (q->>'id') || ': prompt'; end if;
    case q->>'type'
      when 'single_choice' then
        if jsonb_typeof(q->'options') <> 'array' or jsonb_array_length(q->'options') not between 2 and 8 then return (q->>'id') || ': options'; end if;
        select array_agg(o->>'id') into oids from jsonb_array_elements(q->'options') o;
        if (select count(distinct x) from unnest(oids) x where x is not null) <> jsonb_array_length(q->'options') then
          return (q->>'id') || ': option ids';
        end if;
        if not coalesce(q->'answer'->>'option_id' = any(oids), false) then return (q->>'id') || ': answer.option_id'; end if;
      when 'writing', 'speaking' then
        if coalesce(q->'answer'->>'model', '') = '' then return (q->>'id') || ': answer.model'; end if;
        if q->'answer' ? 'accepted_patterns' and jsonb_typeof(q->'answer'->'accepted_patterns') <> 'array' then
          return (q->>'id') || ': accepted_patterns';
        end if;
      else return (q->>'id') || ': unsupported type ' || coalesce(q->>'type', '?');
    end case;
  end loop;
  return null;
end $$;
revoke all on function private.check_assessment(jsonb) from public, anon, authenticated;

-- ------------------------------------------------------------ attempts
create table if not exists public.assessment_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  assessment_external_id text not null,
  version int not null,
  client_key text not null,
  status text not null default 'in_progress' check (status in ('in_progress', 'completed')),
  result text check (result in ('passed', 'pending_review', 'failed')),
  closed_correct int, closed_total int,
  open_total int, open_accepted int, open_pending int,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (user_id, client_key)
);
create index if not exists assessment_attempts_user_idx on public.assessment_attempts(user_id, assessment_external_id, started_at desc);
alter table public.assessment_attempts enable row level security;
create policy assessment_attempts_own on public.assessment_attempts for select to authenticated using (user_id = auth.uid());
grant select on public.assessment_attempts to authenticated;

create table if not exists public.assessment_answers (
  attempt_id uuid not null references public.assessment_attempts(id) on delete cascade,
  question_id text not null,
  answer jsonb not null,
  evidence text not null check (evidence in ('choice', 'text', 'transcript', 'text_fallback')),
  -- Set only when the server ends the attempt (no feedback during the test).
  is_correct boolean,
  review_status text check (review_status in ('auto_accepted', 'pending', 'accepted', 'rejected')),
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  answered_at timestamptz not null default now(),
  primary key (attempt_id, question_id)
);
alter table public.assessment_answers enable row level security;
create policy assessment_answers_own on public.assessment_answers for select to authenticated
  using (exists (select 1 from public.assessment_attempts a where a.id = attempt_id and a.user_id = auth.uid()));
grant select on public.assessment_answers to authenticated;

-- ------------------------------------------------------------ import (staff)
create or replace function public.import_assessment(p_test jsonb, p_dry_run boolean default true,
  p_course_external_id text default 'EN-PREA1-FIRST-STEPS') returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := private.require_staff(array['admin','content_editor']::public.staff_role[]);
  v_id text := p_test->>'id'; v_err text; v_sha text; v_prev private.assessments; v_ver int;
  v_kind text; v_mod int; v_course uuid;
begin
  v_err := private.check_assessment(p_test);
  if v_err is not null then raise exception 'invalid_import' using errcode = '22023', detail = coalesce(v_id, '?') || ': ' || v_err; end if;
  select id into v_course from public.courses where external_id = p_course_external_id;
  if v_course is null then raise exception 'invalid_import' using errcode = '22023', detail = 'course not imported: ' || p_course_external_id; end if;
  v_kind := case when v_id like '%-FINAL' then 'final' else 'module' end;
  v_mod := case when v_kind = 'module' then substring(v_id from 'MODULE-([0-9]{2})$')::int end;
  if v_kind = 'module' and not exists (select 1 from public.levels where course_id = v_course and sort_order = v_mod) then
    raise exception 'invalid_import' using errcode = '22023', detail = v_id || ': module ' || v_mod || ' not imported';
  end if;
  v_sha := encode(extensions.digest(convert_to(p_test::text, 'UTF8'), 'sha256'), 'hex');
  v_prev := private.assessment_latest(v_id);
  if v_prev.external_id is not null and v_prev.sha256 = v_sha then
    insert into public.content_imports(lesson_external_id, content_version, sha256, dry_run, outcome, details, actor_id)
    values (v_id, v_prev.version, v_sha, p_dry_run, 'unchanged', jsonb_build_object('kind', 'assessment'), uid);
    return jsonb_build_object('assessment', v_id, 'version', v_prev.version, 'outcome', 'unchanged');
  end if;
  v_ver := coalesce(v_prev.version, 0) + 1;
  if not p_dry_run then
    -- New versions start as drafts, whatever the file says; approval is a separate owner decision.
    insert into private.assessments(external_id, version, sha256, kind, course_external_id, module_no, status, bundle, imported_by)
    values (v_id, v_ver, v_sha, v_kind, p_course_external_id, v_mod, 'draft', p_test, uid);
    perform private.audit('import_assessment', 'assessment', v_id, jsonb_build_object('version', v_ver));
  end if;
  insert into public.content_imports(lesson_external_id, content_version, sha256, dry_run, outcome, details, actor_id)
  values (v_id, v_ver, v_sha, p_dry_run, 'created',
          jsonb_build_object('kind', 'assessment', 'questions', jsonb_array_length(p_test->'questions')), uid);
  return jsonb_build_object('assessment', v_id, 'version', v_ver, 'outcome', 'created', 'dry_run', p_dry_run,
                            'questions', jsonb_array_length(p_test->'questions'));
end $$;
revoke all on function public.import_assessment(jsonb, boolean, text) from public, anon;
grant execute on function public.import_assessment(jsonb, boolean, text) to authenticated;

/** Removes an imported test version that nobody has started yet. */
create or replace function public.rollback_assessment_import(p_id text, p_version int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := private.require_staff(array['admin']::public.staff_role[]);
begin
  if exists (select 1 from public.assessment_attempts where assessment_external_id = p_id and version = p_version) then
    raise exception 'assessment_in_use' using errcode = '55006';
  end if;
  delete from private.assessments where external_id = p_id and version = p_version;
  if not found then raise exception 'assessment_not_found' using errcode = 'P0002'; end if;
  insert into public.content_imports(lesson_external_id, content_version, dry_run, outcome, details, actor_id)
  values (p_id, p_version, false, 'rolled_back', jsonb_build_object('kind', 'assessment'), uid);
  perform private.audit('rollback_assessment_import', 'assessment', p_id, jsonb_build_object('version', p_version));
  return jsonb_build_object('assessment', p_id, 'version', p_version, 'outcome', 'rolled_back');
end $$;
revoke all on function public.rollback_assessment_import(text, int) from public, anon;
grant execute on function public.rollback_assessment_import(text, int) to authenticated;

-- ------------------------------------------------------------ availability
/** Level (module) of a module test in a course, or null. */
create or replace function private.assessment_level(p_course uuid, p_module int) returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.levels where course_id = p_course and sort_order = p_module and status = 'published' limit 1;
$$;
revoke all on function private.assessment_level(uuid, int) from public, anon, authenticated;

/** Unlocked when every published lesson of the module (final: of the course) is completed; tester mode opens all. */
create or replace function private.assessment_unlocked(p_uid uuid, p_course uuid, a private.assessments) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v_level uuid;
begin
  if private.course_test_mode(p_course) then return true; end if;
  if a.kind = 'module' then
    v_level := private.assessment_level(p_course, a.module_no);
    if v_level is null then return false; end if;
  end if;
  return exists (select 1 from public.lessons l join public.levels lv on lv.id = l.level_id
                  where lv.course_id = p_course and lv.status = 'published' and l.published_version_id is not null
                    and (v_level is null or lv.id = v_level))
     and not exists (select 1 from public.lessons l join public.levels lv on lv.id = l.level_id
                      where lv.course_id = p_course and lv.status = 'published' and l.published_version_id is not null
                        and (v_level is null or lv.id = v_level)
                        and not exists (select 1 from public.user_lesson_progress p where p.user_id = p_uid and p.lesson_id = l.id));
end $$;
revoke all on function private.assessment_unlocked(uuid, uuid, private.assessments) from public, anon, authenticated;

/** Tests of the learner's course for a language that the learner may see (drafts only in tester mode). */
create or replace function public.get_assessments(p_language text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  uid uuid := private.require_uid();
  v_lang text; v_course uuid; v_ext text; v_test boolean;
begin
  v_lang := coalesce(p_language, (select active_language_code from public.profiles where id = uid));
  select course_id into v_course from public.language_profiles where user_id = uid and language_code = v_lang;
  if v_course is null or not private.course_visible(v_course) then return '[]'::jsonb; end if;
  select external_id into v_ext from public.courses where id = v_course;
  v_test := private.course_test_mode(v_course);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', a.external_id, 'kind', a.kind, 'module', a.module_no,
      'level_id', case when a.kind = 'module' then private.assessment_level(v_course, a.module_no) end,
      'status', a.status,
      'questions', jsonb_array_length(a.bundle->'questions'),
      'open_questions', (select count(*) from jsonb_array_elements(a.bundle->'questions') q where q->>'type' <> 'single_choice'),
      'listening_planned', coalesce(jsonb_array_length(a.bundle->'listening_draft'), 0),
      'closed_min_ratio', (a.bundle->>'closed_min_ratio')::numeric,
      'available', private.assessment_unlocked(uid, v_course, a),
      'in_progress', exists (select 1 from public.assessment_attempts t where t.user_id = uid
                               and t.assessment_external_id = a.external_id and t.status = 'in_progress'),
      'last', (select jsonb_build_object('attempt_id', t.id, 'result', t.result, 'closed_correct', t.closed_correct,
                                         'closed_total', t.closed_total, 'open_pending', t.open_pending, 'completed_at', t.completed_at)
                 from public.assessment_attempts t where t.user_id = uid and t.assessment_external_id = a.external_id
                  and t.status = 'completed' order by t.completed_at desc limit 1),
      'passed', exists (select 1 from public.assessment_attempts t where t.user_id = uid
                          and t.assessment_external_id = a.external_id and t.result = 'passed'))
      order by a.kind = 'final', a.module_no)
    from (select distinct on (external_id) * from private.assessments
           where course_external_id = v_ext and (status = 'approved' or v_test)
           order by external_id, version desc) a), '[]'::jsonb);
end $$;
revoke all on function public.get_assessments(text) from public, anon;
grant execute on function public.get_assessments(text) to authenticated;

-- ------------------------------------------------------------ taking a test
/** Learner DTO of one question: never the answer, feedback, rubric or model. */
create or replace function private.assessment_question_dto(q jsonb) returns jsonb
language sql immutable as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', q->>'id', 'type', q->>'type',
    'prompt', case q->>'type'
      when 'single_choice' then jsonb_build_object('instruction', q->'prompt',
        'options', (select jsonb_agg(jsonb_build_object('id', o->>'id', 'text', o->'text') order by n)
                      from jsonb_array_elements(q->'options') with ordinality u(o, n)))
      when 'writing' then jsonb_build_object('instruction', q->'prompt', 'max_chars', 160)
      else jsonb_build_object('instruction', q->'prompt') end));
$$;
revoke all on function private.assessment_question_dto(jsonb) from public, anon, authenticated;

create or replace function private.assessment_attempt_dto(t public.assessment_attempts) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'attempt_id', t.id, 'status', t.status, 'id', a.external_id, 'kind', a.kind, 'module', a.module_no,
    'closed_min_ratio', (a.bundle->>'closed_min_ratio')::numeric, 'open_required', (a.bundle->>'open_required')::boolean,
    'listening_planned', coalesce(jsonb_array_length(a.bundle->'listening_draft'), 0),
    'questions', (select jsonb_agg(private.assessment_question_dto(q) || jsonb_build_object('answered', s.question_id is not null) order by n)
                    from jsonb_array_elements(a.bundle->'questions') with ordinality u(q, n)
                    left join public.assessment_answers s on s.attempt_id = t.id and s.question_id = q->>'id'))
  from private.assessments a where a.external_id = t.assessment_external_id and a.version = t.version;
$$;
revoke all on function private.assessment_attempt_dto(public.assessment_attempts) from public, anon, authenticated;

create or replace function public.start_assessment(p_id text, p_client_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := private.require_uid();
  v_att public.assessment_attempts; a private.assessments; v_course uuid;
begin
  if coalesce(p_client_key, '') = '' or length(p_client_key) > 100 then raise exception 'invalid_answer' using errcode = '22023'; end if;
  select * into v_att from public.assessment_attempts where user_id = uid and client_key = p_client_key;
  if v_att.id is null then
    -- Resume an unfinished attempt of this test (same pinned version).
    select * into v_att from public.assessment_attempts
     where user_id = uid and assessment_external_id = p_id and status = 'in_progress' order by started_at desc limit 1;
  end if;
  if v_att.id is null then
    a := private.assessment_latest(p_id);
    select c.id into v_course from public.courses c join public.language_profiles lp on lp.course_id = c.id
     where c.external_id = a.course_external_id and lp.user_id = uid limit 1;
    if a.external_id is null or v_course is null or not private.course_visible(v_course)
       or (a.status <> 'approved' and not private.course_test_mode(v_course)) then
      raise exception 'assessment_not_found' using errcode = 'P0002';
    end if;
    if not private.assessment_unlocked(uid, v_course, a) then raise exception 'assessment_locked' using errcode = '42501'; end if;
    insert into public.assessment_attempts(user_id, assessment_external_id, version, client_key)
    values (uid, a.external_id, a.version, p_client_key) returning * into v_att;
    perform private.log_event(uid, 'assessment_started', jsonb_build_object('assessment', p_id));
  end if;
  return private.assessment_attempt_dto(v_att);
end $$;
revoke all on function public.start_assessment(text, text) from public, anon;
grant execute on function public.start_assessment(text, text) to authenticated;

/** Saves (or replaces) an answer while the test runs. Returns no correctness. */
create or replace function public.submit_assessment_answer(p_attempt_id uuid, p_question_id text, p_answer jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := private.require_uid();
  v_att public.assessment_attempts; q jsonb; v_ev text; v_total int; v_done int;
begin
  if p_answer is null or jsonb_typeof(p_answer) <> 'object' or length(p_answer::text) > 2000 then
    raise exception 'invalid_answer' using errcode = '22023';
  end if;
  select * into v_att from public.assessment_attempts where id = p_attempt_id and user_id = uid for update;
  if v_att.id is null then raise exception 'attempt_not_found' using errcode = 'P0002'; end if;
  if v_att.status <> 'in_progress' then raise exception 'attempt_closed' using errcode = '55000'; end if;
  select x, jsonb_array_length(a.bundle->'questions') into q, v_total
    from private.assessments a, jsonb_array_elements(a.bundle->'questions') x
   where a.external_id = v_att.assessment_external_id and a.version = v_att.version and x->>'id' = p_question_id;
  if q is null then raise exception 'question_not_found' using errcode = 'P0002'; end if;
  v_ev := case
    when q->>'type' = 'single_choice' and jsonb_typeof(p_answer->'option_id') = 'string' and length(p_answer->>'option_id') <= 16 then 'choice'
    when q->>'type' = 'writing' and jsonb_typeof(p_answer->'text') = 'string' and length(btrim(p_answer->>'text')) between 1 and 300 then 'text'
    when q->>'type' = 'speaking' and p_answer->>'mode' = 'voice' and jsonb_typeof(p_answer->'texts') = 'array'
         and jsonb_array_length(p_answer->'texts') between 1 and 5
         and not exists (select 1 from jsonb_array_elements(p_answer->'texts') g where jsonb_typeof(g) <> 'string' or length(g #>> '{}') > 300)
      then 'transcript'
    when q->>'type' = 'speaking' and p_answer->>'mode' = 'typed' and jsonb_typeof(p_answer->'text') = 'string'
         and length(btrim(p_answer->>'text')) between 1 and 300 then 'text_fallback'
  end;
  if v_ev is null then raise exception 'invalid_answer' using errcode = '22023'; end if;
  insert into public.assessment_answers(attempt_id, question_id, answer, evidence)
  values (v_att.id, p_question_id, p_answer, v_ev)
  on conflict (attempt_id, question_id) do update set answer = excluded.answer, evidence = excluded.evidence, answered_at = now();
  select count(*) into v_done from public.assessment_answers where attempt_id = v_att.id;
  return jsonb_build_object('saved', true, 'answered', v_done, 'total', v_total);
end $$;
revoke all on function public.submit_assessment_answer(uuid, text, jsonb) from public, anon;
grant execute on function public.submit_assessment_answer(uuid, text, jsonb) to authenticated;

/** Recomputes an attempt's totals and result from its graded answers. */
create or replace function private.assessment_settle(p_attempt uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_att public.assessment_attempts; a private.assessments; c_ok int; c_all int; o_all int; o_acc int; o_pen int; o_rej int; v_res text;
begin
  select * into v_att from public.assessment_attempts where id = p_attempt;
  select * into a from private.assessments where external_id = v_att.assessment_external_id and version = v_att.version;
  select count(*) filter (where s.is_correct), count(*) into c_ok, c_all
    from public.assessment_answers s where s.attempt_id = p_attempt and s.evidence = 'choice';
  select count(*), count(*) filter (where s.review_status in ('auto_accepted', 'accepted')),
         count(*) filter (where s.review_status = 'pending'), count(*) filter (where s.review_status = 'rejected')
    into o_all, o_acc, o_pen, o_rej
    from public.assessment_answers s where s.attempt_id = p_attempt and s.evidence <> 'choice';
  v_res := case
    when c_all > 0 and c_ok::numeric / c_all < (a.bundle->>'closed_min_ratio')::numeric then 'failed'
    when not (a.bundle->>'open_required')::boolean then 'passed'
    when o_rej > 0 then 'failed'
    when o_pen > 0 then 'pending_review'
    else 'passed' end;
  update public.assessment_attempts set closed_correct = c_ok, closed_total = c_all, open_total = o_all,
         open_accepted = o_acc, open_pending = o_pen, result = v_res
   where id = p_attempt;
end $$;
revoke all on function private.assessment_settle(uuid) from public, anon, authenticated;

/** Result with per-question review (shown only after the attempt ends). */
create or replace function private.assessment_result(p_attempt uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'attempt_id', t.id, 'id', t.assessment_external_id, 'kind', a.kind, 'module', a.module_no, 'status', t.status,
    'result', t.result, 'closed_correct', t.closed_correct, 'closed_total', t.closed_total,
    'closed_min_ratio', (a.bundle->>'closed_min_ratio')::numeric,
    'open_total', t.open_total, 'open_accepted', t.open_accepted, 'open_pending', t.open_pending,
    'listening_planned', coalesce(jsonb_array_length(a.bundle->'listening_draft'), 0),
    -- Typed speaking does not confirm speaking; listening is not part of the test yet.
    'pending_skills', to_jsonb(array_remove(array[
        case when exists (select 1 from public.assessment_answers s where s.attempt_id = t.id and s.evidence = 'text_fallback') then 'speaking' end,
        case when coalesce(jsonb_array_length(a.bundle->'listening_draft'), 0) > 0 then 'listening' end], null)),
    'xp_awarded', 0,
    'review', (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', q->>'id', 'type', q->>'type', 'prompt', q->'prompt', 'is_correct', s.is_correct, 'review_status', s.review_status,
        'correct', case when q->>'type' = 'single_choice'
                        then (select o->'text' from jsonb_array_elements(q->'options') o where o->>'id' = q->'answer'->>'option_id')
                        else to_jsonb(q->'answer'->>'model') end,
        'feedback', q->'feedback')) order by n)
      from jsonb_array_elements(a.bundle->'questions') with ordinality u(q, n)
      left join public.assessment_answers s on s.attempt_id = t.id and s.question_id = q->>'id'))
  from public.assessment_attempts t
  join private.assessments a on a.external_id = t.assessment_external_id and a.version = t.version
  where t.id = p_attempt;
$$;
revoke all on function private.assessment_result(uuid) from public, anon, authenticated;

create or replace function public.finish_assessment(p_attempt_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := private.require_uid();
  v_att public.assessment_attempts; a private.assessments; q jsonb; s public.assessment_answers; v_ok boolean; v_pat jsonb;
begin
  select * into v_att from public.assessment_attempts where id = p_attempt_id and user_id = uid for update;
  if v_att.id is null then raise exception 'attempt_not_found' using errcode = 'P0002'; end if;
  if v_att.status = 'completed' then return private.assessment_result(v_att.id); end if;
  select * into a from private.assessments where external_id = v_att.assessment_external_id and version = v_att.version;
  if (select count(*) from public.assessment_answers where attempt_id = v_att.id) < jsonb_array_length(a.bundle->'questions') then
    raise exception 'assessment_incomplete' using errcode = '55000';
  end if;
  for q in select x from jsonb_array_elements(a.bundle->'questions') x loop
    select * into s from public.assessment_answers where attempt_id = v_att.id and question_id = q->>'id';
    if q->>'type' = 'single_choice' then
      update public.assessment_answers set is_correct = (s.answer->>'option_id' = q->'answer'->>'option_id')
       where attempt_id = v_att.id and question_id = s.question_id;
    else
      -- Exact model answer (or a listed pattern) is accepted automatically; anything else waits for a person.
      v_pat := coalesce(q->'answer'->'accepted_patterns', '[]'::jsonb) || jsonb_build_array(q->'answer'->>'model');
      v_ok := case when s.evidence = 'transcript'
                   then exists (select 1 from jsonb_array_elements_text(s.answer->'texts') g where private.open_matches(g, v_pat))
                   else private.open_matches(s.answer->>'text', v_pat) end;
      update public.assessment_answers
         set review_status = case when v_ok then 'auto_accepted' else 'pending' end,
             is_correct = case when v_ok then true end
       where attempt_id = v_att.id and question_id = s.question_id;
    end if;
  end loop;
  update public.assessment_attempts set status = 'completed', completed_at = now() where id = v_att.id;
  perform private.assessment_settle(v_att.id);
  select * into v_att from public.assessment_attempts where id = v_att.id;
  perform private.log_event(uid, 'assessment_completed', jsonb_build_object('assessment', v_att.assessment_external_id, 'result', v_att.result));
  return private.assessment_result(v_att.id);
end $$;
revoke all on function public.finish_assessment(uuid) from public, anon;
grant execute on function public.finish_assessment(uuid) to authenticated;

/** The learner's own result of a finished attempt (e.g. after a staff review). */
create or replace function public.get_assessment_result(p_attempt_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := private.require_uid();
begin
  if not exists (select 1 from public.assessment_attempts where id = p_attempt_id and user_id = uid and status = 'completed') then
    raise exception 'attempt_not_found' using errcode = 'P0002';
  end if;
  return private.assessment_result(p_attempt_id);
end $$;
revoke all on function public.get_assessment_result(uuid) from public, anon;
grant execute on function public.get_assessment_result(uuid) to authenticated;

-- ------------------------------------------------------------ independent review of open answers (staff)
/** Pending open answers, oldest first. No learner identity; a reviewer never sees their own answers. */
create or replace function public.list_assessment_reviews(p_limit int default 50) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := private.require_staff(array['admin','content_editor','reviewer']::public.staff_role[]);
begin
  return coalesce((
    select jsonb_agg(r order by r->>'answered_at') from (
      select jsonb_build_object(
        'attempt_id', s.attempt_id, 'question_id', s.question_id, 'assessment', t.assessment_external_id,
        'type', q->>'type', 'prompt', q->'prompt', 'model', q->'answer'->>'model', 'rubric', q->'answer'->'rubric',
        'evidence', s.evidence,
        'given', case when s.evidence = 'transcript' then s.answer->'texts' else jsonb_build_array(s.answer->>'text') end,
        'answered_at', s.answered_at) r
      from public.assessment_answers s
      join public.assessment_attempts t on t.id = s.attempt_id
      join private.assessments a on a.external_id = t.assessment_external_id and a.version = t.version
      cross join lateral (select x from jsonb_array_elements(a.bundle->'questions') x where x->>'id' = s.question_id) qq(q)
      where s.review_status = 'pending' and t.user_id <> uid
      order by s.answered_at limit least(greatest(coalesce(p_limit, 50), 1), 200)) z), '[]'::jsonb);
end $$;
revoke all on function public.list_assessment_reviews(int) from public, anon;
grant execute on function public.list_assessment_reviews(int) to authenticated;

create or replace function public.review_assessment_answer(p_attempt_id uuid, p_question_id text, p_accept boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := private.require_staff(array['admin','content_editor','reviewer']::public.staff_role[]); v_att public.assessment_attempts;
begin
  if p_accept is null then raise exception 'invalid_answer' using errcode = '22023'; end if;
  select * into v_att from public.assessment_attempts where id = p_attempt_id for update;
  if v_att.id is null then raise exception 'attempt_not_found' using errcode = 'P0002'; end if;
  if v_att.user_id = uid then raise exception 'not_independent' using errcode = '42501'; end if;
  update public.assessment_answers
     set review_status = case when p_accept then 'accepted' else 'rejected' end, is_correct = p_accept,
         reviewed_by = uid, reviewed_at = now()
   where attempt_id = p_attempt_id and question_id = p_question_id and review_status = 'pending';
  if not found then raise exception 'review_not_pending' using errcode = '55000'; end if;
  perform private.assessment_settle(p_attempt_id);
  perform private.audit('review_assessment_answer', 'assessment_attempt', p_attempt_id::text,
    jsonb_build_object('question', p_question_id, 'accepted', p_accept));
  return (select jsonb_build_object('attempt_id', id, 'result', result, 'open_pending', open_pending)
            from public.assessment_attempts where id = p_attempt_id);
end $$;
revoke all on function public.review_assessment_answer(uuid, text, boolean) from public, anon;
grant execute on function public.review_assessment_answer(uuid, text, boolean) to authenticated;
