-- Owner access review: list members and their sessions, end a member's
-- sessions, and enable or disable a member. Only an enabled owner with aal2
-- can call these functions. An owner can never disable themselves or the
-- last enabled owner.

create function public.studio_owner_member_list()
returns table (
  user_id uuid,
  role text,
  enabled boolean,
  session_count integer,
  last_active_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.studio_members m
    where m.user_id = v_uid and m.enabled and m.role = 'owner'
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return query
  select
    m.user_id,
    m.role,
    m.enabled,
    (select count(*)::int from auth.sessions s where s.user_id = m.user_id),
    (select max(coalesce(s.refreshed_at, s.updated_at, s.created_at))
       from auth.sessions s where s.user_id = m.user_id)
  from public.studio_members m
  order by m.enabled desc, m.role, m.user_id;
end;
$$;

create function public.studio_owner_member_sessions(p_user uuid)
returns table (
  session_id uuid,
  created_at timestamptz,
  last_active_at timestamptz,
  aal text,
  ip text,
  user_agent text,
  city text,
  region text,
  country text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.studio_members m
    where m.user_id = v_uid and m.enabled and m.role = 'owner'
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return query
  select
    s.id,
    s.created_at,
    coalesce(s.refreshed_at, s.updated_at, s.created_at),
    s.aal,
    s.ip::text,
    coalesce(nullif(d.user_agent, ''), s.user_agent),
    d.city,
    d.region,
    d.country
  from auth.sessions s
  left join public.studio_auth_session_meta d on d.session_id = s.id
  where s.user_id = p_user
  order by coalesce(s.refreshed_at, s.updated_at, s.created_at) desc, s.id;
end;
$$;

create function public.studio_owner_revoke_member_sessions(p_user uuid, p_keep_session uuid default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_count integer;
begin
  if v_uid is null or coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.studio_members m
    where m.user_id = v_uid and m.enabled and m.role = 'owner'
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_user is null then return 0; end if;
  if not exists (select 1 from public.studio_members m where m.user_id = p_user) then
    return 0;
  end if;

  delete from auth.sessions s
  where s.user_id = p_user
    and (p_keep_session is null or s.id <> p_keep_session);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

create function public.studio_owner_set_member_enabled(p_user uuid, p_enabled boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_enabled boolean;
begin
  if v_uid is null or coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.studio_members m
    where m.user_id = v_uid and m.enabled and m.role = 'owner'
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_user is null or p_enabled is null then return false; end if;
  if p_user = v_uid and not p_enabled then return false; end if;

  select m.role, m.enabled into v_role, v_enabled
  from public.studio_members m where m.user_id = p_user for update;
  if v_role is null then return false; end if;

  if not p_enabled and v_enabled and v_role = 'owner' then
    if (select count(*) from public.studio_members m
        where m.enabled and m.role = 'owner') <= 1 then
      return false;
    end if;
  end if;

  update public.studio_members m set enabled = p_enabled where m.user_id = p_user;
  if not p_enabled then
    delete from auth.sessions s where s.user_id = p_user;
  end if;
  return true;
end;
$$;

revoke all on function public.studio_owner_member_list() from public, anon;
revoke all on function public.studio_owner_member_sessions(uuid) from public, anon;
revoke all on function public.studio_owner_revoke_member_sessions(uuid, uuid) from public, anon;
revoke all on function public.studio_owner_set_member_enabled(uuid, boolean) from public, anon;
grant execute on function public.studio_owner_member_list() to authenticated;
grant execute on function public.studio_owner_member_sessions(uuid) to authenticated;
grant execute on function public.studio_owner_revoke_member_sessions(uuid, uuid) to authenticated;
grant execute on function public.studio_owner_set_member_enabled(uuid, boolean) to authenticated;
