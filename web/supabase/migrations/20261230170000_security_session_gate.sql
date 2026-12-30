-- SP-01 / SEC-02: every staff or owner gate now requires a live Auth session,
-- not just an unexpired token with aal2. Direct Data API calls with a token
-- whose session was revoked (or ended by park/remove) are refused.
--
-- project_staff is the shared RLS gate; studio_auth_session_active() checks that
-- the token's session_id still exists in auth.sessions for auth.uid().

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


-- studio_account_directory
create or replace function public.studio_account_directory()
returns table (
  user_id uuid,
  email text,
  role text,
  enabled boolean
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
  if coalesce(public.studio_auth_session_active(), false) is not true then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.studio_members m where m.user_id = v_uid and m.enabled
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return query
  select m.user_id, lower(coalesce(to_jsonb(u)->>'email', '')), m.role, m.enabled
  from public.studio_members m
  left join auth.users u on u.id = m.user_id
  order by m.enabled desc, m.role, lower(coalesce(to_jsonb(u)->>'email', '')), m.user_id;
end;
$$;

-- studio_owner_account_list
create or replace function public.studio_owner_account_list()
returns table (
  user_id uuid,
  email text,
  role text,
  enabled boolean,
  parked_at timestamptz,
  park_reason text,
  last_sign_in_at timestamptz,
  session_count integer,
  last_active_at timestamptz,
  client_access_count integer,
  project_count integer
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
  if coalesce(public.studio_auth_session_active(), false) is not true then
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
    lower(coalesce(to_jsonb(u)->>'email', '')),
    m.role,
    m.enabled,
    m.parked_at,
    m.park_reason,
    nullif(to_jsonb(u)->>'last_sign_in_at', '')::timestamptz,
    (select count(*)::int from auth.sessions s where s.user_id = m.user_id),
    (select max(coalesce(s.refreshed_at, s.updated_at, s.created_at))
       from auth.sessions s where s.user_id = m.user_id),
    (select count(*)::int from public.studio_client_memberships c
      where c.user_id = m.user_id and c.revoked_at is null and c.expires_at > now()),
    (select count(*)::int from public.studio_projects)
  from public.studio_members m
  left join auth.users u on u.id = m.user_id
  order by m.enabled desc, m.role, lower(coalesce(to_jsonb(u)->>'email', '')), m.user_id;
end;
$$;

-- studio_owner_security_events
create or replace function public.studio_owner_security_events(p_limit int default 50)
returns table (
  id uuid,
  user_id uuid,
  email text,
  actor_id uuid,
  event text,
  detail jsonb,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_limit int := least(greatest(coalesce(p_limit, 50), 1), 200);
begin
  if v_uid is null or coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if coalesce(public.studio_auth_session_active(), false) is not true then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.studio_members m
    where m.user_id = v_uid and m.enabled and m.role = 'owner'
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return query
  select e.id, e.user_id, lower(coalesce(to_jsonb(u)->>'email', '')), e.actor_id,
    e.event, e.detail, e.created_at
  from public.studio_security_events e
  left join auth.users u on u.id = e.user_id
  order by e.created_at desc, e.id desc
  limit v_limit;
end;
$$;

-- studio_owner_access_failures
create or replace function public.studio_owner_access_failures(p_days int default 14)
returns table (
  email_hash text,
  kind text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_days int := least(greatest(coalesce(p_days, 14), 1), 180);
begin
  if v_uid is null or coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if coalesce(public.studio_auth_session_active(), false) is not true then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.studio_members m
    where m.user_id = v_uid and m.enabled and m.role = 'owner'
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return query
  select f.email_hash, f.kind, f.created_at
  from public.studio_access_failures f
  where f.created_at >= now() - make_interval(days => v_days)
  order by f.created_at desc
  limit 4000;
end;
$$;

-- studio_owner_client_access
create or replace function public.studio_owner_client_access()
returns table (
  project_id uuid,
  project_title text,
  user_id uuid,
  email text,
  display_name text,
  active boolean,
  expires_at timestamptz,
  granted_at timestamptz,
  revoked_at timestamptz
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
  if coalesce(public.studio_auth_session_active(), false) is not true then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.studio_members m
    where m.user_id = v_uid and m.enabled and m.role = 'owner'
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return query
  select c.project_id, p.title, c.user_id, c.email, c.display_name,
    (c.revoked_at is null and c.expires_at > now()
      and c.email = lower(btrim(coalesce(to_jsonb(u)->>'email', '')))
      and nullif(to_jsonb(u)->>'email_confirmed_at', '') is not null),
    c.expires_at, c.granted_at, c.revoked_at
  from public.studio_client_memberships c
  join public.studio_projects p on p.id = c.project_id
  left join auth.users u on u.id = c.user_id
  order by p.title, c.email;
end;
$$;

-- studio_owner_client_projects
create or replace function public.studio_owner_client_projects()
returns table (
  project_id uuid,
  title text,
  published boolean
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
  if coalesce(public.studio_auth_session_active(), false) is not true then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.studio_members m
    where m.user_id = v_uid and m.enabled and m.role = 'owner'
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return query
  select p.id, p.title, (v.published_at is not null)
  from public.studio_projects p
  left join public.studio_client_views v on v.project_id = p.id
  order by p.title, p.id;
end;
$$;

-- studio_owner_park_member
create or replace function public.studio_owner_park_member(p_user uuid, p_reason text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_enabled boolean;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if v_uid is null or coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if coalesce(public.studio_auth_session_active(), false) is not true then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.studio_members m
    where m.user_id = v_uid and m.enabled and m.role = 'owner'
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_user is null or p_user = v_uid then return false; end if;
  if char_length(v_reason) not between 3 and 300 then return false; end if;

  select m.role, m.enabled into v_role, v_enabled
  from public.studio_members m where m.user_id = p_user for update;
  if v_role is null then return false; end if;

  if v_enabled and v_role = 'owner' then
    if (select count(*) from public.studio_members m
        where m.enabled and m.role = 'owner') <= 1 then
      return false;
    end if;
  end if;

  update public.studio_members m
  set enabled = false, parked_at = now(), park_reason = v_reason
  where m.user_id = p_user;
  delete from auth.sessions s where s.user_id = p_user;
  return true;
end;
$$;

-- studio_owner_unpark_member
create or replace function public.studio_owner_unpark_member(p_user uuid)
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
  if coalesce(public.studio_auth_session_active(), false) is not true then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.studio_members m
    where m.user_id = v_uid and m.enabled and m.role = 'owner'
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_user is null then return false; end if;

  select m.role, m.enabled into v_role, v_enabled
  from public.studio_members m where m.user_id = p_user for update;
  if v_role is null then return false; end if;
  if v_enabled and not exists (
    select 1 from public.studio_members m where m.user_id = p_user and m.parked_at is not null
  ) then return false; end if;

  update public.studio_members m
  set enabled = true, parked_at = null, park_reason = null
  where m.user_id = p_user;
  return true;
end;
$$;

-- studio_owner_remove_member
create or replace function public.studio_owner_remove_member(p_user uuid)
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
  if coalesce(public.studio_auth_session_active(), false) is not true then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.studio_members m
    where m.user_id = v_uid and m.enabled and m.role = 'owner'
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_user is null or p_user = v_uid then return false; end if;

  select m.role, m.enabled into v_role, v_enabled
  from public.studio_members m where m.user_id = p_user for update;
  if v_role is null then return false; end if;
  if v_enabled and v_role = 'owner' then
    if (select count(*) from public.studio_members m
        where m.enabled and m.role = 'owner') <= 1 then
      return false;
    end if;
  end if;

  delete from public.studio_client_memberships c where c.user_id = p_user;
  delete from auth.sessions s where s.user_id = p_user;
  delete from public.studio_members m where m.user_id = p_user;
  return found;
end;
$$;

-- studio_owner_queue_account_email
create or replace function public.studio_owner_queue_account_email(
  p_user uuid,
  p_kind text,
  p_subject text,
  p_body text,
  p_request uuid
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_subject text := btrim(coalesce(p_subject, ''));
  v_body text := btrim(coalesce(p_body, ''));
  v_task uuid;
  v_mail uuid;
begin
  if v_uid is null or coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if coalesce(public.studio_auth_session_active(), false) is not true then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.studio_members m
    where m.user_id = v_uid and m.enabled and m.role = 'owner'
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_user is null or p_request is null or p_kind is null or p_kind not in ('access', 'urgent') then
    return null;
  end if;
  if char_length(v_subject) not between 1 and 160 or v_subject ~ '[[:cntrl:]]' then return null; end if;
  if char_length(v_body) not between 1 and 8000 then return null; end if;

  select lower(coalesce(to_jsonb(u)->>'email', '')) into v_email
  from auth.users u where u.id = p_user;
  if v_email is null or char_length(v_email) not between 3 and 254
    or v_email !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$' then return null; end if;

  insert into public.studio_tasks
    (title, detail, lane, agent, status, source_email, source_event)
  values (
    left((case p_kind when 'access' then 'Account access email — ' else 'Urgent account alert — ' end) || v_email, 160),
    v_body, 'Studio', 'pam', 'review', v_email, 'account-mail:' || p_request::text
  ) returning id into v_task;

  insert into public.studio_outbox (task_id, recipient, subject, body, approved_by)
  values (v_task, v_email, v_subject, v_body, v_uid)
  returning id into v_mail;

  return v_mail;
exception when unique_violation then
  return null;
end;
$$;
