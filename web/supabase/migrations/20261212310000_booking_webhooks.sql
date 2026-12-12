-- Owner-configurable outbound webhooks. A booking change enqueues one durable
-- delivery per active subscribed endpoint in the same transaction. A worker
-- claims one due delivery, sends one HTTP request and records the outcome.
-- Payloads contain only the safe booking fields used by the calendar export:
-- no client name, email, phone, notes or payment data.

create table public.studio_webhook_endpoints (
  id uuid primary key default gen_random_uuid(),
  label text not null check (char_length(btrim(label)) between 1 and 80
    and btrim(label) !~ '[[:cntrl:]]'),
  url text not null check (char_length(btrim(url)) between 8 and 2048
    and btrim(url) !~ '[[:space:][:cntrl:]]' and btrim(url) ~* '^https?://'),
  events text[] not null check (cardinality(events) between 1 and 5
    and events <@ array['booking.confirmed', 'booking.cancelled', 'booking.rescheduled',
      'booking.reschedule_requested', 'booking.reschedule_declined']::text[]),
  secret text not null check (secret ~ '^[a-f0-9]{64}$'),
  enabled boolean not null default true,
  deleted_at timestamptz,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  secret_rotated_at timestamptz not null default now()
);

create index studio_webhook_endpoints_active
  on public.studio_webhook_endpoints (created_at)
  where deleted_at is null;

create table public.studio_webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null,
  endpoint_id uuid not null references public.studio_webhook_endpoints(id) on delete restrict,
  event_name text not null check (event_name in ('booking.confirmed', 'booking.cancelled',
    'booking.rescheduled', 'booking.reschedule_requested', 'booking.reschedule_declined')),
  request_body text not null check (char_length(request_body) between 2 and 16000),
  status text not null default 'queued' check (status in ('queued', 'sending', 'delivered', 'failed', 'skipped')),
  attempts integer not null default 0 check (attempts between 0 and 4),
  next_attempt_at timestamptz default now(),
  claim_token uuid,
  claimed_at timestamptz,
  last_response_code integer check (last_response_code is null
    or last_response_code between 100 and 599),
  last_error text check (last_error is null
    or (char_length(btrim(last_error)) between 1 and 500 and btrim(last_error) !~ '[[:cntrl:]]')),
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (endpoint_id, event_id)
);

create index studio_webhook_deliveries_due
  on public.studio_webhook_deliveries (next_attempt_at, created_at)
  where status in ('queued', 'sending');

create table public.studio_webhook_attempts (
  id uuid primary key default gen_random_uuid(),
  delivery_id uuid not null references public.studio_webhook_deliveries(id) on delete cascade,
  endpoint_id uuid not null references public.studio_webhook_endpoints(id) on delete restrict,
  attempt integer not null check (attempt between 1 and 4),
  status text not null default 'running' check (status in ('running', 'delivered', 'failed')),
  response_code integer check (response_code is null or response_code between 100 and 599),
  error text check (error is null
    or (char_length(btrim(error)) between 1 and 500 and btrim(error) !~ '[[:cntrl:]]')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (delivery_id, attempt)
);

create index studio_webhook_attempts_recent
  on public.studio_webhook_attempts (endpoint_id, started_at desc);

alter table public.studio_webhook_endpoints enable row level security;
alter table public.studio_webhook_deliveries enable row level security;
alter table public.studio_webhook_attempts enable row level security;

revoke all on public.studio_webhook_endpoints, public.studio_webhook_deliveries,
  public.studio_webhook_attempts from public, anon, authenticated;
grant all on public.studio_webhook_endpoints, public.studio_webhook_deliveries,
  public.studio_webhook_attempts to service_role;

alter table public.studio_runs drop constraint studio_runs_last_error_check;
alter table public.studio_runs add constraint studio_runs_last_error_check
  check (last_error <@ array['reviews', 'client_mail', 'owner_mail', 'timeout', 'storage', 'webhooks']::text[]);

create function studio_private.webhook_secret()
returns text language sql volatile set search_path = '' as $$
  select replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')
$$;

create function studio_private.webhook_events_valid(p_events text[])
returns boolean language sql immutable set search_path = '' as $$
  select p_events is not null
    and cardinality(p_events) between 1 and 5
    and cardinality(p_events) = (select count(distinct item) from unnest(p_events) item)
    and not exists (
      select 1 from unnest(p_events) item
      where item not in ('booking.confirmed', 'booking.cancelled', 'booking.rescheduled',
        'booking.reschedule_requested', 'booking.reschedule_declined')
    )
$$;

create function studio_private.webhook_url_valid(p_url text)
returns boolean language sql immutable set search_path = '' as $$
  select p_url is not null
    and char_length(btrim(p_url)) between 8 and 2048
    and btrim(p_url) !~ '[[:space:][:cntrl:]]'
    and btrim(p_url) ~* '^https?://[^/?#]+'
    and btrim(p_url) !~* '^https?://[^/?#]*@'
$$;

create function studio_private.webhook_body(
  p_event text,
  p_event_id uuid,
  p_booking public.studio_bookings,
  p_previous_starts_at timestamptz,
  p_requested_starts_at timestamptz,
  p_reschedule_status text,
  p_request_id uuid
) returns text language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'version', '2026-12-12',
    'id', p_event_id,
    'event', p_event,
    'occurred_at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'booking', jsonb_build_object(
      'id', p_booking.id,
      'status', p_booking.status,
      'service', case p_booking.kind
        when 'consultation' then 'Consultation'
        when 'site_visit' then 'Site visit'
        else 'Booking'
      end,
      'starts_at', to_char(p_booking.starts_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'ends_at', to_char((p_booking.starts_at + interval '1 hour') at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'timezone', 'Europe/London',
      'location', 'Own. Interior Design',
      'join_details', null,
      'staff_name', null,
      'calendar_event_id', p_booking.calendar_event_id,
      'cancelled_via', p_booking.cancelled_via,
      'updated_at', to_char(coalesce(p_booking.calendar_sync_at, p_booking.calendar_move_at, p_booking.created_at)
        at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    ),
    'reschedule', case when p_event in ('booking.reschedule_requested', 'booking.rescheduled',
      'booking.reschedule_declined') then jsonb_build_object(
        'status', p_reschedule_status,
        'requested_starts_at', to_char(p_requested_starts_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'previous_starts_at', to_char(p_previous_starts_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'request_id', p_request_id
      ) else null end
  )::text
$$;

create function studio_private.queue_webhook_event(
  p_event text,
  p_booking public.studio_bookings,
  p_previous_starts_at timestamptz,
  p_requested_starts_at timestamptz,
  p_reschedule_status text,
  p_request_id uuid
) returns void language plpgsql security definer set search_path = '' as $$
declare
  event_id uuid := gen_random_uuid();
  body text;
begin
  if p_event not in ('booking.confirmed', 'booking.cancelled', 'booking.rescheduled',
    'booking.reschedule_requested', 'booking.reschedule_declined') then return; end if;
  body := studio_private.webhook_body(p_event, event_id, p_booking, p_previous_starts_at,
    p_requested_starts_at, p_reschedule_status, p_request_id);
  insert into public.studio_webhook_deliveries
    (event_id, endpoint_id, event_name, request_body, status, attempts, next_attempt_at)
  select event_id, e.id, p_event, body, 'queued', 0, now()
  from public.studio_webhook_endpoints e
  where e.enabled
    and e.deleted_at is null
    and p_event = any(e.events);
end;
$$;

create function studio_private.booking_webhook_event()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.status = 'confirmed' then
      perform studio_private.queue_webhook_event('booking.confirmed', new, null, null, null, null);
    end if;
    return new;
  end if;

  if new.status is distinct from old.status then
    if new.status = 'confirmed' then
      perform studio_private.queue_webhook_event('booking.confirmed', new, old.starts_at, null, null, null);
    end if;
    if new.status = 'cancelled' then
      perform studio_private.queue_webhook_event('booking.cancelled', new, old.starts_at, null, null, null);
    end if;
  end if;

  if new.reschedule_status is distinct from old.reschedule_status then
    if new.reschedule_status = 'requested' then
      perform studio_private.queue_webhook_event('booking.reschedule_requested', new, old.starts_at,
        new.requested_starts_at, new.reschedule_status, new.reschedule_request_id);
    end if;
    if new.reschedule_status = 'accepted' and old.reschedule_status = 'requested' then
      perform studio_private.queue_webhook_event('booking.rescheduled', new, old.starts_at,
        old.requested_starts_at, new.reschedule_status, new.reschedule_request_id);
    end if;
    if new.reschedule_status = 'declined' and old.reschedule_status = 'requested' then
      perform studio_private.queue_webhook_event('booking.reschedule_declined', new, old.starts_at,
        old.requested_starts_at, new.reschedule_status, new.reschedule_request_id);
    end if;
  end if;

  return new;
end;
$$;

create trigger studio_bookings_webhook_event
  after insert or update of status, starts_at, reschedule_status, cancelled_via
  on public.studio_bookings
  for each row execute function studio_private.booking_webhook_event();

create function public.studio_webhook_endpoint_create(
  p_label text,
  p_url text,
  p_events text[]
) returns table (endpoint_id uuid, secret text)
language plpgsql security definer set search_path = '' as $$
declare
  new_id uuid;
  new_secret text;
  clean_events text[];
begin
  if not coalesce(studio_private.project_staff(true), false) then return; end if;
  if p_label is null or char_length(btrim(p_label)) not between 1 and 80
    or btrim(p_label) ~ '[[:cntrl:]]' then return; end if;
  if not studio_private.webhook_url_valid(p_url) then return; end if;
  if not studio_private.webhook_events_valid(p_events) then return; end if;

  select array_agg(distinct item order by item) into clean_events from unnest(p_events) item;
  new_secret := studio_private.webhook_secret();
  insert into public.studio_webhook_endpoints (label, url, events, secret, created_by)
  values (btrim(p_label), btrim(p_url), clean_events, new_secret, (select auth.uid()))
  returning id into new_id;
  return query select new_id, new_secret;
end;
$$;

create function public.studio_webhook_endpoint_update(
  p_endpoint uuid,
  p_label text,
  p_url text,
  p_events text[]
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  clean_events text[];
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  if p_endpoint is null or p_label is null or char_length(btrim(p_label)) not between 1 and 80
    or btrim(p_label) ~ '[[:cntrl:]]' then return false; end if;
  if not studio_private.webhook_url_valid(p_url) then return false; end if;
  if not studio_private.webhook_events_valid(p_events) then return false; end if;

  select array_agg(distinct item order by item) into clean_events from unnest(p_events) item;
  update public.studio_webhook_endpoints e
  set label = btrim(p_label), url = btrim(p_url), events = clean_events, updated_at = now()
  where e.id = p_endpoint and e.deleted_at is null;
  return found;
end;
$$;

create function public.studio_webhook_endpoint_set_enabled(p_endpoint uuid, p_enabled boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  if p_endpoint is null or p_enabled is null then return false; end if;
  update public.studio_webhook_endpoints e
  set enabled = p_enabled, updated_at = now()
  where e.id = p_endpoint and e.deleted_at is null;
  if not found then return false; end if;
  if not p_enabled then
    update public.studio_webhook_deliveries d
    set status = 'skipped', next_attempt_at = null, claim_token = null,
        last_error = 'The endpoint was paused before delivery.', updated_at = now()
    where d.endpoint_id = p_endpoint and d.status in ('queued', 'sending');
  end if;
  return true;
end;
$$;

create function public.studio_webhook_endpoint_rotate_secret(p_endpoint uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  new_secret text;
begin
  if not coalesce(studio_private.project_staff(true), false) then return null; end if;
  if p_endpoint is null then return null; end if;
  new_secret := studio_private.webhook_secret();
  update public.studio_webhook_endpoints e
  set secret = new_secret, secret_rotated_at = now(), updated_at = now()
  where e.id = p_endpoint and e.deleted_at is null;
  if not found then return null; end if;
  return new_secret;
end;
$$;

create function public.studio_webhook_endpoint_delete(p_endpoint uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  if p_endpoint is null then return false; end if;
  update public.studio_webhook_endpoints e
  set enabled = false, deleted_at = now(), updated_at = now()
  where e.id = p_endpoint and e.deleted_at is null;
  if not found then return false; end if;
  update public.studio_webhook_deliveries d
  set status = 'skipped', next_attempt_at = null, claim_token = null,
      last_error = 'The endpoint was deleted before delivery.', updated_at = now()
  where d.endpoint_id = p_endpoint and d.status in ('queued', 'sending');
  return true;
end;
$$;

create function public.studio_webhook_endpoint_list()
returns table (
  id uuid,
  label text,
  url text,
  events text[],
  enabled boolean,
  created_at timestamptz,
  updated_at timestamptz,
  secret_rotated_at timestamptz,
  last_status text,
  last_response_code integer,
  last_attempt_at timestamptz
) language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return; end if;
  return query
  select e.id, e.label, e.url, e.events, e.enabled, e.created_at, e.updated_at, e.secret_rotated_at,
    last_attempt.status, last_attempt.response_code, last_attempt.started_at
  from public.studio_webhook_endpoints e
  left join lateral (
    select a.status, a.response_code, a.started_at
    from public.studio_webhook_attempts a
    where a.endpoint_id = e.id
    order by a.started_at desc, a.id desc
    limit 1
  ) last_attempt on true
  where e.deleted_at is null
  order by e.created_at desc, e.id desc;
end;
$$;

create function public.studio_webhook_attempt_list(p_endpoint uuid default null, p_limit integer default 20)
returns table (
  attempt_id uuid,
  delivery_id uuid,
  endpoint_id uuid,
  endpoint_label text,
  event_name text,
  attempt integer,
  status text,
  response_code integer,
  error text,
  started_at timestamptz,
  finished_at timestamptz
) language plpgsql security definer set search_path = '' as $$
declare
  take integer := coalesce(p_limit, 20);
begin
  if not coalesce(studio_private.project_staff(true), false) then return; end if;
  if take < 1 or take > 50 then take := 20; end if;
  return query
  select a.id, a.delivery_id, a.endpoint_id, e.label, d.event_name, a.attempt,
    a.status, a.response_code, a.error, a.started_at, a.finished_at
  from public.studio_webhook_attempts a
  join public.studio_webhook_deliveries d on d.id = a.delivery_id
  join public.studio_webhook_endpoints e on e.id = a.endpoint_id
  where p_endpoint is null or a.endpoint_id = p_endpoint
  order by a.started_at desc, a.id desc
  limit take;
end;
$$;

create function public.studio_claim_webhook_delivery()
returns table (
  delivery_id uuid,
  endpoint_id uuid,
  endpoint_url text,
  secret text,
  event_name text,
  request_body text,
  attempt integer,
  attempt_id uuid,
  claim_token uuid
) language plpgsql security definer set search_path = '' as $$
declare
  target record;
  new_claim uuid;
  new_attempt uuid;
  next_attempt integer;
begin
  update public.studio_webhook_deliveries d
  set status = 'failed', last_error = 'The delivery lease expired after the final attempt.',
      next_attempt_at = null, claim_token = null, updated_at = now()
  where d.status = 'sending' and d.claimed_at < now() - interval '4 minutes' and d.attempts >= 4;

  update public.studio_webhook_deliveries d
  set status = 'queued', next_attempt_at = now(), claim_token = null, updated_at = now()
  where d.status = 'sending' and d.claimed_at < now() - interval '4 minutes' and d.attempts < 4;

  update public.studio_webhook_deliveries d
  set status = 'skipped', next_attempt_at = null, claim_token = null,
      last_error = 'The endpoint is paused or deleted.', updated_at = now()
  from public.studio_webhook_endpoints e
  where e.id = d.endpoint_id
    and (not e.enabled or e.deleted_at is not null)
    and d.status in ('queued', 'sending');

  select d.id, d.endpoint_id, e.url, e.secret, d.event_name, d.request_body, d.attempts
    into target
  from public.studio_webhook_deliveries d
  join public.studio_webhook_endpoints e on e.id = d.endpoint_id
  where d.status = 'queued'
    and d.attempts < 4
    and d.next_attempt_at <= now()
    and e.enabled
    and e.deleted_at is null
  order by d.next_attempt_at, d.created_at
  limit 1 for update of d skip locked;
  if not found then return; end if;

  new_claim := gen_random_uuid();
  next_attempt := target.attempts + 1;
  update public.studio_webhook_deliveries d
  set status = 'sending', attempts = next_attempt, claimed_at = now(), claim_token = new_claim,
      updated_at = now()
  where d.id = target.id;
  insert into public.studio_webhook_attempts (delivery_id, endpoint_id, attempt, status)
  values (target.id, target.endpoint_id, next_attempt, 'running')
  returning id into new_attempt;

  return query select target.id, target.endpoint_id, target.url, target.secret,
    target.event_name, target.request_body, next_attempt, new_attempt, new_claim;
end;
$$;

create function public.studio_webhook_record_attempt(
  p_delivery uuid,
  p_claim uuid,
  p_attempt_id uuid,
  p_success boolean,
  p_response_code integer,
  p_error text,
  p_retryable boolean
) returns text language plpgsql security definer set search_path = '' as $$
declare
  target public.studio_webhook_deliveries%rowtype;
  clean_error text;
  next_at timestamptz;
  endpoint_ok boolean;
begin
  if p_delivery is null or p_claim is null or p_attempt_id is null then return 'invalid'; end if;
  if p_response_code is not null and p_response_code not between 100 and 599 then return 'invalid'; end if;
  clean_error := nullif(btrim(coalesce(p_error, '')), '');
  if clean_error is not null and (char_length(clean_error) > 500 or clean_error ~ '[[:cntrl:]]') then
    return 'invalid';
  end if;

  select * into target from public.studio_webhook_deliveries d
  where d.id = p_delivery for update;
  if not found or target.claim_token is distinct from p_claim or target.status <> 'sending' then
    return 'stale';
  end if;

  if p_success then
    update public.studio_webhook_attempts a
    set status = 'delivered', response_code = p_response_code, error = null, finished_at = now()
    where a.id = p_attempt_id and a.delivery_id = p_delivery
      and a.attempt = target.attempts and a.status = 'running';
    if not found then return 'stale'; end if;
    update public.studio_webhook_deliveries d
    set status = 'delivered', delivered_at = now(), last_response_code = p_response_code,
        last_error = null, next_attempt_at = null, claim_token = null, updated_at = now()
    where d.id = p_delivery;
    return 'delivered';
  end if;

  update public.studio_webhook_attempts a
  set status = 'failed', response_code = p_response_code,
      error = coalesce(clean_error, 'The receiver refused the request.'), finished_at = now()
  where a.id = p_attempt_id and a.delivery_id = p_delivery
    and a.attempt = target.attempts and a.status = 'running';
  if not found then return 'stale'; end if;

  if coalesce(p_retryable, false) then
    select e.enabled and e.deleted_at is null into endpoint_ok
    from public.studio_webhook_endpoints e where e.id = target.endpoint_id;
    if coalesce(endpoint_ok, false) and target.attempts < 4 then
      next_at := now() + make_interval(secs => 10 * (3 ^ (target.attempts - 1)));
      update public.studio_webhook_deliveries d
      set status = 'queued', next_attempt_at = next_at, last_response_code = p_response_code,
          last_error = coalesce(clean_error, 'The receiver did not accept the request.'),
          claim_token = null, updated_at = now()
      where d.id = p_delivery;
      return 'retry';
    end if;
    if not coalesce(endpoint_ok, false) then
      update public.studio_webhook_deliveries d
      set status = 'skipped', next_attempt_at = null, last_response_code = p_response_code,
          last_error = 'The endpoint was paused or deleted.', claim_token = null, updated_at = now()
      where d.id = p_delivery;
      return 'skipped';
    end if;
  end if;

  update public.studio_webhook_deliveries d
  set status = 'failed', next_attempt_at = null, last_response_code = p_response_code,
      last_error = coalesce(clean_error, 'The receiver refused the request.'),
      claim_token = null, updated_at = now()
  where d.id = p_delivery;
  return 'failed';
end;
$$;

revoke all on function public.studio_webhook_endpoint_create(text, text, text[]),
  public.studio_webhook_endpoint_update(uuid, text, text, text[]),
  public.studio_webhook_endpoint_set_enabled(uuid, boolean),
  public.studio_webhook_endpoint_rotate_secret(uuid),
  public.studio_webhook_endpoint_delete(uuid),
  public.studio_webhook_endpoint_list(),
  public.studio_webhook_attempt_list(uuid, integer)
  from public, anon, authenticated;
grant execute on function public.studio_webhook_endpoint_create(text, text, text[]),
  public.studio_webhook_endpoint_update(uuid, text, text, text[]),
  public.studio_webhook_endpoint_set_enabled(uuid, boolean),
  public.studio_webhook_endpoint_rotate_secret(uuid),
  public.studio_webhook_endpoint_delete(uuid),
  public.studio_webhook_endpoint_list(),
  public.studio_webhook_attempt_list(uuid, integer)
  to authenticated;

revoke all on function public.studio_claim_webhook_delivery(),
  public.studio_webhook_record_attempt(uuid, uuid, uuid, boolean, integer, text, boolean)
  from public, anon, authenticated;
grant execute on function public.studio_claim_webhook_delivery(),
  public.studio_webhook_record_attempt(uuid, uuid, uuid, boolean, integer, text, boolean)
  to service_role;

revoke all on function studio_private.webhook_secret(),
  studio_private.webhook_events_valid(text[]),
  studio_private.webhook_url_valid(text),
  studio_private.webhook_body(text, uuid, public.studio_bookings, timestamptz, timestamptz, text, uuid),
  studio_private.queue_webhook_event(text, public.studio_bookings, timestamptz, timestamptz, text, uuid),
  studio_private.booking_webhook_event()
  from public, anon, authenticated;

comment on table public.studio_webhook_endpoints is
  'Owner-only outbound webhook endpoints. Secrets are readable only through create and rotate functions.';
comment on function public.studio_webhook_endpoint_list() is
  'MFA owner list of active webhook endpoints. Never returns the signing secret.';
comment on function public.studio_claim_webhook_delivery() is
  'Service-role claim of one due webhook delivery. Returns the endpoint secret only to the worker.';
