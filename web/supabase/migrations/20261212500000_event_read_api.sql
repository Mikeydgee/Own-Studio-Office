-- Read side of the inbound event API. A token with `events:read` can list the
-- events its owner received from the API and read one event with the outcome
-- of each webhook delivery. Reads are owner-scoped in SQL, ordered newest
-- first and use a keyset cursor on (received_at, id).
--
-- The API never returns the source token or its hint. It returns only the
-- token name, the event and delivery facts. The UI list gains the same
-- per-delivery outcomes so the page and the API show one truth.

-- 1. Allow the new read scope on owner-issued tokens.
alter table public.studio_api_tokens
  drop constraint studio_api_tokens_scopes_check;
alter table public.studio_api_tokens
  add constraint studio_api_tokens_scopes_check check (
    cardinality(scopes) between 1 and 10
    and scopes <@ array[
      'bookings:read', 'bookings:create', 'bookings:cancel', 'bookings:reschedule',
      'bookings:reconcile', 'webhooks:read', 'services:read', 'availability:read',
      'events:write', 'events:read'
    ]::text[]
  );

create or replace function studio_private.api_scopes_valid(p_scopes text[])
returns boolean language sql immutable security invoker set search_path = '' as $$
  select p_scopes is not null
    and cardinality(p_scopes) between 1 and 10
    and cardinality(p_scopes) = (select count(distinct item) from unnest(p_scopes) item)
    and not exists (select 1 from unnest(p_scopes) item where item is null)
    and p_scopes <@ array[
      'bookings:read', 'bookings:create', 'bookings:cancel', 'bookings:reschedule',
      'bookings:reconcile', 'webhooks:read', 'services:read', 'availability:read',
      'events:write', 'events:read'
    ]::text[]
$$;

-- 2. One page of an owner's events, newest first. Delivery counts describe
-- every queued delivery, including a replay. Filters are exact and inclusive.
create function public.studio_api_event_page(
  p_owner uuid,
  p_limit integer default 20,
  p_type text default null,
  p_since timestamptz default null,
  p_until timestamptz default null,
  p_cursor_at timestamptz default null,
  p_cursor_id uuid default null
) returns table (
  event_id uuid,
  event_type text,
  payload jsonb,
  source_name text,
  received_at timestamptz,
  deliveries integer,
  delivered integer,
  failed integer
) language sql security definer set search_path = '' as $$
  select e.id, e.event_type, e.payload, t.name, e.received_at,
    count(d.id)::int as deliveries,
    count(d.id) filter (where d.status = 'delivered')::int as delivered,
    count(d.id) filter (where d.status = 'failed')::int as failed
  from public.studio_inbound_events e
  left join public.studio_api_tokens t on t.id = e.source_token_id
  left join public.studio_webhook_deliveries d on d.event_id = e.id
  where e.owner_id = p_owner
    and (p_type is null or e.event_type = p_type)
    and (p_since is null or e.received_at >= p_since)
    and (p_until is null or e.received_at <= p_until)
    and (p_cursor_at is null or (e.received_at, e.id) < (p_cursor_at, p_cursor_id))
  group by e.id, e.event_type, e.payload, t.name, e.received_at
  order by e.received_at desc, e.id desc
  -- 51 allows the route to look one row ahead and report has_more exactly.
  limit least(greatest(coalesce(p_limit, 20), 1), 51);
$$;

-- 3. One event with every delivery outcome. A foreign or unknown id returns
-- no row, so the route can answer 404 without exposing another owner's event.
create function public.studio_api_event_read(
  p_owner uuid,
  p_event uuid
) returns table (
  event_id uuid,
  event_type text,
  payload jsonb,
  source_name text,
  received_at timestamptz,
  outcomes jsonb
) language sql security definer set search_path = '' as $$
  select e.id, e.event_type, e.payload, t.name, e.received_at,
    coalesce(
      jsonb_agg(jsonb_build_object(
        'delivery_id', d.id,
        'endpoint_id', ep.id,
        'endpoint_label', ep.label,
        'status', d.status,
        'attempts', d.attempts,
        'last_status', d.last_response_code,
        'last_error', d.last_error,
        'created_at', d.created_at,
        'updated_at', d.updated_at,
        'delivered_at', d.delivered_at
      ) order by d.created_at, d.id) filter (where d.id is not null),
      '[]'::jsonb
    ) as outcomes
  from public.studio_inbound_events e
  left join public.studio_api_tokens t on t.id = e.source_token_id
  left join public.studio_webhook_deliveries d on d.event_id = e.id
  left join public.studio_webhook_endpoints ep on ep.id = d.endpoint_id
  where e.owner_id = p_owner and e.id = p_event
  group by e.id, e.event_type, e.payload, t.name, e.received_at;
$$;

-- 4. The page needs the same outcomes, so the owner list carries them too.
drop function public.studio_inbound_event_list(integer);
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
  failed integer,
  outcomes jsonb
) language plpgsql security definer set search_path = '' as $$
declare
  take integer := coalesce(p_limit, 20);
begin
  if not coalesce(studio_private.project_staff(true), false) then return; end if;
  if take < 1 or take > 50 then take := 20; end if;

  return query
  select e.id, e.event_type, e.payload, t.name, t.token_hint, e.received_at,
    counts.deliveries, counts.delivered, counts.failed, counts.items
  from public.studio_inbound_events e
  left join public.studio_api_tokens t on t.id = e.source_token_id
  left join lateral (
    select count(*)::int as deliveries,
      count(*) filter (where d.status = 'delivered')::int as delivered,
      count(*) filter (where d.status = 'failed')::int as failed,
      coalesce(jsonb_agg(jsonb_build_object(
        'delivery_id', d.id,
        'endpoint_id', ep.id,
        'endpoint_label', ep.label,
        'status', d.status,
        'attempts', d.attempts,
        'last_status', d.last_response_code,
        'last_error', d.last_error,
        'created_at', d.created_at,
        'updated_at', d.updated_at,
        'delivered_at', d.delivered_at
      ) order by d.created_at, d.id), '[]'::jsonb) as items
    from public.studio_webhook_deliveries d
    left join public.studio_webhook_endpoints ep on ep.id = d.endpoint_id
    where d.event_id = e.id
  ) counts on true
  where e.owner_id = (select auth.uid())
  order by e.received_at desc, e.id desc
  limit take;
end;
$$;

revoke all on function public.studio_api_event_page(uuid, integer, text, timestamptz, timestamptz, timestamptz, uuid)
  from public, anon, authenticated;
grant execute on function public.studio_api_event_page(uuid, integer, text, timestamptz, timestamptz, timestamptz, uuid)
  to service_role;

revoke all on function public.studio_api_event_read(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.studio_api_event_read(uuid, uuid)
  to service_role;

revoke all on function public.studio_inbound_event_list(integer)
  from public, anon, authenticated;
grant execute on function public.studio_inbound_event_list(integer)
  to authenticated;

comment on function public.studio_api_event_page(uuid, integer, text, timestamptz, timestamptz, timestamptz, uuid) is
  'Service-role page of one owner''s received events, newest first, with delivery counts and an optional type, time window and keyset cursor.';
comment on function public.studio_api_event_read(uuid, uuid) is
  'Service-role read of one event owned by the given owner, with each webhook delivery outcome.';
comment on function public.studio_inbound_event_list(integer) is
  'MFA-owner list of received events with delivery counts and per-delivery outcomes.';
