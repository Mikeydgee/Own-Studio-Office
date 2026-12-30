-- On Supabase, auth.sessions.refreshed_at is timestamp without time zone,
-- while updated_at and created_at are timestamptz. The coalesce failed at
-- runtime, so the session list functions raised an error in production.
-- Read refreshed_at as UTC and cast the aal enum to text.

create or replace function public.studio_auth_session_list()
returns table (
  session_id uuid,
  created_at timestamptz,
  last_active_at timestamptz,
  aal text,
  ip text,
  user_agent text,
  city text,
  region text,
  country text,
  is_current boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_session uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
begin
  if v_uid is null or coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.studio_members m where m.user_id = v_uid and m.enabled
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return query
  select
    s.id,
    s.created_at,
    coalesce((s.refreshed_at at time zone 'UTC'), s.updated_at, s.created_at),
    s.aal::text,
    s.ip::text,
    coalesce(nullif(d.user_agent, ''), s.user_agent),
    d.city,
    d.region,
    d.country,
    s.id = v_session
  from auth.sessions s
  left join public.studio_auth_session_meta d on d.session_id = s.id
  where s.user_id = v_uid
  order by coalesce((s.refreshed_at at time zone 'UTC'), s.updated_at, s.created_at) desc, s.id;
end;
$$;

create or replace function public.studio_owner_member_list()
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
    (select max(coalesce((s.refreshed_at at time zone 'UTC'), s.updated_at, s.created_at))
       from auth.sessions s where s.user_id = m.user_id)
  from public.studio_members m
  order by m.enabled desc, m.role, m.user_id;
end;
$$;

create or replace function public.studio_owner_member_sessions(p_user uuid)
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
    coalesce((s.refreshed_at at time zone 'UTC'), s.updated_at, s.created_at),
    s.aal::text,
    s.ip::text,
    coalesce(nullif(d.user_agent, ''), s.user_agent),
    d.city,
    d.region,
    d.country
  from auth.sessions s
  left join public.studio_auth_session_meta d on d.session_id = s.id
  where s.user_id = p_user
  order by coalesce((s.refreshed_at at time zone 'UTC'), s.updated_at, s.created_at) desc, s.id;
end;
$$;
