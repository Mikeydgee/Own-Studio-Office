-- Inbound integration events. An owner-issued token with `events:write` can
-- post a typed JSON event from a server. The Desk stores the type, payload,
-- source token and received time, then queues one outbound delivery per active
-- endpoint subscribed to `integration.event` in the same transaction.
--
-- The outbound envelope is the same versioned style as a booking event:
--
--   { "version": "2026-12-12", "id": "<event uuid>",
--     "event": "integration.event", "occurred_at": "<received time>",
--     "data": { "type": "<sender type>", "payload": <sender payload> } }
--
-- Receivers route on `data.type`. The source token id, hint and owner stay on
-- the Desk and never enter the signed webhook body. The existing worker,
-- retry budget, signature and delivery log apply without change.

-- 1. Allow the new scope on owner-issued tokens.
alter table public.studio_api_tokens
  drop constraint studio_api_tokens_scopes_check;
alter table public.studio_api_tokens
  add constraint studio_api_tokens_scopes_check check (
    cardinality(scopes) between 1 and 9
    and scopes <@ array[
      'bookings:read', 'bookings:create', 'bookings:cancel', 'bookings:reschedule',
      'bookings:reconcile', 'webhooks:read', 'services:read', 'availability:read',
      'events:write'
    ]::text[]
  );

create or replace function studio_private.api_scopes_valid(p_scopes text[])
returns boolean language sql immutable security invoker set search_path = '' as $$
  select p_scopes is not null
    and cardinality(p_scopes) between 1 and 9
    and cardinality(p_scopes) = (select count(distinct item) from unnest(p_scopes) item)
    and not exists (select 1 from unnest(p_scopes) item where item is null)
    and p_scopes <@ array[
      'bookings:read', 'bookings:create', 'bookings:cancel', 'bookings:reschedule',
      'bookings:reconcile', 'webhooks:read', 'services:read', 'availability:read',
      'events:write'
    ]::text[]
$$;

-- 2. Allow endpoints to subscribe to the inbound event type and allow its
-- deliveries to use the existing delivery log.
alter table public.studio_webhook_endpoints
  drop constraint studio_webhook_endpoints_events_check;
alter table public.studio_webhook_endpoints
  add constraint studio_webhook_endpoints_events_check check (
    cardinality(events) between 1 and 6
    and events <@ array[
      'booking.confirmed', 'booking.cancelled', 'booking.rescheduled',
      'booking.reschedule_requested', 'booking.reschedule_declined',
      'integration.event'
    ]::text[]
  );

create or replace function studio_private.webhook_events_valid(p_events text[])
returns boolean language sql immutable set search_path = '' as $$
  select p_events is not null
    and cardinality(p_events) between 1 and 6
    and cardinality(p_events) = (select count(distinct item) from unnest(p_events) item)
    and not exists (
      select 1 from unnest(p_events) item
      where item not in ('booking.confirmed', 'booking.cancelled', 'booking.rescheduled',
        'booking.reschedule_requested', 'booking.reschedule_declined', 'integration.event')
    )
$$;

alter table public.studio_webhook_deliveries
  drop constraint studio_webhook_deliveries_event_name_check;
alter table public.studio_webhook_deliveries
  add constraint studio_webhook_deliveries_event_name_check check (
    event_name in ('booking.confirmed', 'booking.cancelled', 'booking.rescheduled',
      'booking.reschedule_requested', 'booking.reschedule_declined',
      'webhook.test', 'integration.event')
  );

-- 3. Stored events. Payloads are objects and bounded so the outbound envelope
-- stays inside the delivery body limit. Rows are owner-scoped and readable
-- only through the security-definer list below.
create table public.studio_inbound_events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  source_token_id uuid references public.studio_api_tokens(id) on delete set null,
  event_type text not null check (char_length(event_type) between 1 and 80
    and event_type ~ '^[a-z][a-z0-9_.-]{0,79}$'),
  payload jsonb not null check (jsonb_typeof(payload) = 'object'
    and char_length(payload::text) <= 14000),
  received_at timestamptz not null default now()
);

create index studio_inbound_events_owner
  on public.studio_inbound_events (owner_id, received_at desc, id desc);

alter table public.studio_inbound_events enable row level security;
revoke all on public.studio_inbound_events from public, anon, authenticated;
grant all on public.studio_inbound_events to service_role;

-- 4. Accept one event from the API and fan it out in the same transaction.
-- Service-role only: the route resolves the token and passes its owner. The
-- token is checked again here so a stale or revoked key cannot write.
create function public.studio_inbound_event_accept(
  p_owner uuid,
  p_token uuid,
  p_type text,
  p_payload jsonb
) returns table (event_id uuid, received_at timestamptz, deliveries integer)
language plpgsql security definer set search_path = '' as $$
declare
  new_id uuid := gen_random_uuid();
  new_at timestamptz := now();
  body text;
  queued integer;
begin
  if p_owner is null or p_token is null then return; end if;
  if p_type is null or char_length(p_type) not between 1 and 80
    or p_type !~ '^[a-z][a-z0-9_.-]{0,79}$' then return; end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object'
    or char_length(p_payload::text) > 14000 then return; end if;
  if not exists (
    select 1 from public.studio_api_tokens t
    where t.id = p_token and t.created_by = p_owner
      and t.revoked_at is null and t.expires_at > now()
  ) then return; end if;

  body := jsonb_build_object(
    'version', '2026-12-12',
    'id', new_id,
    'event', 'integration.event',
    'occurred_at', to_char(new_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'data', jsonb_build_object('type', p_type, 'payload', p_payload)
  )::text;
  if char_length(body) > 16000 then return; end if;

  insert into public.studio_inbound_events
    (id, owner_id, source_token_id, event_type, payload, received_at)
  values (new_id, p_owner, p_token, p_type, p_payload, new_at);

  insert into public.studio_webhook_deliveries
    (event_id, endpoint_id, event_name, request_body, status, attempts, next_attempt_at)
  select new_id, e.id, 'integration.event', body, 'queued', 0, now()
  from public.studio_webhook_endpoints e
  where e.enabled
    and e.deleted_at is null
    and e.created_by = p_owner
    and 'integration.event' = any(e.events);
  get diagnostics queued = row_count;

  return query select new_id, new_at, queued;
end;
$$;

-- 5. Owner view of received events with the delivery summary for each row.
create function public.studio_inbound_event_list(p_limit integer default 20)
returns table (
  event_id uuid,
  event_type text,
  payload jsonb,
  source_token_name text,
  source_hint text,
  received_at timestamptz,
  deliveries integer,
  delivered integer,
  failed integer
) language plpgsql security definer set search_path = '' as $$
declare
  take integer := coalesce(p_limit, 20);
begin
  if not coalesce(studio_private.project_staff(true), false) then return; end if;
  if take < 1 or take > 50 then take := 20; end if;

  return query
  select e.id, e.event_type, e.payload, t.name, t.token_hint, e.received_at,
    counts.deliveries, counts.delivered, counts.failed
  from public.studio_inbound_events e
  left join public.studio_api_tokens t on t.id = e.source_token_id
  left join lateral (
    select count(*)::int as deliveries,
      count(*) filter (where d.status = 'delivered')::int as delivered,
      count(*) filter (where d.status = 'failed')::int as failed
    from public.studio_webhook_deliveries d
    where d.event_id = e.id
  ) counts on true
  where e.owner_id = (select auth.uid())
  order by e.received_at desc, e.id desc
  limit take;
end;
$$;

revoke all on function public.studio_inbound_event_accept(uuid, uuid, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.studio_inbound_event_accept(uuid, uuid, text, jsonb)
  to service_role;

revoke all on function public.studio_inbound_event_list(integer)
  from public, anon, authenticated;
grant execute on function public.studio_inbound_event_list(integer)
  to authenticated;

comment on table public.studio_inbound_events is
  'API-received integration events. Stores the sender type, JSON payload, source token and received time.';
comment on function public.studio_inbound_event_accept(uuid, uuid, text, jsonb) is
  'Service-role insert of one inbound event and the fan-out to the same owner''s active endpoints subscribed to integration.event.';
comment on function public.studio_inbound_event_list(integer) is
  'MFA-owner list of received events with the delivery summary for each event.';
