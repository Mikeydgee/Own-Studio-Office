-- A confirmed booking can be exported as a calendar file even when Google
-- Calendar is not connected. This is a read-only path: it never writes to
-- Google, never queues mail and never returns client contact details or notes.
--
-- The booking page is available to MFA-verified owners and staff, and the
-- export is read-only with a small set of safe fields, so this read
-- intentionally uses the membership check rather than the owner-only write
-- check used by confirm, cancel and repair. A non-member is still refused by
-- the function itself.

create function public.studio_booking_calendar_export(p_booking uuid)
returns table (
  booking_id uuid,
  status text,
  service_name text,
  starts_at timestamptz,
  ends_at timestamptz,
  timezone text,
  location text,
  join_details text,
  staff_name text,
  calendar_event_id text,
  updated_at timestamptz
) language plpgsql security definer set search_path = '' as $$
declare
  target public.studio_bookings%rowtype;
begin
  if p_booking is null then return; end if;
  if not coalesce(studio_private.project_staff(false), false) then return; end if;

  select * into target from public.studio_bookings where id = p_booking;
  if not found then return; end if;
  if target.status <> 'confirmed' then return; end if;
  if target.starts_at is null then return; end if;

  return query select
    target.id,
    target.status,
    case target.kind
      when 'consultation' then 'Consultation'
      when 'site_visit' then 'Site visit'
      else 'Booking'
    end,
    target.starts_at,
    target.starts_at + interval '1 hour',
    'Europe/London'::text,
    'Own. Interior Design'::text,
    null::text,
    null::text,
    target.calendar_event_id,
    coalesce(target.calendar_sync_at, target.calendar_move_at, target.created_at);
end;
$$;

revoke all on function public.studio_booking_calendar_export(uuid)
  from public, anon, authenticated;
grant execute on function public.studio_booking_calendar_export(uuid)
  to authenticated;

comment on function public.studio_booking_calendar_export(uuid) is
  'MFA-verified studio member read for a confirmed booking calendar export. Returns safe fields only.';
