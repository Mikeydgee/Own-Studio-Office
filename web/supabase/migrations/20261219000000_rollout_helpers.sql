-- Shared helpers for the Studio Desk rollout (F01-F28).
-- Access always narrows the existing member and AAL2 rules.

create or replace function studio_private.rollout_owner()
returns boolean language sql stable security invoker set search_path = '' as $$
  select coalesce(studio_private.project_staff(true), false)
$$;

create or replace function studio_private.rollout_staff()
returns boolean language sql stable security invoker set search_path = '' as $$
  select coalesce(studio_private.project_staff(false), false)
$$;

create or replace function studio_private.rollout_touch()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

revoke all on function studio_private.rollout_owner(), studio_private.rollout_staff()
  from public, anon, authenticated;
grant execute on function studio_private.rollout_owner(), studio_private.rollout_staff() to authenticated;
