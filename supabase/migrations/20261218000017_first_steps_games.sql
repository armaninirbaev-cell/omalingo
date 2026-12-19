-- FIRST STEPS mini-games (D40): 8 types played from the canonical bundle, graded on the server.
-- Games are practice: they give no XP or coins (PROPOSED, owner may change), results are kept for the learner.

create table if not exists public.game_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  lesson_id uuid not null references public.lessons(id) on delete cascade,
  lesson_version_id uuid not null references public.lesson_versions(id) on delete cascade,
  game_external_id text not null,
  game_type text not null,
  client_key text not null check (char_length(client_key) between 8 and 80),
  rounds_total int not null check (rounds_total between 1 and 50),
  correct_count int not null default 0,
  status public.attempt_status not null default 'in_progress',
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (user_id, client_key)
);
create index if not exists game_attempts_user_idx on public.game_attempts(user_id, lesson_id);

create table if not exists public.game_round_answers (
  attempt_id uuid not null references public.game_attempts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  round_index int not null check (round_index >= 0),
  answer jsonb not null,
  is_correct boolean not null,
  evidence text,
  created_at timestamptz not null default now(),
  primary key (attempt_id, round_index)
);

alter table public.game_attempts enable row level security;
alter table public.game_round_answers enable row level security;
grant select on public.game_attempts, public.game_round_answers to authenticated;
drop policy if exists game_attempts_own on public.game_attempts;
create policy game_attempts_own on public.game_attempts for select to authenticated using (user_id = auth.uid());
drop policy if exists game_round_answers_own on public.game_round_answers;
create policy game_round_answers_own on public.game_round_answers for select to authenticated using (user_id = auth.uid());

/** Skill a game trains (shown to the learner; sound games without audio are labelled reading). */
create or replace function private.game_skill(p_type text) returns text language sql immutable as $$
  select case p_type
    when 'sound_hunter' then 'listening'
    when 'sentence_puzzle' then 'grammar'
    when 'true_false' then 'reading'
    when 'word_puzzle' then 'spelling'
    else 'vocabulary' end;
$$;

/** Stable, non-revealing id for the right-hand item i of a pairs round. */
create or replace function private.game_pair_id(p_game text, p_round int, p_i int) returns text language sql immutable as $$
  select 'r' || substr(md5(p_game || ':' || p_round || ':' || p_i), 1, 8);
$$;

/** Learner-safe round: never contains correct_option_id, correct_order, correct or the pairing. */
create or replace function private.game_round_dto(p_game jsonb, p_round jsonb, p_idx int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare t text := p_game->>'type'; gid text := p_game->>'id';
begin
  case t
    when 'quick_quiz' then
      return jsonb_build_object('prompt', p_round->'prompt', 'options', p_round->'options');
    when 'sound_hunter', 'guess_the_picture' then
      return jsonb_build_object('media', private.exercise_media(array[p_round->>'asset_id']), 'options', p_round->'options');
    when 'word_puzzle', 'sentence_puzzle' then
      return jsonb_build_object('tokens', (select jsonb_agg(jsonb_build_object('id', (o - 1)::text, 'text', x) order by o)
                                           from jsonb_array_elements_text(p_round->'tokens') with ordinality u(x, o)));
    when 'true_false' then
      return jsonb_build_object('statement', p_round->'statement');
    when 'memory', 'word_match' then
      return jsonb_build_object(
        'left', (select jsonb_agg(jsonb_build_object('id', 'l' || (o - 1), 'text', pr->'left') order by o)
                   from jsonb_array_elements(p_round->'pairs') with ordinality u(pr, o)),
        'right', (select jsonb_agg(jsonb_build_object('id', private.game_pair_id(gid, p_idx, (o - 1)::int), 'text', pr->'right')
                                   order by private.game_pair_id(gid, p_idx, (o - 1)::int))
                    from jsonb_array_elements(p_round->'pairs') with ordinality u(pr, o)));
    else
      raise exception 'game_type_not_supported' using errcode = '0A000', detail = coalesce(t, 'null');
  end case;
end $$;

create or replace function private.grade_game_round(p_game jsonb, p_round jsonb, p_idx int, p_answer jsonb) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare t text := p_game->>'type'; gid text := p_game->>'id'; n int; given text; expected text;
begin
  if jsonb_typeof(p_answer) <> 'object' then return false; end if;
  case t
    when 'quick_quiz', 'sound_hunter', 'guess_the_picture' then
      return jsonb_typeof(p_answer->'option_id') = 'string' and p_answer->>'option_id' = p_round->>'correct_option_id';
    when 'true_false' then
      return jsonb_typeof(p_answer->'value') = 'boolean' and (p_answer->'value') = (p_round->'correct');
    when 'word_puzzle', 'sentence_puzzle' then
      n := jsonb_array_length(p_round->'tokens');
      if jsonb_typeof(p_answer->'order') <> 'array' or jsonb_array_length(p_answer->'order') <> n
         or (select count(distinct x) from jsonb_array_elements_text(p_answer->'order') x) <> n
         or exists (select 1 from jsonb_array_elements_text(p_answer->'order') x where x !~ '^[0-9]{1,2}$' or x::int >= n) then
        return false;
      end if;
      -- Same visible sequence counts (duplicate letters/words are interchangeable).
      select string_agg(p_round->'tokens'->>(x::int), ' ' order by o) into given
        from jsonb_array_elements_text(p_answer->'order') with ordinality u(x, o);
      select string_agg(p_round->'tokens'->>(x::int), ' ' order by o) into expected
        from jsonb_array_elements_text(p_round->'correct_order') with ordinality u(x, o);
      return given = expected;
    when 'memory', 'word_match' then
      n := jsonb_array_length(p_round->'pairs');
      if jsonb_typeof(p_answer->'pairs') <> 'array' or jsonb_array_length(p_answer->'pairs') <> n then return false; end if;
      return (select array_agg(p::text order by p::text) from jsonb_array_elements(p_answer->'pairs') p)
           = (select array_agg(jsonb_build_array('l' || (o - 1), private.game_pair_id(gid, p_idx, (o - 1)::int))::text
                               order by jsonb_build_array('l' || (o - 1), private.game_pair_id(gid, p_idx, (o - 1)::int))::text)
                from jsonb_array_elements(p_round->'pairs') with ordinality u(pr, o));
    else
      raise exception 'game_type_not_supported' using errcode = '0A000';
  end case;
end $$;

create or replace function private.game_correct_answer(p_game jsonb, p_round jsonb, p_idx int) returns jsonb
language sql stable security definer set search_path = public as $$
  select case p_game->>'type'
    when 'true_false' then jsonb_build_object('value', p_round->'correct')
    when 'word_puzzle' then jsonb_build_object('text',
      (select string_agg(p_round->'tokens'->>(x::int), '' order by o) from jsonb_array_elements_text(p_round->'correct_order') with ordinality u(x, o)))
    when 'sentence_puzzle' then jsonb_build_object('text',
      (select string_agg(p_round->'tokens'->>(x::int), ' ' order by o) from jsonb_array_elements_text(p_round->'correct_order') with ordinality u(x, o)))
    when 'memory' then jsonb_build_object('pairs',
      (select jsonb_agg(jsonb_build_array('l' || (o - 1), private.game_pair_id(p_game->>'id', p_idx, (o - 1)::int)))
         from jsonb_array_elements(p_round->'pairs') with ordinality u(pr, o)))
    when 'word_match' then jsonb_build_object('pairs',
      (select jsonb_agg(jsonb_build_array('l' || (o - 1), private.game_pair_id(p_game->>'id', p_idx, (o - 1)::int)))
         from jsonb_array_elements(p_round->'pairs') with ordinality u(pr, o)))
    else jsonb_build_object('option_id', p_round->'correct_option_id') end;
$$;

/** The lesson's first game from the canonical bundle of its published version. */
create or replace function private.lesson_game(p_version uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select b.bundle->'games'->0 from private.content_bundles b where b.lesson_version_id = p_version
   order by b.content_version desc limit 1;
$$;

revoke all on function private.game_skill(text), private.game_pair_id(text, int, int),
  private.game_round_dto(jsonb, jsonb, int), private.grade_game_round(jsonb, jsonb, int, jsonb),
  private.game_correct_answer(jsonb, jsonb, int), private.lesson_game(uuid) from public, anon, authenticated;

create or replace function public.start_game(p_lesson_id uuid, p_client_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := private.require_uid();
  v_att public.game_attempts; v_ver uuid; v_course uuid; v_idx bigint; v_game jsonb;
begin
  select * into v_att from public.game_attempts where user_id = uid and client_key = p_client_key;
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
    v_game := private.lesson_game(v_ver);
    if v_game is null then raise exception 'game_not_found' using errcode = 'P0002'; end if;
    insert into public.game_attempts(user_id, lesson_id, lesson_version_id, game_external_id, game_type, client_key, rounds_total)
    values (uid, p_lesson_id, v_ver, v_game->>'id', v_game->>'type', p_client_key, jsonb_array_length(v_game->'rounds'))
    returning * into v_att;
    perform private.log_event(uid, 'game_started', jsonb_build_object('game', v_att.game_external_id));
  else
    v_game := private.lesson_game(v_att.lesson_version_id);
  end if;

  return jsonb_build_object(
    'attempt_id', v_att.id,
    'status', v_att.status,
    'game', jsonb_build_object(
      'id', v_game->>'id', 'type', v_game->>'type', 'skill', private.game_skill(v_game->>'type'),
      'timer_required', coalesce((v_game->>'timer_required')::boolean, false),
      'duration_seconds', (v_game->>'duration_seconds')::int,
      'rounds', (select jsonb_agg(private.game_round_dto(v_game, r, (o - 1)::int) || jsonb_build_object(
                    'index', o - 1,
                    'answered', a.attempt_id is not null,
                    'is_correct', a.is_correct) order by o)
                   from jsonb_array_elements(v_game->'rounds') with ordinality u(r, o)
                   left join public.game_round_answers a on a.attempt_id = v_att.id and a.round_index = o - 1))
  );
end $$;

create or replace function public.submit_game_round(p_attempt_id uuid, p_round int, p_answer jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := private.require_uid();
  v_att public.game_attempts; v_game jsonb; v_round jsonb; v_prev public.game_round_answers; v_ok boolean;
begin
  if p_answer is null or length(p_answer::text) > 1000 then raise exception 'invalid_answer' using errcode = '22023'; end if;
  select * into v_att from public.game_attempts where id = p_attempt_id and user_id = uid;
  if v_att.id is null then raise exception 'attempt_not_found' using errcode = 'P0002'; end if;
  v_game := private.lesson_game(v_att.lesson_version_id);
  v_round := v_game->'rounds'->p_round;
  if v_round is null or p_round < 0 then raise exception 'round_not_found' using errcode = 'P0002'; end if;

  select * into v_prev from public.game_round_answers where attempt_id = p_attempt_id and round_index = p_round;
  if v_prev.attempt_id is not null then
    v_ok := v_prev.is_correct;            -- first answer counts; replays are idempotent
  else
    if v_att.status <> 'in_progress' then raise exception 'attempt_closed' using errcode = '22023'; end if;
    v_ok := private.grade_game_round(v_game, v_round, p_round, p_answer);
    insert into public.game_round_answers(attempt_id, user_id, round_index, answer, is_correct, evidence)
    values (p_attempt_id, uid, p_round, p_answer,
            v_ok, case when p_answer->>'mode' = 'text_fallback' then 'text_fallback' end)
    on conflict do nothing;
  end if;
  return jsonb_build_object('is_correct', v_ok, 'correct_answer', private.game_correct_answer(v_game, v_round, p_round));
end $$;

create or replace function public.complete_game(p_attempt_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := private.require_uid(); v_att public.game_attempts; v_answered int; v_ok int;
begin
  select * into v_att from public.game_attempts where id = p_attempt_id and user_id = uid for update;
  if v_att.id is null then raise exception 'attempt_not_found' using errcode = 'P0002'; end if;
  if v_att.status = 'in_progress' then
    select count(*), count(*) filter (where is_correct) into v_answered, v_ok
      from public.game_round_answers where attempt_id = p_attempt_id;
    if v_answered < v_att.rounds_total then raise exception 'game_incomplete' using errcode = '22023'; end if;
    update public.game_attempts set status = 'completed', correct_count = v_ok, completed_at = now()
     where id = p_attempt_id returning * into v_att;
    perform private.log_event(uid, 'game_completed', jsonb_build_object('game', v_att.game_external_id, 'correct', v_ok));
  end if;
  -- Practice only: no XP, coins or skill points (D40).
  return jsonb_build_object('attempt_id', v_att.id, 'correct', v_att.correct_count, 'total', v_att.rounds_total, 'xp_awarded', 0);
end $$;

revoke all on function public.start_game(uuid, text), public.submit_game_round(uuid, int, jsonb), public.complete_game(uuid)
  from public, anon;
grant execute on function public.start_game(uuid, text), public.submit_game_round(uuid, int, jsonb), public.complete_game(uuid)
  to authenticated;

-- Does a published lesson have a game? (for the lesson result screen and the map)
create or replace function public.lesson_has_game(p_lesson_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.lessons l join public.levels lv on lv.id = l.level_id
                  where l.id = p_lesson_id and private.course_visible(lv.course_id)
                    and private.lesson_game(l.published_version_id) is not null);
$$;
revoke all on function public.lesson_has_game(uuid) from public, anon;
grant execute on function public.lesson_has_game(uuid) to authenticated;
