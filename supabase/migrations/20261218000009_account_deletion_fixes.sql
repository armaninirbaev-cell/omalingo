-- Account deletion fixes (D31).
-- 1) Staff who have audit entries could not delete their account: the FK
--    `audit_logs.actor_id ... on delete set null` performs an UPDATE that the
--    append-only trigger rejected. Allow exactly that anonymising update when it
--    comes from a cascade; every other UPDATE is still blocked.
-- 2) delete_my_account also removes the user's pseudonymous analytics rows,
--    so nothing derived from the account id survives deletion.

create or replace function public.block_audit_mutation() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' and pg_trigger_depth() > 1
     and old.actor_id is not null and new.actor_id is null
     and (to_jsonb(new) - 'actor_id') = (to_jsonb(old) - 'actor_id') then
    return new; -- FK "set null" from account deletion
  end if;
  raise exception 'audit log is append-only';
end $$;

drop trigger audit_logs_no_update on public.audit_logs;
create trigger audit_logs_no_update before update on public.audit_logs
  for each row execute function public.block_audit_mutation();

create or replace function public.delete_my_account(p_confirm text) returns jsonb
language plpgsql security definer set search_path = public, auth as $$
declare uid uuid := private.require_uid();
begin
  if p_confirm is distinct from 'DELETE' then
    raise exception 'confirmation_required' using errcode = '22023';
  end if;
  if exists (select 1 from public.staff_roles where user_id = uid and role = 'owner') then
    raise exception 'owner_cannot_self_delete' using errcode = '42501';
  end if;
  delete from public.analytics_events where pseudo_user_id = private.pseudo_id(uid);
  perform private.log_event(null, 'account_deleted', '{}'::jsonb);
  delete from auth.users where id = uid;  -- cascades to all user-owned rows, revokes sessions
  return jsonb_build_object('deleted', true);
end $$;
