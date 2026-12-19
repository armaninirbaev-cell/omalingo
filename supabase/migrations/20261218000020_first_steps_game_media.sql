-- FIRST STEPS games with media (D43): Guess the Picture (images) and Sound Hunter (audio) for every lesson.
-- * Media registered for a lesson (lesson_external_id) is readable by learners who see that published lesson,
--   now also audio used only by a game round (not by an exercise).
-- * Sound Hunter works without sound: "I can't listen" reveals the word through the server, which records it;
--   that round's evidence is text_fallback (games give no XP anyway, D40).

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
     where m.storage_path = p_name and m.status <> 'blocked' and m.kind in ('video', 'subtitle', 'image', 'audio')
       and lv.status = 'published' and private.course_visible(lv.course_id));
$$;

create table if not exists private.game_reveals (
  attempt_id uuid not null references public.game_attempts(id) on delete cascade,
  round_index int not null,
  revealed_at timestamptz not null default now(),
  primary key (attempt_id, round_index)
);
revoke all on private.game_reveals from public, anon, authenticated;

/** Sound Hunter without sound: returns the spoken word of a round and records that the text was shown. */
create or replace function public.reveal_game_text(p_attempt_id uuid, p_round int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := private.require_uid(); v_att public.game_attempts; v_round jsonb; v_text text;
begin
  select * into v_att from public.game_attempts where id = p_attempt_id and user_id = uid;
  if v_att.id is null then raise exception 'attempt_not_found' using errcode = 'P0002'; end if;
  if v_att.game_type <> 'sound_hunter' then raise exception 'no_text_fallback' using errcode = 'P0002'; end if;
  v_round := private.lesson_game(v_att.lesson_version_id)->'rounds'->p_round;
  if v_round is null or p_round < 0 then raise exception 'round_not_found' using errcode = 'P0002'; end if;
  select m.transcript into v_text from private.media_assets m
   where m.id = v_round->>'asset_id' and m.kind = 'audio' and m.transcript is not null;
  if v_text is null then raise exception 'no_text_fallback' using errcode = 'P0002'; end if;
  insert into private.game_reveals(attempt_id, round_index) values (p_attempt_id, p_round) on conflict do nothing;
  return jsonb_build_object('text', v_text);
end $$;
revoke all on function public.reveal_game_text(uuid, int) from public, anon;
grant execute on function public.reveal_game_text(uuid, int) to authenticated;

-- Recreated from 000017: the evidence of a round comes from the server's reveal record, not from the client.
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
    values (p_attempt_id, uid, p_round, p_answer, v_ok,
            case when exists (select 1 from private.game_reveals r where r.attempt_id = p_attempt_id and r.round_index = p_round)
                 then 'text_fallback' end)
    on conflict do nothing;
  end if;
  return jsonb_build_object('is_correct', v_ok, 'correct_answer', private.game_correct_answer(v_game, v_round, p_round));
end $$;
