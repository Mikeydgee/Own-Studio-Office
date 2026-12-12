-- Idempotency keys belong to the token owner, not one token. A retry from
-- another key of the same owner replays the original response, while another
-- owner can never dedupe, observe or complete it. The original token stays on
-- the row so the activity trail shows who started the request.
--
-- Existing rows are backfilled from the token owner. Rows whose owner is gone
-- cannot be replayed by anyone and are removed before the column becomes
-- required.

alter table public.studio_api_idempotency
  add column owner_id uuid references auth.users(id) on delete cascade;

delete from public.studio_api_idempotency i
using public.studio_api_tokens t
where t.id = i.token_id and t.created_by is null;

update public.studio_api_idempotency i
set owner_id = t.created_by
from public.studio_api_tokens t
where t.id = i.token_id;

alter table public.studio_api_idempotency alter column owner_id set not null;
alter table public.studio_api_idempotency
  drop constraint studio_api_idempotency_token_id_idem_key_key;
alter table public.studio_api_idempotency
  add constraint studio_api_idempotency_owner_id_idem_key_key unique (owner_id, idem_key);

drop function public.studio_api_idempotency_begin(uuid, text, text, text, text);
drop function public.studio_api_idempotency_finish(uuid, text, integer, text, text);
drop function public.studio_api_idempotency_clear(uuid, text);

-- Reserve a key for the owner or return the completed result. The token must
-- belong to that owner. A pending row older than two minutes is treated as
-- abandoned so a crashed request does not block retries.
create function public.studio_api_idempotency_begin(
  p_owner uuid, p_token uuid, p_key text, p_method text, p_route text, p_hash text
) returns table (
  outcome text, response_status integer, response_body text, response_location text
) language plpgsql security definer set search_path = '' as $$
declare
  inserted uuid;
  existing public.studio_api_idempotency%rowtype;
begin
  if p_owner is null or p_token is null then
    return query select 'invalid'::text, null::integer, null::text, null::text;
    return;
  end if;
  if not exists (
    select 1 from public.studio_api_tokens t
    where t.id = p_token and t.created_by = p_owner
  ) then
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

  insert into public.studio_api_idempotency (owner_id, token_id, idem_key, method, route, request_hash)
  values (p_owner, p_token, p_key, p_method, p_route, p_hash)
  on conflict (owner_id, idem_key) do nothing
  returning id into inserted;
  if inserted is not null then
    return query select 'new'::text, null::integer, null::text, null::text;
    return;
  end if;

  select * into existing
  from public.studio_api_idempotency i
  where i.owner_id = p_owner and i.idem_key = p_key
  for update;

  if not found then
    return query select 'invalid'::text, null::integer, null::text, null::text;
    return;
  end if;

  if existing.expires_at <= now()
    or (existing.response_status is null and existing.created_at < now() - interval '2 minutes') then
    delete from public.studio_api_idempotency where id = existing.id;
    insert into public.studio_api_idempotency (owner_id, token_id, idem_key, method, route, request_hash)
    values (p_owner, p_token, p_key, p_method, p_route, p_hash);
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
  p_owner uuid, p_key text, p_status integer, p_body text, p_location text default null
) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_owner is null or p_key is null then return false; end if;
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
  where i.owner_id = p_owner and i.idem_key = p_key and i.response_status is null;
  return found;
end;
$$;

create function public.studio_api_idempotency_clear(p_owner uuid, p_key text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_owner is null or p_key is null then return false; end if;
  delete from public.studio_api_idempotency i
  where i.owner_id = p_owner and i.idem_key = p_key and i.response_status is null;
  return found;
end;
$$;

revoke all on function public.studio_api_idempotency_begin(uuid, uuid, text, text, text, text),
  public.studio_api_idempotency_finish(uuid, text, integer, text, text),
  public.studio_api_idempotency_clear(uuid, text)
  from public, anon, authenticated;
grant execute on function public.studio_api_idempotency_begin(uuid, uuid, text, text, text, text),
  public.studio_api_idempotency_finish(uuid, text, integer, text, text),
  public.studio_api_idempotency_clear(uuid, text)
  to service_role;

create or replace function public.studio_api_idempotency_available()
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  return coalesce(studio_private.project_staff(true), false)
    and exists (
      select 1 from information_schema.columns c
      where c.table_schema = 'public' and c.table_name = 'studio_api_idempotency'
        and c.column_name = 'owner_id'
    )
    and to_regprocedure('public.studio_api_idempotency_begin(uuid,uuid,text,text,text,text)') is not null;
end;
$$;

revoke all on function public.studio_api_idempotency_available() from public, anon, authenticated;
grant execute on function public.studio_api_idempotency_available() to authenticated;

comment on table public.studio_api_idempotency is
  'Owner-scoped API mutation replays. Stores a request hash and the safe response body, never the request payload.';
comment on function public.studio_api_idempotency_begin(uuid, uuid, text, text, text, text) is
  'Reserve an owner-scoped key, replay a completed response or refuse a changed payload.';
