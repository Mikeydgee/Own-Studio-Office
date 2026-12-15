-- Sign out every session for the caller except the one making the request.
-- Same authorization as studio_auth_session_revoke: caller only, aal2, enabled
-- member, never the current session.

create function public.studio_auth_session_revoke_others()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_current uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
  v_count integer := 0;
begin
  if v_uid is null or v_current is null or coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.studio_members m where m.user_id = v_uid and m.enabled
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  delete from auth.sessions s
  where s.user_id = v_uid and s.id <> v_current;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.studio_auth_session_revoke_others() from public, anon;
grant execute on function public.studio_auth_session_revoke_others() to authenticated;
