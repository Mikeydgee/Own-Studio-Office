-- Token-scoped idempotency for the three booking mutations and an observable
-- rate-limit window. A request reserves one row before it runs. A same-key
-- retry replays the stored status and safe JSON body without running the
-- booking handler again, so it cannot create a second booking, reschedule,
-- cancellation or webhook event.
--
-- The table stores only a payload hash, never the request or client details.
-- Responses are the existing safe API projections. Direct access stays closed
-- to anon and authenticated callers; the HTTP routes use the service role.

create table public.studio_api_idempotency (
  id uuid primary key default gen_random_uuid(),
  token_id uuid not null references public.studio_api_tokens(id) on delete cascade,
  idem_key text not null check (
    char_length(idem_key) between 1 and 255
    and idem_key !~ '[[:space:][:cntrl:]]'
  ),
  method text not null check (method = 'POST'),
  route text not null check (route ~ '^/[A-Za-z0-9/_-]{1,160}$'),
  request_hash text not null check (request_hash ~ '^[a-f0-9]{64}$'),
  response_status integer check (response_status between 100 and 599),
  response_body text check (
    response_body is null or char_length(response_body) between 2 and 65536
  ),
  response_location text check (
    response_location is null
    or (char_length(response_location) between 1 and 2048
      and response_location !~ '[[:space:][:cntrl:]]')
  ),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  completed_at timestamptz,
  unique (token_id, idem_key),
  check (expires_at > created_at),
  check (
    (response_status is null and response_body is null and completed_at is null)
    or (response_status is not null and response_body is not null and completed_at is not null)
  )
);

create index studio_api_idempotency_expiry
  on public.studio_api_idempotency (expires_at);

alter table public.studio_api_idempotency enable row level security;
revoke all on public.studio_api_idempotency from public, anon, authenticated;
grant all on public.studio_api_idempotency to service_role;

-- Reserve a key or return the completed result. A pending row older than two
-- minutes is treated as abandoned so a crashed request does not block retries.
create function public.studio_api_idempotency_begin(
  p_token uuid, p_key text, p_method text, p_route text, p_hash text
) returns table (
  outcome text, response_status integer, response_body text, response_location text
) language plpgsql security definer set search_path = '' as $$
declare
  inserted uuid;
  existing public.studio_api_idempotency%rowtype;
begin
  if p_token is null then
    return query select 'invalid'::text, null::integer, null::text, null::text;
    return;
  end if;
  if p_key is null or char_length(p_key) not between 1 and 255
    or p_key ~ '[[:space:][:cntrl:]]' then
    return query select 'invalid'::text, null::integer, null::text, null::text;
    return;
  end if;
  if p_method is distinct from 'POST' then
    return query select 'invalid'::text, null::integer, null::text, null::text;
    return;
  end if;
  if p_route is null or p_route !~ '^/[A-Za-z0-9/_-]{1,160}$'
    or p_hash is null or p_hash !~ '^[a-f0-9]{64}$' then
    return query select 'invalid'::text, null::integer, null::text, null::text;
    return;
  end if;

  insert into public.studio_api_idempotency (token_id, idem_key, method, route, request_hash)
  values (p_token, p_key, p_method, p_route, p_hash)
  on conflict (token_id, idem_key) do nothing
  returning id into inserted;
  if inserted is not null then
    return query select 'new'::text, null::integer, null::text, null::text;
    return;
  end if;

  select * into existing
  from public.studio_api_idempotency i
  where i.token_id = p_token and i.idem_key = p_key
  for update;

  if not found then
    return query select 'invalid'::text, null::integer, null::text, null::text;
    return;
  end if;

  if existing.expires_at <= now()
    or (existing.response_status is null and existing.created_at < now() - interval '2 minutes') then
    delete from public.studio_api_idempotency where id = existing.id;
    insert into public.studio_api_idempotency (token_id, idem_key, method, route, request_hash)
    values (p_token, p_key, p_method, p_route, p_hash);
    return query select 'new'::text, null::integer, null::text, null::text;
    return;
  end if;

  if existing.method <> p_method or existing.route <> p_route or existing.request_hash <> p_hash then
    return query select 'conflict'::text, null::integer, null::text, null::text;
  elsif existing.response_status is not null then
    return query select 'replay'::text, existing.response_status, existing.response_body,
      existing.response_location;
  else
    return query select 'pending'::text, null::integer, null::text, null::text;
  end if;
end;
$$;

create function public.studio_api_idempotency_finish(
  p_token uuid, p_key text, p_status integer, p_body text, p_location text default null
) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_token is null or p_key is null then return false; end if;
  if p_status is null or p_status not between 100 and 599 then return false; end if;
  if p_body is null or char_length(p_body) not between 2 and 65536 then return false; end if;
  if p_location is not null and (char_length(p_location) not between 1 and 2048
    or p_location ~ '[[:space:][:cntrl:]]') then return false; end if;
  update public.studio_api_idempotency i
  set response_status = p_status,
      response_body = p_body,
      response_location = p_location,
      completed_at = now(),
      expires_at = now() + interval '24 hours'
  where i.token_id = p_token and i.idem_key = p_key and i.response_status is null;
  return found;
end;
$$;

create function public.studio_api_idempotency_clear(p_token uuid, p_key text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_token is null or p_key is null then return false; end if;
  delete from public.studio_api_idempotency i
  where i.token_id = p_token and i.idem_key = p_key and i.response_status is null;
  return found;
end;
$$;

-- The same one-minute activity window the limiter enforces, with the exact
-- remaining count and the first moment the window can free a slot.
create function public.studio_api_rate_state(p_bucket text, p_limit integer default 120)
returns table (allowed boolean, remaining integer, reset_at timestamptz)
language plpgsql security definer set search_path = '' as $$
begin
  if p_bucket is null or char_length(p_bucket) not between 1 and 128
    or p_bucket ~ '[[:cntrl:][:space:]]' then return; end if;
  if p_limit is null or p_limit < 1 or p_limit > 1000 then return; end if;
  return query
  select stats.used < p_limit,
    greatest(p_limit - stats.used, 0),
    coalesce(stats.oldest + interval '1 minute', now() + interval '1 minute')
  from (
    select count(*)::integer as used, min(a.created_at) as oldest
    from public.studio_api_activity a
    where a.bucket = p_bucket and a.created_at > now() - interval '1 minute'
  ) stats;
end;
$$;

create function public.studio_api_idempotency_available()
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  return coalesce(studio_private.project_staff(true), false);
end;
$$;

revoke all on function public.studio_api_idempotency_begin(uuid, text, text, text, text),
  public.studio_api_idempotency_finish(uuid, text, integer, text, text),
  public.studio_api_idempotency_clear(uuid, text),
  public.studio_api_rate_state(text, integer)
  from public, anon, authenticated;
grant execute on function public.studio_api_idempotency_begin(uuid, text, text, text, text),
  public.studio_api_idempotency_finish(uuid, text, integer, text, text),
  public.studio_api_idempotency_clear(uuid, text),
  public.studio_api_rate_state(text, integer)
  to service_role;

revoke all on function public.studio_api_idempotency_available() from public, anon, authenticated;
grant execute on function public.studio_api_idempotency_available() to authenticated;

comment on table public.studio_api_idempotency is
  'Token-scoped API mutation replays. Stores a request hash and the safe response body, never the request payload.';
comment on function public.studio_api_idempotency_begin(uuid, text, text, text, text) is
  'Reserve a token-scoped key, replay a completed response or refuse a changed payload.';
comment on function public.studio_api_rate_state(text, integer) is
  'Observable one-minute rate window for response headers; matches studio_api_rate_ok.';
comment on function public.studio_api_idempotency_available() is
  'MFA-owner readiness probe used by the Integrations page; true only when this migration is applied.';
