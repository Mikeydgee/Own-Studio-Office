-- Signed-in staff can review their own Auth sessions, see where each one was
-- last used, and end any session except the one they are using now.
-- Supabase Auth has no admin endpoint to list or revoke one session by id, so
-- these narrow security-definer functions read and delete only rows owned by
-- auth.uid(). Access tokens are refused as soon as the session row is gone.

create table public.studio_auth_session_meta (
  session_id uuid primary key references auth.sessions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  user_agent text not null default '' check (char_length(user_agent) <= 500),
  ip text check (char_length(ip) <= 128),
  city text check (char_length(city) <= 120),
  region text check (char_length(region) <= 120),
  country text check (char_length(country) <= 60),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

alter table public.studio_auth_session_meta enable row level security;
revoke all on public.studio_auth_session_meta from public, anon, authenticated;
grant all on public.studio_auth_session_meta to service_role;

create function public.studio_auth_session_touch(
  p_user_agent text,
  p_ip text,
  p_city text,
  p_region text,
  p_country text
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_session uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
begin
  if v_uid is null or v_session is null then return; end if;
  if not exists (
    select 1 from public.studio_members m where m.user_id = v_uid and m.enabled
  ) then return; end if;
  if not exists (
    select 1 from auth.sessions s where s.id = v_session and s.user_id = v_uid
  ) then return; end if;

  insert into public.studio_auth_session_meta as meta (
    session_id, user_id, user_agent, ip, city, region, country
  ) values (
    v_session, v_uid,
    left(coalesce(p_user_agent, ''), 500),
    nullif(left(coalesce(p_ip, ''), 128), ''),
    nullif(left(coalesce(p_city, ''), 120), ''),
    nullif(left(coalesce(p_region, ''), 120), ''),
    nullif(left(coalesce(p_country, ''), 60), '')
  )
  on conflict (session_id) do update set
    user_agent = excluded.user_agent,
    ip = coalesce(excluded.ip, meta.ip),
    city = coalesce(excluded.city, meta.city),
    region = coalesce(excluded.region, meta.region),
    country = coalesce(excluded.country, meta.country),
    last_seen_at = now()
  where meta.last_seen_at < now() - interval '60 seconds';
end;
$$;

-- True while the caller's access token still points at a live Auth session.
create function public.studio_auth_session_active() returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from auth.sessions s
    where s.id = nullif(auth.jwt() ->> 'session_id', '')::uuid
      and s.user_id = auth.uid()
  )
$$;

create function public.studio_auth_session_list()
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
    coalesce(s.refreshed_at, s.updated_at, s.created_at),
    s.aal,
    s.ip::text,
    coalesce(nullif(d.user_agent, ''), s.user_agent),
    d.city,
    d.region,
    d.country,
    s.id = v_session
  from auth.sessions s
  left join public.studio_auth_session_meta d on d.session_id = s.id
  where s.user_id = v_uid
  order by coalesce(s.refreshed_at, s.updated_at, s.created_at) desc, s.id;
end;
$$;

create function public.studio_auth_session_revoke(p_session uuid) returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_current uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
begin
  if v_uid is null or coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.studio_members m where m.user_id = v_uid and m.enabled
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_session is null then return 'missing'; end if;
  if p_session = v_current then return 'current'; end if;

  delete from auth.sessions s where s.id = p_session and s.user_id = v_uid;
  if found then return 'revoked'; end if;
  return 'missing';
end;
$$;

revoke all on function public.studio_auth_session_touch(text, text, text, text, text) from public;
revoke all on function public.studio_auth_session_active() from public;
revoke all on function public.studio_auth_session_list() from public;
revoke all on function public.studio_auth_session_revoke(uuid) from public;
grant execute on function public.studio_auth_session_touch(text, text, text, text, text) to authenticated;
grant execute on function public.studio_auth_session_active() to authenticated;
grant execute on function public.studio_auth_session_list() to authenticated;
grant execute on function public.studio_auth_session_revoke(uuid) to authenticated;
