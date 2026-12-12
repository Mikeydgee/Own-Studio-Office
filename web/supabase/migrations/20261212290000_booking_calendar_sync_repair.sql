-- Staff calendar sync repair. The owner claims one booking or every booking
-- that needs sync. The claim returns only the target action and a short-lived
-- attempt id. The server then uses the existing Google helper and the existing
-- calendar recorder. A repair never queues a client email, because the booking
-- time and status do not change.

alter table public.studio_bookings
  add column calendar_sync_attempt uuid,
  add column calendar_sync_attempt_at timestamptz,
  add column calendar_sync_at timestamptz,
  add column calendar_sync_reason text check (calendar_sync_reason is null
    or char_length(btrim(calendar_sync_reason)) between 1 and 500);

create index studio_bookings_calendar_sync_queue
  on public.studio_bookings (starts_at)
  where status in ('confirmed', 'cancelled');

-- Keep the reason and the last known attempt time for rows that already failed.
-- A cleanup failure has no separate timestamp, so it stays without an attempt
-- time until staff retry it.
update public.studio_bookings
set calendar_sync_at = calendar_move_at,
    calendar_sync_reason = case
      when calendar_move_status = 'failed' then 'The last calendar update failed.'
      when calendar_move_status = 'not_configured' then 'Google Calendar was not connected.'
      else calendar_sync_reason
    end
where calendar_move_status in ('failed', 'not_configured')
  and calendar_sync_at is null;

update public.studio_bookings
set calendar_sync_reason = case
      when calendar_cleanup_status = 'failed' then 'The last calendar removal failed.'
      when calendar_cleanup_status = 'not_configured' then 'Google Calendar was not connected.'
      else calendar_sync_reason
    end
where calendar_cleanup_status in ('failed', 'not_configured')
  and calendar_sync_reason is null;

-- Claim one repair. The owner role and MFA are checked in the database. The
-- action is recomputed from the row; an optional caller action must match the
-- current state. A fresh attempt returns busy, so a double click cannot launch
-- two repairs. A stale attempt can be reclaimed, because the Google event id is
-- stable and the helper updates or removes the same event.
create function public.studio_booking_calendar_sync_claim(
  p_booking uuid,
  p_action text default null
) returns table (
  outcome text,
  booking_id uuid,
  action text,
  starts_at timestamptz,
  booking_status text,
  attempt uuid
) language plpgsql security definer set search_path = '' as $$
declare
  target public.studio_bookings%rowtype;
  expected text;
  next_attempt uuid;
begin
  if not coalesce(studio_private.project_staff(true), false) then
    return query select 'denied'::text, null::uuid, null::text, null::timestamptz, null::text, null::uuid;
    return;
  end if;
  if p_booking is null or (p_action is not null and p_action not in ('create', 'update', 'remove')) then
    return query select 'invalid'::text, null::uuid, null::text, null::timestamptz, null::text, null::uuid;
    return;
  end if;

  select * into target from public.studio_bookings where id = p_booking for update;
  if not found then
    return query select 'missing'::text, null::uuid, null::text, null::timestamptz, null::text, null::uuid;
    return;
  end if;
  if target.status = 'pending' then
    return query select 'not_confirmed'::text, target.id, null::text, target.starts_at, target.status, null::uuid;
    return;
  end if;
  if target.status not in ('confirmed', 'cancelled') then
    return query select 'invalid'::text, target.id, null::text, target.starts_at, target.status, null::uuid;
    return;
  end if;

  if target.status = 'cancelled' then
    if p_action = 'create' then
      return query select 'cancelled'::text, target.id, 'create'::text, target.starts_at, target.status, null::uuid;
      return;
    end if;
    if target.calendar_event_id is null then
      return query select 'already_synced'::text, target.id, null::text, target.starts_at, target.status, null::uuid;
      return;
    end if;
    expected := 'remove';
  elsif target.calendar_event_id is null then
    expected := 'create';
  else
    expected := 'update';
  end if;

  if p_action is not null and p_action <> expected then
    return query select 'invalid_action'::text, target.id, expected, target.starts_at, target.status, null::uuid;
    return;
  end if;

  -- A confirmed booking with a saved event and no failed, unconnected or
  -- unfinished update is already in sync. A cancelled booking with an event
  -- always needs removal, even if an old cleanup status says removed.
  if target.status = 'confirmed' and target.calendar_event_id is not null
    and target.calendar_move_status is distinct from 'failed'
    and target.calendar_move_status is distinct from 'not_configured'
    and target.calendar_move_status is distinct from 'pending' then
    return query select 'already_synced'::text, target.id, null::text, target.starts_at, target.status, null::uuid;
    return;
  end if;

  if target.calendar_sync_attempt is not null and target.calendar_sync_attempt_at is not null
    and target.calendar_sync_attempt_at > now() - interval '2 minutes' then
    return query select 'busy'::text, target.id, expected, target.starts_at, target.status,
      target.calendar_sync_attempt;
    return;
  end if;

  update public.studio_bookings b
  set calendar_sync_attempt = gen_random_uuid(),
      calendar_sync_attempt_at = now()
  where b.id = target.id
  returning b.calendar_sync_attempt into next_attempt;

  return query select 'claimed'::text, target.id, expected, target.starts_at, target.status, next_attempt;
end;
$$;

revoke all on function public.studio_booking_calendar_sync_claim(uuid, text)
  from public, anon, authenticated;
grant execute on function public.studio_booking_calendar_sync_claim(uuid, text)
  to authenticated;

-- Claim every booking that needs calendar work, up to the page limit. The
-- predicate matches the per-booking state on /bookings. A fresh attempt is
-- skipped, so a double click does not run the same booking twice. Only safe
-- fields are returned; the server reads contact details after the claim.
create function public.studio_booking_calendar_sync_claim_all()
returns table (
  outcome text,
  booking_id uuid,
  action text,
  starts_at timestamptz,
  booking_status text,
  attempt uuid
) language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then
    return query select 'denied'::text, null::uuid, null::text, null::timestamptz, null::text, null::uuid;
    return;
  end if;

  return query
  with candidates as (
    select b.id, b.status, b.starts_at,
      case when b.status = 'cancelled' then 'remove'
           when b.calendar_event_id is null then 'create'
           else 'update' end as action
    from public.studio_bookings b
    where b.status in ('confirmed', 'cancelled')
      and (
        (b.status = 'confirmed' and (
          b.calendar_event_id is null
          or b.calendar_move_status in ('failed', 'not_configured', 'pending')
        ))
        or (b.status = 'cancelled' and b.calendar_event_id is not null)
      )
      and (b.calendar_sync_attempt is null
        or b.calendar_sync_attempt_at is null
        or b.calendar_sync_attempt_at <= now() - interval '2 minutes')
    order by b.starts_at
    limit 100
    for update skip locked
  ), claimed as (
    update public.studio_bookings b
    set calendar_sync_attempt = gen_random_uuid(),
        calendar_sync_attempt_at = now()
    from candidates c
    where b.id = c.id
    returning b.id as claimed_id, b.status as claimed_status, b.starts_at as claimed_starts,
      b.calendar_sync_attempt as claimed_attempt, c.action as claimed_action
  )
  select 'claimed'::text, claimed_id, claimed_action, claimed_starts, claimed_status, claimed_attempt
  from claimed;
  if not found then
    return query select 'none'::text, null::uuid, null::text, null::timestamptz, null::text, null::uuid;
  end if;
end;
$$;

revoke all on function public.studio_booking_calendar_sync_claim_all()
  from public, anon, authenticated;
grant execute on function public.studio_booking_calendar_sync_claim_all()
  to authenticated;

-- Extend the existing recorder instead of adding a second outcome path. The
-- optional attempt must match the claim. The old reschedule caller still works
-- with three arguments and keeps its accepted/pending guard.
drop function public.studio_booking_record_calendar_move(uuid, text, text);
create function public.studio_booking_record_calendar_move(
  p_booking uuid,
  p_outcome text,
  p_event_id text default null,
  p_attempt uuid default null,
  p_reason text default null
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  target public.studio_bookings%rowtype;
  clean_reason text;
begin
  if p_outcome not in ('created', 'updated', 'failed', 'not_configured', 'none') then return false; end if;
  if p_event_id is not null and (char_length(btrim(p_event_id)) not between 1 and 1024
    or btrim(p_event_id) ~ '[[:cntrl:]]') then return false; end if;
  if p_reason is not null and (char_length(btrim(p_reason)) not between 1 and 500
    or btrim(p_reason) ~ '[[:cntrl:]]') then return false; end if;
  if p_outcome in ('created', 'updated') and nullif(btrim(p_event_id), '') is null then return false; end if;

  select * into target from public.studio_bookings where id = p_booking for update;
  if not found then return false; end if;

  clean_reason := case
    when p_outcome = 'not_configured' then coalesce(nullif(btrim(p_reason), ''), 'Google Calendar is not connected.')
    when p_outcome = 'failed' then coalesce(nullif(btrim(p_reason), ''), 'The calendar sync failed.')
    else null
  end;

  if p_attempt is not null then
    if target.calendar_sync_attempt is distinct from p_attempt
      or target.calendar_sync_attempt_at is null
      or target.calendar_sync_attempt_at < now() - interval '15 minutes' then return false; end if;

    if target.status = 'cancelled' then
      if p_outcome not in ('none', 'failed', 'not_configured') then return false; end if;
      update public.studio_bookings b
      set calendar_cleanup_status = case
            when p_outcome = 'none' then case when b.calendar_event_id is null then 'none' else 'removed' end
            else p_outcome
          end,
          calendar_event_id = case when p_outcome = 'none' then null else b.calendar_event_id end,
          calendar_sync_at = now(),
          calendar_sync_reason = clean_reason,
          calendar_sync_attempt = null,
          calendar_sync_attempt_at = null
      where b.id = target.id;
      return true;
    end if;

    if target.status <> 'confirmed' or p_outcome = 'none' then return false; end if;
    update public.studio_bookings b
    set calendar_move_status = p_outcome,
        calendar_move_at = now(),
        calendar_event_id = case
          when p_outcome in ('created', 'updated') then btrim(p_event_id)
          else b.calendar_event_id
        end,
        calendar_sync_at = now(),
        calendar_sync_reason = clean_reason,
        calendar_sync_attempt = null,
        calendar_sync_attempt_at = null
    where b.id = target.id;
    return true;
  end if;

  -- Existing accepted-reschedule path. It records the move for a booking that
  -- the owner already moved.
  if target.reschedule_status = 'accepted' and target.calendar_move_status = 'pending' then
    update public.studio_bookings b
    set calendar_move_status = p_outcome,
        calendar_move_at = now(),
        calendar_event_id = case
          when p_outcome in ('updated', 'created') then btrim(p_event_id)
          else b.calendar_event_id
        end,
        calendar_sync_at = now(),
        calendar_sync_reason = clean_reason,
        calendar_sync_attempt = null,
        calendar_sync_attempt_at = null
    where b.id = target.id;
    return true;
  end if;

  return false;
end;
$$;

revoke all on function public.studio_booking_record_calendar_move(uuid, text, text, uuid, text)
  from public, anon, authenticated;
grant execute on function public.studio_booking_record_calendar_move(uuid, text, text, uuid, text)
  to service_role;

comment on function public.studio_booking_calendar_sync_claim(uuid, text) is
  'Owner-only claim for one booking calendar sync repair. Returns no booking contact details.';
comment on function public.studio_booking_calendar_sync_claim_all() is
  'Owner-only claim for all bookings that need calendar sync repair.';
