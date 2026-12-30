-- Account management: park and restore accounts, delete access, queue account
-- emails through the approved outbox, owner overviews of members, client
-- access and security activity, plus privacy-safe failed sign-in tracking.
--
-- Every owner RPC requires auth.uid(), aal2 and an enabled owner, like
-- studio_owner_member_list in 20261216120000_owner_access.sql. The directory
-- RPC is readable by any enabled member and exposes only id, email, role and
-- enabled state (no sessions, sign-in times, failures or security events).

alter table public.studio_members add column if not exists parked_at timestamptz;
alter table public.studio_members add column if not exists park_reason text;
alter table public.studio_members drop constraint if exists studio_members_park_reason_check;
alter table public.studio_members add constraint studio_members_park_reason_check
  check (park_reason is null or char_length(park_reason) <= 300);

-- Account lifecycle events join the existing security event history.
alter table public.studio_security_events drop constraint if exists studio_security_events_event_check;
alter table public.studio_security_events add constraint studio_security_events_event_check check (event in (
  'session_revoked', 'passkey_added', 'passkey_renamed', 'passkey_removed',
  'sign_in_failed', 'session_denied',
  'account_added', 'account_parked', 'account_unparked', 'account_deleted',
  'access_email_queued', 'urgent_alert_queued', 'client_access_granted', 'client_access_revoked'
));

-- Failed access attempts. Only hashed email and network buckets are stored;
-- no raw addresses, codes, cookies or user agents. Service role only.
create table public.studio_access_failures (
  id bigint generated always as identity primary key,
  email_hash text not null check (email_hash ~ '^[a-f0-9]{40}$'),
  kind text not null check (kind in (
    'email_code', 'email_request', 'verify_throttle', 'request_throttle',
    'mfa_code', 'passkey', 'not_member', 'disabled', 'client_code'
  )),
  user_id uuid references auth.users(id) on delete set null,
  ip_hash text check (ip_hash is null or ip_hash ~ '^[a-f0-9]{40}$'),
  created_at timestamptz not null default now()
);
create index studio_access_failures_email on public.studio_access_failures (email_hash, created_at desc);
create index studio_access_failures_time on public.studio_access_failures (created_at desc);

alter table public.studio_access_failures enable row level security;
revoke all on public.studio_access_failures from public, anon, authenticated;
grant all on public.studio_access_failures to service_role;

create function public.studio_access_failure_record(
  p_email_hash text,
  p_kind text,
  p_ip_hash text default null,
  p_user uuid default null
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_email_hash is null or p_email_hash !~ '^[a-f0-9]{40}$' then return false; end if;
  if p_kind is null or p_kind not in (
    'email_code', 'email_request', 'verify_throttle', 'request_throttle',
    'mfa_code', 'passkey', 'not_member', 'disabled', 'client_code'
  ) then return false; end if;
  if p_ip_hash is not null and p_ip_hash !~ '^[a-f0-9]{40}$' then return false; end if;

  begin
    insert into public.studio_access_failures (email_hash, kind, ip_hash, user_id)
    values (p_email_hash, p_kind, p_ip_hash, p_user);
  exception when foreign_key_violation then
    insert into public.studio_access_failures (email_hash, kind, ip_hash, user_id)
    values (p_email_hash, p_kind, p_ip_hash, null);
  end;

  delete from public.studio_access_failures where created_at < now() - interval '180 days';
  return true;
end;
$$;

revoke all on function public.studio_access_failure_record(text, text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.studio_access_failure_record(text, text, text, uuid)
  to service_role;

-- Directory for every enabled member. Staff-safe fields only.
create function public.studio_account_directory()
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

revoke all on function public.studio_account_directory() from public, anon;
grant execute on function public.studio_account_directory() to authenticated;

-- Owner overview of every studio member, including encrypted-at-rest Auth email
-- and last sign-in time. Never exposes tokens, passkeys or session details.
create function public.studio_owner_account_list()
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

revoke all on function public.studio_owner_account_list() from public, anon;
grant execute on function public.studio_owner_account_list() to authenticated;

-- Security activity across all accounts, for the owner only.
create function public.studio_owner_security_events(p_limit int default 50)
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

revoke all on function public.studio_owner_security_events(int) from public, anon;
grant execute on function public.studio_owner_security_events(int) to authenticated;

-- Failed access attempts in the recent window, newest first. The page groups
-- them and maps email hashes back to known accounts.
create function public.studio_owner_access_failures(p_days int default 14)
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

revoke all on function public.studio_owner_access_failures(int) from public, anon;
grant execute on function public.studio_owner_access_failures(int) to authenticated;

-- Every named client access grant across projects.
create function public.studio_owner_client_access()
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

revoke all on function public.studio_owner_client_access() from public, anon;
grant execute on function public.studio_owner_client_access() to authenticated;

-- Projects the owner can open for client access, with whether the named
-- client view has been published (the existing grant rule requires it).
create function public.studio_owner_client_projects()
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

revoke all on function public.studio_owner_client_projects() from public, anon;
grant execute on function public.studio_owner_client_projects() to authenticated;

-- Park an account: disable sign-in, record the reason and end every session.
create function public.studio_owner_park_member(p_user uuid, p_reason text)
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

revoke all on function public.studio_owner_park_member(uuid, text) from public, anon;
grant execute on function public.studio_owner_park_member(uuid, text) to authenticated;

create function public.studio_owner_unpark_member(p_user uuid)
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

revoke all on function public.studio_owner_unpark_member(uuid) from public, anon;
grant execute on function public.studio_owner_unpark_member(uuid) to authenticated;

-- Delete access completely: remove every client grant, end every session and
-- remove the studio membership row. Audit rows that point at the Auth user are
-- kept; the page then tries to delete the Auth identity and reports if it stays.
create function public.studio_owner_remove_member(p_user uuid)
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

revoke all on function public.studio_owner_remove_member(uuid) from public, anon;
grant execute on function public.studio_owner_remove_member(uuid) to authenticated;

-- Queue one account email through the approved outbox. The owner previews the
-- exact recipient, subject and body; the existing worker sends it. p_request
-- makes the queue row one-shot, so a double submit never queues twice.
create function public.studio_owner_queue_account_email(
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

revoke all on function public.studio_owner_queue_account_email(uuid, text, text, text, uuid)
  from public, anon;
grant execute on function public.studio_owner_queue_account_email(uuid, text, text, text, uuid)
  to authenticated;
