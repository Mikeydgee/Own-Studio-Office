-- SEC-13: legacy staff checks also require a live Auth session. The shared
-- project_staff() helper is used by legacy project tables, RPCs and policies.
-- A revoked session keeps a valid, unexpired token until it expires, so the
-- AAL and member checks alone are not enough. studio_auth_session_active()
-- returns false once the token's Auth session row is gone.

create or replace function studio_private.project_staff(owner_only boolean default false)
returns boolean language sql stable security invoker set search_path = '' as $$
  select (select auth.jwt() ->> 'aal') = 'aal2'
    and coalesce(public.studio_auth_session_active(), false)
    and exists (
      select 1 from public.studio_members m
      where m.user_id = (select auth.uid()) and m.enabled and (not owner_only or m.role = 'owner')
    )
$$;

revoke all on function studio_private.project_staff(boolean) from public, anon, authenticated;
grant execute on function studio_private.project_staff(boolean) to authenticated;

comment on function studio_private.project_staff(boolean) is
  'MFA member check with a live Auth session. A revoked session token is refused on legacy tables and RPCs.';
