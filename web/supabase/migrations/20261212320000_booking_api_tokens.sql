-- Owner-issued API tokens for the versioned booking API. The plaintext token
-- is returned once by the create function and only its SHA-256 hash is stored.
-- Token management is scoped to the creating owner, so another owner cannot
-- list or revoke it. Revocation keeps the token row and every activity row.
--
-- The API routes use the service role to resolve a bearer token, enforce its
-- scopes and record one activity row per request. Direct table access stays
-- closed to anon and authenticated callers.

create table public.studio_api_tokens (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 80
    and btrim(name) !~ '[[:cntrl:]]'),
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  token_hint text not null check (token_hint ~ '^studio_[a-f0-9]{8}$'),
  scopes text[] not null check (cardinality(scopes) between 1 and 3
    and scopes <@ array['bookings:read', 'bookings:create', 'bookings:cancel']::text[]),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  expires_at timestamptz not null default (now() + interval '90 days'),
  revoked_at timestamptz,
  revoked_by uuid references auth.users(id) on delete set null
);

create index studio_api_tokens_owner on public.studio_api_tokens (created_by, created_at desc);
create index studio_api_tokens_live on public.studio_api_tokens (expires_at)
  where revoked_at is null;

alter table public.studio_api_tokens enable row level security;
revoke all on public.studio_api_tokens from public, anon, authenticated;
grant all on public.studio_api_tokens to service_role;

create table public.studio_api_activity (
  id uuid primary key default gen_random_uuid(),
  token_id uuid references public.studio_api_tokens(id) on delete restrict,
  token_hint text check (token_hint is null or token_hint ~ '^studio_[a-f0-9]{0,8}$'),
  route text not null check (route ~ '^/[A-Za-z0-9/_-]{1,160}$'),
  method text not null check (method in ('GET', 'POST')),
  status integer not null check (status between 100 and 599),
  bucket text not null check (char_length(bucket) between 1 and 128
    and bucket !~ '[[:cntrl:][:space:]]'),
  created_at timestamptz not null default now()
);

create index studio_api_activity_recent on public.studio_api_activity (created_at desc, id desc);
create index studio_api_activity_token on public.studio_api_activity (token_id, created_at desc);
create index studio_api_activity_rate on public.studio_api_activity (bucket, created_at);

alter table public.studio_api_activity enable row level security;
revoke all on public.studio_api_activity from public, anon, authenticated;
grant all on public.studio_api_activity to service_role;

create function studio_private.api_token_new()
returns text language sql volatile security invoker set search_path = '' as $$
  select 'studio_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
$$;
revoke all on function studio_private.api_token_new() from public, anon, authenticated;

create function studio_private.api_scopes_valid(p_scopes text[])
returns boolean language sql immutable security invoker set search_path = '' as $$
  select p_scopes is not null
    and cardinality(p_scopes) between 1 and 3
    and not exists (select 1 from unnest(p_scopes) item where item is null)
    and p_scopes <@ array['bookings:read', 'bookings:create', 'bookings:cancel']::text[]
$$;
revoke all on function studio_private.api_scopes_valid(text[]) from public, anon, authenticated;

-- The owner can create a token, see its plaintext once, list only the tokens
-- they created and revoke one of those tokens. The owner and MFA check matches
-- the webhook and booking mutation functions.
create function public.studio_api_token_create(p_name text, p_scopes text[])
returns table (token_id uuid, token text, expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  new_token text;
  new_hash text;
  clean_scopes text[];
  created public.studio_api_tokens%rowtype;
begin
  if not coalesce(studio_private.project_staff(true), false) then return; end if;
  if p_name is null or char_length(btrim(p_name)) not between 1 and 80
    or btrim(p_name) ~ '[[:cntrl:]]' then return; end if;
  if not studio_private.api_scopes_valid(p_scopes) then return; end if;

  select array_agg(distinct item order by item) into clean_scopes
  from unnest(p_scopes) item;

  new_token := studio_private.api_token_new();
  new_hash := encode(sha256(convert_to(new_token, 'UTF8')), 'hex');
  insert into public.studio_api_tokens (name, token_hash, token_hint, scopes, created_by)
  values (btrim(p_name), new_hash, left(new_token, 15), clean_scopes, (select auth.uid()))
  returning * into created;

  return query select created.id, new_token, created.expires_at;
end;
$$;

create function public.studio_api_token_list()
returns table (
  id uuid, name text, scopes text[], created_at timestamptz,
  last_used_at timestamptz, expires_at timestamptz, revoked_at timestamptz
) language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return; end if;
  return query
  select t.id, t.name, t.scopes, t.created_at, t.last_used_at, t.expires_at, t.revoked_at
  from public.studio_api_tokens t
  where t.created_by = (select auth.uid())
  order by t.created_at desc, t.id desc;
end;
$$;

create function public.studio_api_token_revoke(p_token uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  if p_token is null then return false; end if;
  update public.studio_api_tokens t
  set revoked_at = now(), revoked_by = (select auth.uid())
  where t.id = p_token and t.created_by = (select auth.uid()) and t.revoked_at is null;
  return found;
end;
$$;

create function public.studio_api_activity_list(p_limit integer default 20)
returns table (
  id uuid, token_id uuid, token_name text, token_hint text,
  route text, method text, status integer, created_at timestamptz
) language plpgsql security definer set search_path = '' as $$
declare
  take integer := coalesce(p_limit, 20);
begin
  if not coalesce(studio_private.project_staff(true), false) then return; end if;
  if take < 1 or take > 50 then take := 20; end if;
  return query
  select a.id, a.token_id, t.name, a.token_hint, a.route, a.method, a.status, a.created_at
  from public.studio_api_activity a
  left join public.studio_api_tokens t on t.id = a.token_id
  where a.token_id is null or t.created_by = (select auth.uid())
  order by a.created_at desc, a.id desc
  limit take;
end;
$$;

-- Service-role functions for the HTTP routes. They are not available to a
-- signed-in browser. Resolve updates last_used_at only for a live token.
create function public.studio_api_token_resolve(p_token text)
returns table (token_id uuid, token_name text, scopes text[])
language plpgsql security definer set search_path = '' as $$
begin
  if p_token is null or char_length(p_token) <> 71
    or p_token !~ '^studio_[a-f0-9]{64}$' then return; end if;

  return query
  update public.studio_api_tokens t
  set last_used_at = now()
  where t.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
    and t.revoked_at is null
    and t.expires_at > now()
    and t.created_by is not null
  returning t.id, t.name, t.scopes;
end;
$$;

create function public.studio_api_rate_ok(p_bucket text, p_limit integer default 120)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_bucket is null or char_length(p_bucket) not between 1 and 128
    or p_bucket ~ '[[:cntrl:][:space:]]' then return false; end if;
  if p_limit is null or p_limit < 1 or p_limit > 1000 then return false; end if;
  return (
    select count(*) < p_limit
    from public.studio_api_activity a
    where a.bucket = p_bucket and a.created_at > now() - interval '1 minute'
  );
end;
$$;

create function public.studio_api_record_request(
  p_token uuid, p_hint text, p_route text, p_method text,
  p_status integer, p_bucket text
) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_route is null or p_route !~ '^/[A-Za-z0-9/_-]{1,160}$' then return false; end if;
  if p_method not in ('GET', 'POST') then return false; end if;
  if p_status is null or p_status not between 100 and 599 then return false; end if;
  if p_bucket is null or char_length(p_bucket) not between 1 and 128
    or p_bucket ~ '[[:cntrl:][:space:]]' then return false; end if;
  if p_hint is not null and (char_length(p_hint) > 15
    or p_hint !~ '^studio_[a-f0-9]{0,8}$') then p_hint := null; end if;
  insert into public.studio_api_activity (token_id, token_hint, route, method, status, bucket)
  values (p_token, p_hint, p_route, p_method, p_status, p_bucket);
  return true;
exception when others then
  return false;
end;
$$;

revoke all on function public.studio_api_token_create(text, text[]),
  public.studio_api_token_list(),
  public.studio_api_token_revoke(uuid),
  public.studio_api_activity_list(integer)
  from public, anon, authenticated;
grant execute on function public.studio_api_token_create(text, text[]),
  public.studio_api_token_list(),
  public.studio_api_token_revoke(uuid),
  public.studio_api_activity_list(integer)
  to authenticated;

revoke all on function public.studio_api_token_resolve(text),
  public.studio_api_rate_ok(text, integer),
  public.studio_api_record_request(uuid, text, text, text, integer, text)
  from public, anon, authenticated;
grant execute on function public.studio_api_token_resolve(text),
  public.studio_api_rate_ok(text, integer),
  public.studio_api_record_request(uuid, text, text, text, integer, text)
  to service_role;

comment on table public.studio_api_tokens is
  'Owner-issued API token hashes. Plaintext is returned once by studio_api_token_create and never stored.';
comment on table public.studio_api_activity is
  'One metadata row per booking API request. No request bodies or client contact details.';
comment on function public.studio_api_token_list() is
  'MFA owner list of tokens created by that owner. Never returns a hash or plaintext token.';
comment on function public.studio_api_token_resolve(text) is
  'Service-role bearer token resolve. A revoked, expired or unknown token returns no row.';
