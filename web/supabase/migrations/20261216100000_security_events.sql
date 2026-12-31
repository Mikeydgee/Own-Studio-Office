-- Security activity history. A member may record and read only their own
-- events. Rows never hold tokens, cookies, email codes or raw user agents.

create table public.studio_security_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  event text not null check (event in (
    'session_revoked', 'passkey_added', 'passkey_renamed', 'passkey_removed',
    'sign_in_failed', 'session_denied'
  )),
  detail jsonb not null default '{}'::jsonb check (
    jsonb_typeof(detail) = 'object' and pg_column_size(detail) <= 2048
  ),
  created_at timestamptz not null default now()
);

create index studio_security_events_member on public.studio_security_events (user_id, created_at desc, id desc);

alter table public.studio_security_events enable row level security;
revoke all on public.studio_security_events from public, anon, authenticated;
grant all on public.studio_security_events to service_role;

create function public.studio_security_event_record(p_event text, p_detail jsonb default '{}'::jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.studio_members m where m.user_id = v_uid and m.enabled
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  insert into public.studio_security_events (user_id, actor_id, event, detail)
  values (v_uid, v_uid, p_event, coalesce(p_detail, '{}'::jsonb))
  returning id into v_id;
  return v_id;
end;
$$;

create function public.studio_security_event_list(p_limit int default 20)
returns table (id uuid, event text, detail jsonb, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.studio_members m where m.user_id = v_uid and m.enabled
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return query
  select e.id, e.event, e.detail, e.created_at
  from public.studio_security_events e
  where e.user_id = v_uid
  order by e.created_at desc, e.id desc
  limit least(greatest(coalesce(p_limit, 20), 1), 100);
end;
$$;

revoke all on function public.studio_security_event_record(text, jsonb) from public, anon;
revoke all on function public.studio_security_event_list(int) from public, anon;
grant execute on function public.studio_security_event_record(text, jsonb) to authenticated;
grant execute on function public.studio_security_event_list(int) to authenticated;
