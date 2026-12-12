-- Read/reconciliation support for the versioned booking API. A tool that
-- receives a webhook can fetch the current booking truth with a stable cursor.
--
-- A booking now records its owner and a real updated_at. The owner is the
-- account that owns the booking row, not the staff member who edited it. Rows
-- created by the public page or by a service task fall back to the first
-- enabled studio owner. API-created bookings use the token owner.
--
-- Pagination is ascending by (updated_at, id). The first page fixes a database
-- timestamp as the snapshot; later pages never read a row changed after that
-- snapshot, so a full walk cannot repeat or skip a row when a booking changes
-- during the walk. New scopes stay in the existing owner-only token model.

alter table public.studio_bookings
  add column owner_id uuid references auth.users(id) on delete set null,
  add column updated_at timestamptz not null default now();

create index studio_bookings_owner_reconcile
  on public.studio_bookings (owner_id, updated_at, id);
create index studio_bookings_owner_window
  on public.studio_bookings (owner_id, starts_at);

-- An insert without an explicit owner belongs to the studio's first enabled
-- owner. API creates pass the token owner explicitly.
create function studio_private.booking_default_owner()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.owner_id is null then
    select m.user_id into new.owner_id
    from public.studio_members m
    where m.role = 'owner' and m.enabled
    order by m.user_id
    limit 1;
  end if;
  return new;
end;
$$;

create trigger studio_bookings_default_owner
  before insert on public.studio_bookings
  for each row execute function studio_private.booking_default_owner();

-- Every update is a real change for reconciliation, including a status change
-- that does not touch the calendar.
create function studio_private.booking_touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger studio_bookings_touch_updated_at
  before update on public.studio_bookings
  for each row execute function studio_private.booking_touch_updated_at();

update public.studio_bookings b
set owner_id = (
  select m.user_id from public.studio_members m
  where m.role = 'owner' and m.enabled
  order by m.user_id
  limit 1
)
where b.owner_id is null;

-- Add the reconciliation read scope to the owner-issued token model.
alter table public.studio_api_tokens
  drop constraint studio_api_tokens_scopes_check;

alter table public.studio_api_tokens
  add constraint studio_api_tokens_scopes_check check (
    cardinality(scopes) between 1 and 7
    and scopes <@ array[
      'bookings:read', 'bookings:create', 'bookings:cancel', 'bookings:reschedule',
      'bookings:reconcile', 'services:read', 'availability:read'
    ]::text[]
  );

create or replace function studio_private.api_scopes_valid(p_scopes text[])
returns boolean language sql immutable security invoker set search_path = '' as $$
  select p_scopes is not null
    and cardinality(p_scopes) between 1 and 7
    and cardinality(p_scopes) = (select count(distinct item) from unnest(p_scopes) item)
    and not exists (select 1 from unnest(p_scopes) item where item is null)
    and p_scopes <@ array[
      'bookings:read', 'bookings:create', 'bookings:cancel', 'bookings:reschedule',
      'bookings:reconcile', 'services:read', 'availability:read'
    ]::text[]
$$;

revoke all on function studio_private.api_scopes_valid(text[]) from public, anon, authenticated;

-- Resolve now returns the owner, and a token stops working when its owner is
-- disabled or is no longer an owner. The route wrapper uses the owner to scope
-- every read and mutation.
drop function public.studio_api_token_resolve(text);

create function public.studio_api_token_resolve(p_token text)
returns table (token_id uuid, token_name text, owner_id uuid, scopes text[])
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
    and exists (
      select 1 from public.studio_members m
      where m.user_id = t.created_by and m.enabled and m.role = 'owner'
    )
  returning t.id, t.name, t.created_by, t.scopes;
end;
$$;

revoke all on function public.studio_api_token_resolve(text) from public, anon, authenticated;
grant execute on function public.studio_api_token_resolve(text) to service_role;

-- One owner-scoped page. The caller asks for at most 50 rows; this function
-- reads one extra row so the route can report has_more without a count query.
-- A null snapshot fixes the current database time. Filters are inclusive.
create function public.studio_api_booking_page(
  p_owner uuid,
  p_limit integer,
  p_from timestamptz default null,
  p_to timestamptz default null,
  p_status text[] default null,
  p_updated_since timestamptz default null,
  p_snapshot timestamptz default null,
  p_cursor_updated timestamptz default null,
  p_cursor_id uuid default null
) returns table (
  id uuid, status text, kind text, starts_at timestamptz, created_at timestamptz,
  calendar_event_id text, cancelled_via text, calendar_sync_at timestamptz,
  calendar_move_at timestamptz, updated_at timestamptz, snapshot timestamptz
) language plpgsql stable security definer set search_path = '' as $$
declare
  take integer := coalesce(p_limit, 25);
  page_snapshot timestamptz := coalesce(p_snapshot, now());
begin
  if p_owner is null or take < 1 or take > 50 then return; end if;
  if p_from is not null and p_to is not null and p_to < p_from then return; end if;
  if p_status is not null and (
    cardinality(p_status) < 1
    or not (p_status <@ array['pending', 'confirmed', 'cancelled']::text[])
  ) then return; end if;
  if (p_cursor_updated is null) <> (p_cursor_id is null) then return; end if;
  if not exists (
    select 1 from public.studio_members m
    where m.user_id = p_owner and m.enabled and m.role = 'owner'
  ) then return; end if;

  return query
  select b.id, b.status, b.kind, b.starts_at, b.created_at, b.calendar_event_id,
    b.cancelled_via, b.calendar_sync_at, b.calendar_move_at, b.updated_at, page_snapshot
  from public.studio_bookings b
  where b.owner_id = p_owner
    and b.updated_at <= page_snapshot
    and (p_updated_since is null or b.updated_at >= p_updated_since)
    and (p_from is null or b.starts_at >= p_from)
    and (p_to is null or b.starts_at <= p_to)
    and (p_status is null or b.status = any(p_status))
    and (p_cursor_updated is null
      or (b.updated_at, b.id) > (p_cursor_updated, p_cursor_id))
  order by b.updated_at asc, b.id asc
  limit take + 1;
end;
$$;

-- One owner-scoped booking with the same safe columns as the page.
create function public.studio_api_booking_read(p_owner uuid, p_id uuid)
returns table (
  id uuid, status text, kind text, starts_at timestamptz, created_at timestamptz,
  calendar_event_id text, cancelled_via text, calendar_sync_at timestamptz,
  calendar_move_at timestamptz, updated_at timestamptz
) language plpgsql stable security definer set search_path = '' as $$
begin
  if p_owner is null or p_id is null then return; end if;
  if not exists (
    select 1 from public.studio_members m
    where m.user_id = p_owner and m.enabled and m.role = 'owner'
  ) then return; end if;

  return query
  select b.id, b.status, b.kind, b.starts_at, b.created_at, b.calendar_event_id,
    b.cancelled_via, b.calendar_sync_at, b.calendar_move_at, b.updated_at
  from public.studio_bookings b
  where b.id = p_id and b.owner_id = p_owner;
end;
$$;

revoke all on function public.studio_api_booking_page(uuid, integer, timestamptz, timestamptz, text[], timestamptz, timestamptz, timestamptz, uuid),
  public.studio_api_booking_read(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.studio_api_booking_page(uuid, integer, timestamptz, timestamptz, text[], timestamptz, timestamptz, timestamptz, uuid),
  public.studio_api_booking_read(uuid, uuid)
  to service_role;

-- The Integrations page can say plainly when this migration is missing.
create function public.studio_api_reconcile_available()
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  return coalesce(studio_private.project_staff(true), false);
end;
$$;

revoke all on function public.studio_api_reconcile_available() from public, anon, authenticated;
grant execute on function public.studio_api_reconcile_available() to authenticated;

-- Webhook bodies and API reads must report the same change timestamp.
create or replace function studio_private.webhook_body(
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
      'updated_at', to_char(p_booking.updated_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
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

revoke all on function studio_private.webhook_body(text, uuid, public.studio_bookings, timestamptz, timestamptz, text, uuid)
  from public, anon, authenticated;
revoke all on function studio_private.booking_default_owner(),
  studio_private.booking_touch_updated_at()
  from public, anon, authenticated;

comment on column public.studio_bookings.owner_id is
  'Owner whose API tokens may read this booking. Public and service inserts use the first enabled owner.';
comment on column public.studio_bookings.updated_at is
  'Last real booking change. Used by API reconciliation cursors and webhook payloads.';
comment on function public.studio_api_booking_page(uuid, integer, timestamptz, timestamptz, text[], timestamptz, timestamptz, timestamptz, uuid) is
  'Owner-scoped, snapshot-stable booking page ordered by updated_at and id. Service role only.';
comment on function public.studio_api_booking_read(uuid, uuid) is
  'Owner-scoped single booking with safe fields only. Service role only.';
comment on function public.studio_api_reconcile_available() is
  'MFA-owner readiness probe used by the Integrations page; true only when this migration is applied.';
comment on function public.studio_api_token_resolve(text) is
  'Service-role token resolve. Returns the owner, and refuses a revoked, expired, unknown or non-owner token.';
