-- Observable and recoverable webhook delivery. A failed delivery stays as the
-- original row. Replaying it queues a new delivery row for the same event and
-- endpoint, with the same signed body but a new delivery id. The original
-- attempt history is never changed, and the receiver can de-duplicate the
-- event by the event id inside the signed payload.
--
-- Delivery history is owner-scoped by the endpoint creator. The versioned API
-- uses a service-only owner-scoped read and the webhooks:read token scope.

alter table public.studio_webhook_deliveries
  add column replay_of uuid references public.studio_webhook_deliveries(id) on delete set null,
  add column replayed_by uuid references auth.users(id) on delete set null,
  add column replayed_at timestamptz;

alter table public.studio_webhook_deliveries
  drop constraint studio_webhook_deliveries_endpoint_id_event_id_key;

-- One original delivery per endpoint and event. Replays are separate rows with
-- a link to the original and one replay per original.
create unique index studio_webhook_deliveries_original_event
  on public.studio_webhook_deliveries (endpoint_id, event_id)
  where replay_of is null;
create unique index studio_webhook_deliveries_one_replay
  on public.studio_webhook_deliveries (replay_of)
  where replay_of is not null;
create index studio_webhook_deliveries_history
  on public.studio_webhook_deliveries (endpoint_id, created_at desc, id desc);

-- The owner sees recent deliveries for endpoints they created. Every row is
-- safe for the page: no URL, signing secret or raw request body.
create function public.studio_webhook_delivery_list(
  p_endpoint uuid default null,
  p_limit integer default 20
) returns table (
  delivery_id uuid,
  endpoint_id uuid,
  endpoint_label text,
  event_id uuid,
  event_name text,
  status text,
  attempts integer,
  last_response_code integer,
  last_error text,
  created_at timestamptz,
  updated_at timestamptz,
  delivered_at timestamptz,
  replay_of uuid,
  replayed_at timestamptz,
  replay_id uuid
) language plpgsql security definer set search_path = '' as $$
declare
  take integer := coalesce(p_limit, 20);
begin
  if not coalesce(studio_private.project_staff(true), false) then return; end if;
  if take < 1 or take > 50 then take := 20; end if;
  if p_endpoint is not null and not exists (
    select 1 from public.studio_webhook_endpoints e
    where e.id = p_endpoint and e.created_by = (select auth.uid())
  ) then return; end if;

  return query
  select d.id, e.id, e.label, d.event_id, d.event_name, d.status, d.attempts,
    d.last_response_code, d.last_error, d.created_at, d.updated_at, d.delivered_at,
    d.replay_of, d.replayed_at,
    (
      select r.id from public.studio_webhook_deliveries r
      where r.replay_of = d.id
      order by r.created_at desc, r.id desc
      limit 1
    )
  from public.studio_webhook_deliveries d
  join public.studio_webhook_endpoints e on e.id = d.endpoint_id
  where e.created_by = (select auth.uid())
    and (p_endpoint is null or d.endpoint_id = p_endpoint)
  order by d.created_at desc, d.id desc
  limit take;
end;
$$;

-- Replay one failed delivery. The new row copies the exact event payload and
-- event id, then starts a fresh four-attempt budget. A second replay of the
-- same failed row is refused by the unique index.
create function public.studio_webhook_delivery_replay(p_delivery uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  original record;
  new_id uuid;
begin
  if not coalesce(studio_private.project_staff(true), false) then return null; end if;
  if p_delivery is null then return null; end if;

  select d.id, d.event_id, d.endpoint_id, d.event_name, d.request_body,
    d.status as delivery_status, e.enabled as endpoint_enabled,
    e.deleted_at as endpoint_deleted_at
    into original
  from public.studio_webhook_deliveries d
  join public.studio_webhook_endpoints e on e.id = d.endpoint_id
  where d.id = p_delivery
    and e.created_by = (select auth.uid())
  for update of d;
  if not found then return null; end if;
  if original.delivery_status <> 'failed' then return null; end if;
  if not original.endpoint_enabled or original.endpoint_deleted_at is not null then return null; end if;
  if exists (
    select 1 from public.studio_webhook_deliveries r where r.replay_of = p_delivery
  ) then return null; end if;

  insert into public.studio_webhook_deliveries
    (event_id, endpoint_id, event_name, request_body, status, attempts,
     next_attempt_at, replay_of, replayed_by, replayed_at)
  values
    (original.event_id, original.endpoint_id, original.event_name, original.request_body,
     'queued', 0, now(), p_delivery, (select auth.uid()), now())
  returning id into new_id;
  return new_id;
exception when unique_violation then
  return null;
end;
$$;

-- Service-role reads for the versioned API. The owner is the token owner, not
-- a browser session, so this cannot use auth.uid(). Only safe columns leave.
create function public.studio_api_webhook_delivery_page(
  p_owner uuid,
  p_limit integer default 25,
  p_endpoint uuid default null,
  p_status text default null
) returns table (
  delivery_id uuid,
  endpoint_id uuid,
  endpoint_label text,
  event_id uuid,
  event_name text,
  status text,
  attempts integer,
  last_response_code integer,
  last_error text,
  created_at timestamptz,
  updated_at timestamptz,
  delivered_at timestamptz,
  replay_of uuid,
  replayed_at timestamptz,
  replay_id uuid
) language plpgsql stable security definer set search_path = '' as $$
declare
  take integer := coalesce(p_limit, 25);
begin
  if p_owner is null or take < 1 or take > 50 then return; end if;
  if p_status is not null and p_status not in ('queued', 'sending', 'delivered', 'failed', 'skipped') then
    return;
  end if;
  if p_endpoint is not null and not exists (
    select 1 from public.studio_webhook_endpoints e
    where e.id = p_endpoint and e.created_by = p_owner
  ) then return; end if;
  if not exists (
    select 1 from public.studio_members m
    where m.user_id = p_owner and m.enabled and m.role = 'owner'
  ) then return; end if;

  return query
  select d.id, e.id, e.label, d.event_id, d.event_name, d.status, d.attempts,
    d.last_response_code, d.last_error, d.created_at, d.updated_at, d.delivered_at,
    d.replay_of, d.replayed_at,
    (
      select r.id from public.studio_webhook_deliveries r
      where r.replay_of = d.id
      order by r.created_at desc, r.id desc
      limit 1
    )
  from public.studio_webhook_deliveries d
  join public.studio_webhook_endpoints e on e.id = d.endpoint_id
  where e.created_by = p_owner
    and (p_endpoint is null or d.endpoint_id = p_endpoint)
    and (p_status is null or d.status = p_status)
  order by d.created_at desc, d.id desc
  limit take;
end;
$$;

create function public.studio_api_webhook_delivery_read(p_owner uuid, p_delivery uuid)
returns table (
  delivery_id uuid,
  endpoint_id uuid,
  endpoint_label text,
  event_id uuid,
  event_name text,
  status text,
  attempts integer,
  last_response_code integer,
  last_error text,
  created_at timestamptz,
  updated_at timestamptz,
  delivered_at timestamptz,
  replay_of uuid,
  replayed_at timestamptz,
  replay_id uuid
) language plpgsql stable security definer set search_path = '' as $$
begin
  if p_owner is null or p_delivery is null then return; end if;
  if not exists (
    select 1 from public.studio_members m
    where m.user_id = p_owner and m.enabled and m.role = 'owner'
  ) then return; end if;

  return query
  select d.id, e.id, e.label, d.event_id, d.event_name, d.status, d.attempts,
    d.last_response_code, d.last_error, d.created_at, d.updated_at, d.delivered_at,
    d.replay_of, d.replayed_at,
    (
      select r.id from public.studio_webhook_deliveries r
      where r.replay_of = d.id
      order by r.created_at desc, r.id desc
      limit 1
    )
  from public.studio_webhook_deliveries d
  join public.studio_webhook_endpoints e on e.id = d.endpoint_id
  where d.id = p_delivery and e.created_by = p_owner;
end;
$$;

create function public.studio_api_webhook_delivery_available()
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  return coalesce(studio_private.project_staff(true), false);
end;
$$;

-- Add the delivery read scope to owner-issued tokens.
alter table public.studio_api_tokens
  drop constraint studio_api_tokens_scopes_check;

alter table public.studio_api_tokens
  add constraint studio_api_tokens_scopes_check check (
    cardinality(scopes) between 1 and 8
    and scopes <@ array[
      'bookings:read', 'bookings:create', 'bookings:cancel', 'bookings:reschedule',
      'bookings:reconcile', 'webhooks:read', 'services:read', 'availability:read'
    ]::text[]
  );

create or replace function studio_private.api_scopes_valid(p_scopes text[])
returns boolean language sql immutable security invoker set search_path = '' as $$
  select p_scopes is not null
    and cardinality(p_scopes) between 1 and 8
    and cardinality(p_scopes) = (select count(distinct item) from unnest(p_scopes) item)
    and not exists (select 1 from unnest(p_scopes) item where item is null)
    and p_scopes <@ array[
      'bookings:read', 'bookings:create', 'bookings:cancel', 'bookings:reschedule',
      'bookings:reconcile', 'webhooks:read', 'services:read', 'availability:read'
    ]::text[]
$$;

revoke all on function studio_private.api_scopes_valid(text[]) from public, anon, authenticated;

revoke all on function public.studio_webhook_delivery_list(uuid, integer),
  public.studio_webhook_delivery_replay(uuid)
  from public, anon, authenticated;
grant execute on function public.studio_webhook_delivery_list(uuid, integer),
  public.studio_webhook_delivery_replay(uuid)
  to authenticated;

revoke all on function public.studio_api_webhook_delivery_page(uuid, integer, uuid, text),
  public.studio_api_webhook_delivery_read(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.studio_api_webhook_delivery_page(uuid, integer, uuid, text),
  public.studio_api_webhook_delivery_read(uuid, uuid)
  to service_role;

revoke all on function public.studio_api_webhook_delivery_available() from public, anon, authenticated;
grant execute on function public.studio_api_webhook_delivery_available() to authenticated;

comment on column public.studio_webhook_deliveries.replay_of is
  'The failed delivery this row replays. The original row and its attempts stay unchanged.';
comment on function public.studio_webhook_delivery_list(uuid, integer) is
  'MFA-owner delivery history scoped to endpoints that owner created.';
comment on function public.studio_webhook_delivery_replay(uuid) is
  'Queue one new delivery for the same event and endpoint as a failed delivery. Owner-only.';
comment on function public.studio_api_webhook_delivery_page(uuid, integer, uuid, text) is
  'Token-owner delivery status list. Safe columns only; no URL, secret or request body.';
comment on function public.studio_api_webhook_delivery_read(uuid, uuid) is
  'Token-owner delivery status for one delivery. Safe columns only.';
comment on function public.studio_api_webhook_delivery_available() is
  'MFA-owner readiness probe used by the Integrations page.';
