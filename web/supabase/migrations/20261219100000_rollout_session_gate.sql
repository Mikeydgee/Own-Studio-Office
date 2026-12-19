-- Shared rollout access requires a live Auth session. The same gate applies to
-- direct actor/member branches in approval and time-entry policies and to the
-- rollout guard triggers.

create or replace function studio_private.rollout_owner()
returns boolean language sql stable security invoker set search_path = '' as $$
  select coalesce(studio_private.project_staff(true), false)
    and coalesce(public.studio_auth_session_active(), false)
$$;

create or replace function studio_private.rollout_staff()
returns boolean language sql stable security invoker set search_path = '' as $$
  select coalesce(studio_private.project_staff(false), false)
    and coalesce(public.studio_auth_session_active(), false)
$$;

create or replace function studio_private.rollout_guard_proposal_state()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  old_state text;
begin
  old_state := case when tg_op = 'UPDATE' then old.state else null end;
  if current_user not in ('service_role', 'postgres')
    and (new.state in ('accepted', 'delivered', 'declined') or old_state in ('accepted', 'delivered', 'declined'))
    and not coalesce(studio_private.rollout_owner(), false) then
    raise exception 'owner approval required for proposal state';
  end if;
  return new;
end;
$$;

create or replace function studio_private.rollout_guard_scope_signal()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  old_hold boolean;
  old_confirmed uuid;
begin
  old_hold := case when tg_op = 'UPDATE' then old.hold_work else false end;
  old_confirmed := case when tg_op = 'UPDATE' then old.confirmed_by else null end;
  if current_user not in ('service_role', 'postgres')
    and (new.hold_work is distinct from old_hold and new.hold_work)
    and not coalesce(studio_private.rollout_owner(), false) then
    raise exception 'owner confirmation required to hold work';
  end if;
  if current_user not in ('service_role', 'postgres')
    and new.confirmed_by is not null and new.confirmed_by is distinct from old_confirmed
    and not coalesce(studio_private.rollout_owner(), false) then
    raise exception 'owner confirmation required';
  end if;
  return new;
end;
$$;

create or replace function studio_private.rollout_guard_update_pack()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if current_user not in ('service_role', 'postgres')
    and (new.state in ('approved', 'published') or new.approved_by is not null)
    and not coalesce(studio_private.rollout_owner(), false) then
    raise exception 'owner approval required for client update';
  end if;
  return new;
end;
$$;

create or replace function studio_private.rollout_guard_derivative()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  old_state text;
begin
  old_state := case when tg_op = 'UPDATE' then old.review_state else null end;
  if current_user not in ('service_role', 'postgres')
    and not coalesce(studio_private.rollout_owner(), false) then
    if new.review_state in ('approved', 'revoked') or old_state in ('approved', 'revoked') then
      raise exception 'owner approval required for derivative';
    end if;
  end if;
  return new;
end;
$$;

create or replace function studio_private.rollout_guard_content_variant()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  old_state text;
  old_scheduled timestamptz;
begin
  old_state := case when tg_op = 'UPDATE' then old.state else null end;
  old_scheduled := case when tg_op = 'UPDATE' then old.scheduled_at else null end;
  if current_user not in ('service_role', 'postgres')
    and not coalesce(studio_private.rollout_owner(), false) then
    if new.state not in ('draft', 'blocked') or old_state is not null and old_state not in ('draft', 'blocked')
      or new.approved_by is not null or new.approval_ref is not null
      or new.publication_ref is not null or new.publication_url is not null
      or new.scheduled_at is distinct from old_scheduled then
      raise exception 'owner approval required for content variant';
    end if;
  end if;
  return new;
end;
$$;

drop policy studio_approval_confirmation_select on public.studio_approval_confirmation;
create policy studio_approval_confirmation_select on public.studio_approval_confirmation
  for select to authenticated using (
    (actor_id = (select auth.uid()) and (select studio_private.rollout_staff()))
    or (select studio_private.rollout_owner())
  );

drop policy studio_approval_record_select on public.studio_approval_record;
create policy studio_approval_record_select on public.studio_approval_record
  for select to authenticated using (
    (actor_id = (select auth.uid()) and (select studio_private.rollout_staff()))
    or (select studio_private.rollout_owner())
  );

drop policy studio_time_entry_select on public.studio_time_entry;
create policy studio_time_entry_select on public.studio_time_entry
  for select to authenticated using (
    (member_id = (select auth.uid()) and (select studio_private.rollout_staff()))
    or (select studio_private.rollout_owner())
  );

drop policy studio_time_entry_update on public.studio_time_entry;
create policy studio_time_entry_update on public.studio_time_entry
  for update to authenticated using (
    (member_id = (select auth.uid()) and (select studio_private.rollout_staff()))
    or (select studio_private.rollout_owner())
  ) with check (
    (member_id = (select auth.uid()) and (select studio_private.rollout_staff()))
    or (select studio_private.rollout_owner())
  );
