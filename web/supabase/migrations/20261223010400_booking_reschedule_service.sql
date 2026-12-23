-- SEC-04 follow-up: the versioned owner API reschedules a booking by its id.
-- It must not rotate the client's manage token. This service-role-only helper
-- applies the same offered-slot, closure and open-request rules as the
-- token-scoped client function.

create or replace function public.studio_booking_request_reschedule_by_id(
  p_booking uuid, p_starts_at timestamptz
) returns text language plpgsql security definer set search_path = '' as $$
declare
  target public.studio_bookings%rowtype;
  local_start timestamp;
begin
  if p_booking is null or p_starts_at is null then return 'invalid'; end if;

  select * into target from public.studio_bookings where id = p_booking for update;
  if not found then return 'invalid'; end if;
  if target.status = 'cancelled' then return 'cancelled'; end if;
  if target.status not in ('pending', 'confirmed') then return 'invalid'; end if;
  if p_starts_at = target.starts_at then return 'same_slot'; end if;
  if p_starts_at <= now() + interval '2 hours' or p_starts_at > now() + interval '30 days' then
    return 'invalid_slot';
  end if;

  local_start := p_starts_at at time zone 'Europe/London';
  if extract(isodow from local_start) not between 1 and 5
    or to_char(local_start, 'HH24:MI') not in ('10:00', '14:00') then
    return 'invalid_slot';
  end if;
  if studio_private.is_booking_closed_day(local_start::date)
    or exists (select 1 from public.studio_booking_closures c where c.closed_on = local_start::date) then
    return 'invalid_slot';
  end if;

  if target.reschedule_status = 'requested' and target.requested_starts_at is not null then
    if target.requested_starts_at = p_starts_at then return 'requested'; end if;
    return 'already_requested';
  end if;

  update public.studio_bookings
  set requested_starts_at = p_starts_at, reschedule_status = 'requested',
      reschedule_requested_at = now(), reschedule_request_id = gen_random_uuid(),
      reschedule_decided_at = null, reschedule_decided_by = null,
      calendar_move_status = null, calendar_move_at = null
  where id = target.id;

  insert into public.studio_tasks
    (title, detail, lane, agent, status, source_email, due_at, source_event)
  values (
    left('Reschedule request — ' || btrim(target.name), 160),
    left('The client asked to move this booking.' || E'\n'
      || 'Current time: ' || to_char(target.starts_at at time zone 'Europe/London', 'Dy, DD Mon YYYY HH24:MI') || ' (Europe/London)' || E'\n'
      || 'Requested time: ' || to_char(p_starts_at at time zone 'Europe/London', 'Dy, DD Mon YYYY HH24:MI') || ' (Europe/London)' || E'\n'
      || 'Client: ' || btrim(target.name) || E'\n'
      || 'Email: ' || lower(btrim(target.email)), 8000),
    'Studio', 'pam', 'review', lower(btrim(target.email)), p_starts_at,
    'booking-reschedule:' || target.id::text
  )
  on conflict (source_event) do update
    set title = excluded.title, detail = excluded.detail, status = 'review',
        due_at = excluded.due_at, result = null, closed_by = null, closed_at = null;

  return 'requested';
end;
$$;

revoke all on function public.studio_booking_request_reschedule_by_id(uuid, timestamptz)
  from public, anon, authenticated;
grant execute on function public.studio_booking_request_reschedule_by_id(uuid, timestamptz)
  to service_role;
