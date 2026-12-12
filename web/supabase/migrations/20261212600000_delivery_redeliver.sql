-- Redelivery of one received event's webhook delivery. An external tool with
-- `deliveries:redeliver` can queue one more attempt for exactly one delivery.
-- The delivery keeps its event id, body and signed timestamp, so the receiver
-- sees the same event and signature again. The new attempt is recorded by the
-- existing worker as the next number; earlier attempts stay untouched.
--
-- The API detail now carries each delivery's attempt history so a tool can see
-- the attempt it caused. The owner UI list carries the same history.

-- 1. Allow the new scope on owner-issued tokens.
alter table public.studio_api_tokens
  drop constraint studio_api_tokens_scopes_check;
alter table public.studio_api_tokens
  add constraint studio_api_tokens_scopes_check check (
    cardinality(scopes) between 1 and 11
    and scopes <@ array[
      'bookings:read', 'bookings:create', 'bookings:cancel', 'bookings:reschedule',
      'bookings:reconcile', 'webhooks:read', 'services:read', 'availability:read',
      'events:write', 'events:read', 'deliveries:redeliver'
    ]::text[]
  );

create or replace function studio_private.api_scopes_valid(p_scopes text[])
returns boolean language sql immutable security invoker set search_path = '' as $$
  select p_scopes is not null
    and cardinality(p_scopes) between 1 and 11
    and cardinality(p_scopes) = (select count(distinct item) from unnest(p_scopes) item)
    and not exists (select 1 from unnest(p_scopes) item where item is null)
    and p_scopes <@ array[
      'bookings:read', 'bookings:create', 'bookings:cancel', 'bookings:reschedule',
      'bookings:reconcile', 'webhooks:read', 'services:read', 'availability:read',
      'events:write', 'events:read', 'deliveries:redeliver'
    ]::text[]
$$;

-- 2. Shared redelivery check. Only the calling owner's event, delivery and
-- endpoint are touched. A foreign row is reported as missing, never as its id.
drop function if exists studio_private.delivery_redeliver(uuid, uuid, uuid);
create function studio_private.delivery_redeliver(
  p_owner uuid,
  p_event uuid,
  p_delivery uuid
) returns table (
  outcome text,
  delivery_id uuid,
  event_id uuid,
  status text,
  attempts integer,
  attempt_limit integer,
  next_attempt_at timestamptz
) language plpgsql security definer set search_path = '' as $$
declare
  target record;
  new_limit integer;
begin
  if p_owner is null or p_event is null or p_delivery is null then
    return query select 'missing_event'::text, null::uuid, null::uuid, null::text,
      null::integer, null::integer, null::timestamptz;
    return;
  end if;
  if not exists (
    select 1 from public.studio_inbound_events e where e.id = p_event and e.owner_id = p_owner
  ) then
    return query select 'missing_event'::text, null::uuid, null::uuid, null::text,
      null::integer, null::integer, null::timestamptz;
    return;
  end if;

  select d.id, d.event_id, d.status, d.attempts, d.attempt_limit,
    e.created_by, e.enabled, e.deleted_at
    into target
  from public.studio_webhook_deliveries d
  join public.studio_webhook_endpoints e on e.id = d.endpoint_id
  where d.id = p_delivery
  for update of d;
  if not found or target.created_by is distinct from p_owner then
    return query select 'missing_delivery'::text, null::uuid, null::uuid, null::text,
      null::integer, null::integer, null::timestamptz;
    return;
  end if;
  if target.event_id is distinct from p_event then
    return query select 'mismatch'::text, null::uuid, p_event, null::text,
      null::integer, null::integer, null::timestamptz;
    return;
  end if;
  if target.status = 'sending' then
    return query select 'busy'::text, p_delivery, p_event, target.status,
      target.attempts, target.attempt_limit, null::timestamptz;
    return;
  end if;
  if not target.enabled or target.deleted_at is not null then
    return query select 'inactive'::text, p_delivery, p_event, target.status,
      target.attempts, target.attempt_limit, null::timestamptz;
    return;
  end if;
  if target.attempts >= 8 then
    return query select 'limit'::text, p_delivery, p_event, target.status,
      target.attempts, target.attempt_limit, null::timestamptz;
    return;
  end if;

  new_limit := least(greatest(target.attempt_limit, target.attempts + 1), 8);
  update public.studio_webhook_deliveries d
  set status = 'queued', attempt_limit = new_limit, next_attempt_at = now(),
      claim_token = null, claimed_at = null, updated_at = now()
  where d.id = p_delivery;

  return query select 'ok'::text, p_delivery, p_event, 'queued'::text,
    target.attempts, new_limit, now();
end;
$$;

revoke all on function studio_private.delivery_redeliver(uuid, uuid, uuid)
  from public, anon, authenticated;

-- 3. Service-role entry for the versioned API.
create function public.studio_api_delivery_redeliver(
  p_owner uuid,
  p_event uuid,
  p_delivery uuid
) returns table (
  outcome text,
  delivery_id uuid,
  event_id uuid,
  status text,
  attempts integer,
  attempt_limit integer,
  next_attempt_at timestamptz
) language sql security definer set search_path = '' as $$
  select * from studio_private.delivery_redeliver(p_owner, p_event, p_delivery);
$$;

revoke all on function public.studio_api_delivery_redeliver(uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.studio_api_delivery_redeliver(uuid, uuid, uuid)
  to service_role;

-- 4. Owner entry for the Integrations page. A staff session may only act on
-- its own event and delivery; the shared check enforces that again.
create function public.studio_inbound_event_delivery_redeliver(
  p_event uuid,
  p_delivery uuid
) returns text language plpgsql security definer set search_path = '' as $$
declare
  result text;
begin
  if not coalesce(studio_private.project_staff(true), false) then return 'denied'; end if;
  if p_event is null or p_delivery is null then return 'missing'; end if;
  select outcome into result
  from studio_private.delivery_redeliver((select auth.uid()), p_event, p_delivery);
  return case when result = 'ok' then 'queued' else coalesce(result, 'missing') end;
end;
$$;

revoke all on function public.studio_inbound_event_delivery_redeliver(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.studio_inbound_event_delivery_redeliver(uuid, uuid)
  to authenticated;

-- 5. The event detail now carries each delivery's attempt history.
create or replace function public.studio_api_event_read(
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
        'delivered_at', d.delivered_at,
        'attempt_history', (
          select coalesce(jsonb_agg(jsonb_build_object(
            'attempt', a.attempt,
            'status', a.status,
            'http_status', a.response_code,
            'error', a.error,
            'started_at', a.started_at,
            'finished_at', a.finished_at
          ) order by a.attempt), '[]'::jsonb)
          from public.studio_webhook_attempts a where a.delivery_id = d.id
        )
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

-- 6. The owner list carries the same attempt history and a redeliver control.
create or replace function public.studio_inbound_event_list(p_limit integer default 20)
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
        'delivered_at', d.delivered_at,
        'attempt_history', (
          select coalesce(jsonb_agg(jsonb_build_object(
            'attempt', a.attempt,
            'status', a.status,
            'http_status', a.response_code,
            'error', a.error,
            'started_at', a.started_at,
            'finished_at', a.finished_at
          ) order by a.attempt), '[]'::jsonb)
          from public.studio_webhook_attempts a where a.delivery_id = d.id
        )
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

comment on function public.studio_api_delivery_redeliver(uuid, uuid, uuid) is
  'Service-role queue of one more attempt for one delivery owned by the event owner. Keeps the body and signature.';
comment on function public.studio_inbound_event_delivery_redeliver(uuid, uuid) is
  'MFA-owner queue of one more attempt for one of their received event deliveries.';
