-- OMALINGO access control: least-privilege grants + Row Level Security.
-- Principle: clients READ their own rows and published content; every write that
-- affects progress, XP, wallet, CEFR, staff roles goes through SECURITY DEFINER
-- functions in 0003 (which re-check ownership and roles).

-- Start from zero privileges for client roles on every public table.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from anon, authenticated, public;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated, public;

-- Enable RLS everywhere.
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
  end loop;
end $$;

-- ---------------------------------------------------------- role helpers
create or replace function public.has_staff_role(roles public.staff_role[])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.staff_roles
    where user_id = auth.uid() and (role = any(roles) or role = 'owner')
  );
$$;
grant execute on function public.has_staff_role(public.staff_role[]) to authenticated;

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.staff_roles where user_id = auth.uid());
$$;
grant execute on function public.is_staff() to authenticated;

-- ----------------------------------------------------- reference content
grant select on public.languages, public.worlds, public.evolution_rules, public.mission_defs
  to anon, authenticated;
create policy languages_read on public.languages for select using (status <> 'hidden' or public.is_staff());
create policy worlds_read on public.worlds for select using (true);
create policy evolution_rules_read on public.evolution_rules for select using (true);
create policy mission_defs_read on public.mission_defs for select using (active or public.is_staff());

-- Course tree: learners see published only; staff see everything.
grant select on public.courses, public.levels, public.lessons, public.lesson_versions, public.exercises
  to authenticated;
create policy courses_read on public.courses for select to authenticated
  using (status = 'published' or public.is_staff());
create policy levels_read on public.levels for select to authenticated
  using (status = 'published' or public.is_staff());
create policy lessons_read on public.lessons for select to authenticated
  using (published_version_id is not null or public.is_staff());
create policy lesson_versions_read on public.lesson_versions for select to authenticated
  using (status = 'published' or public.is_staff());
create policy exercises_read on public.exercises for select to authenticated
  using (
    public.is_staff() or exists (
      select 1 from public.lesson_versions v
      where v.id = exercises.lesson_version_id and v.status = 'published'
    )
  );

-- Staff content editing (drafts only; publishing goes through publish_lesson_version()).
grant insert, update on public.courses, public.levels, public.lessons to authenticated;
grant insert, update, delete on public.exercises to authenticated;
grant insert, update on public.lesson_versions to authenticated;
create policy courses_staff_write on public.courses for insert to authenticated
  with check (public.has_staff_role(array['admin','content_editor']::public.staff_role[]));
create policy courses_staff_update on public.courses for update to authenticated
  using (public.has_staff_role(array['admin','content_editor']::public.staff_role[]));
create policy levels_staff_write on public.levels for insert to authenticated
  with check (public.has_staff_role(array['admin','content_editor']::public.staff_role[]));
create policy levels_staff_update on public.levels for update to authenticated
  using (public.has_staff_role(array['admin','content_editor']::public.staff_role[]));
create policy lessons_staff_write on public.lessons for insert to authenticated
  with check (public.has_staff_role(array['admin','content_editor']::public.staff_role[]));
-- lessons.published_version_id is only changed by publish_lesson_version()
create policy versions_staff_insert on public.lesson_versions for insert to authenticated
  with check (status = 'draft' and public.has_staff_role(array['admin','content_editor']::public.staff_role[]));
create policy versions_staff_update on public.lesson_versions for update to authenticated
  using (status = 'draft' and public.has_staff_role(array['admin','content_editor']::public.staff_role[]))
  with check (status = 'draft');
create policy exercises_staff_insert on public.exercises for insert to authenticated
  with check (public.has_staff_role(array['admin','content_editor']::public.staff_role[])
    and exists (select 1 from public.lesson_versions v where v.id = lesson_version_id and v.status = 'draft'));
create policy exercises_staff_update on public.exercises for update to authenticated
  using (public.has_staff_role(array['admin','content_editor']::public.staff_role[])
    and exists (select 1 from public.lesson_versions v where v.id = lesson_version_id and v.status = 'draft'));
create policy exercises_staff_delete on public.exercises for delete to authenticated
  using (public.has_staff_role(array['admin','content_editor']::public.staff_role[])
    and exists (select 1 from public.lesson_versions v where v.id = lesson_version_id and v.status = 'draft'));
-- Column-level: lessons.published_version_id cannot be written by clients.
revoke update on public.lessons from authenticated;
grant update (sort_order) on public.lessons to authenticated;
create policy lessons_staff_update on public.lessons for update to authenticated
  using (public.has_staff_role(array['admin','content_editor']::public.staff_role[]));
-- lesson_versions: status/published_* columns cannot be written directly.
revoke update on public.lesson_versions from authenticated;
grant update (title, objective, cefr, xp_reward, coin_reward, source) on public.lesson_versions to authenticated;

-- Answer keys: staff editors/reviewers only (learners NEVER).
grant select, insert, update, delete on public.exercise_keys to authenticated;
create policy keys_staff_all on public.exercise_keys for all to authenticated
  using (public.has_staff_role(array['admin','content_editor','reviewer']::public.staff_role[]))
  with check (public.has_staff_role(array['admin','content_editor']::public.staff_role[])
    and exists (select 1 from public.exercises e join public.lesson_versions v on v.id = e.lesson_version_id
                where e.id = exercise_id and v.status = 'draft'));

-- ----------------------------------------------------------- own data
grant select on public.profiles to authenticated;
grant update (display_name, ui_locale, timezone, learning_goal, daily_goal_minutes) on public.profiles to authenticated;
create policy profiles_own_read on public.profiles for select to authenticated using (id = auth.uid());
create policy profiles_own_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

grant select on public.language_profiles, public.lesson_attempts, public.exercise_attempts,
  public.user_lesson_progress, public.wallets, public.transactions, public.streaks,
  public.daily_activity, public.user_mission_claims, public.ai_usage to authenticated;
grant select on public.avatars to authenticated;
grant update (name) on public.avatars to authenticated;

create policy lp_own on public.language_profiles for select to authenticated using (user_id = auth.uid());
create policy la_own on public.lesson_attempts for select to authenticated using (user_id = auth.uid());
create policy ea_own on public.exercise_attempts for select to authenticated using (user_id = auth.uid());
create policy ulp_own on public.user_lesson_progress for select to authenticated using (user_id = auth.uid());
create policy wallets_own on public.wallets for select to authenticated using (user_id = auth.uid());
create policy tx_own on public.transactions for select to authenticated using (user_id = auth.uid());
create policy streaks_own on public.streaks for select to authenticated using (user_id = auth.uid());
create policy da_own on public.daily_activity for select to authenticated using (user_id = auth.uid());
create policy umc_own on public.user_mission_claims for select to authenticated using (user_id = auth.uid());
create policy ai_usage_own on public.ai_usage for select to authenticated using (user_id = auth.uid());
create policy avatars_own_read on public.avatars for select to authenticated using (user_id = auth.uid());
create policy avatars_own_rename on public.avatars for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------------------------------------------------- staff-only tables
grant select on public.staff_roles to authenticated;
create policy staff_roles_read on public.staff_roles for select to authenticated
  using (user_id = auth.uid() or public.has_staff_role(array['admin']::public.staff_role[]));
grant select on public.audit_logs to authenticated;
create policy audit_read on public.audit_logs for select to authenticated
  using (public.has_staff_role(array['admin']::public.staff_role[]));
grant select on public.economy_config, public.ai_config to authenticated;
create policy economy_config_read on public.economy_config for select to authenticated using (true);
create policy ai_config_read on public.ai_config for select to authenticated using (true);
-- analytics_events: no direct client access; written via track_event(), read via aggregate function.
