-- A confirmed booking gets a signed client link. The token is a 256-bit
-- random capability stored on the booking; the link adds an HMAC signature.
-- Every public read and write goes through a token-scoped security-definer
-- function. No browser can ask for another booking by id.

alter table public.studio_bookings
  add column manage_token text check (manage_token is null or manage_token ~ '^[a-f0-9]{64}$'),
  add column manage_token_expires_at timestamptz,
  add column requested_starts_at timestamptz,
  add column reschedule_status text check (reschedule_status is null or reschedule_status in ('requested', 'accepted', 'declined')),
  add column reschedule_requested_at timestamptz,
  add column cancelled_via text check (cancelled_via is null or cancelled_via in ('client', 'studio')),
  add column calendar_cleanup_status text check (calendar_cleanup_status is null or calendar_cleanup_status in ('pending', 'removed', 'failed', 'not_configured', 'none'));

create unique index studio_bookings_manage_token on public.studio_bookings (manage_token)
  where manage_token is not null;

-- Client-safe view. It returns no email, phone, notes, task id, calendar event
-- id or booking id. A cancelled booking can still be read so the client sees a
-- clear final state, but every mutation refuses it.
create function public.studio_booking_manage_view(p_token text)
returns table (
  name text, kind text, starts_at timestamptz, status text,
  requested_starts_at timestamptz, reschedule_status text
) language sql security definer set search_path = '' as $$
  select split_part(btrim(b.name), ' ', 1), b.kind, b.starts_at, b.status,
    b.requested_starts_at, b.reschedule_status
  from public.studio_bookings b
  where p_token is not null
    and char_length(btrim(p_token)) = 64
    and b.manage_token = btrim(p_token)
    and b.manage_token_expires_at > now()
  limit 1
$$;

revoke all on function public.studio_booking_manage_view(text) from public, anon, authenticated;
grant execute on function public.studio_booking_manage_view(text) to anon, authenticated, service_role;

-- Cancel one booking by its token. The status change, task close, review task
-- and approved queue row happen in one transaction. A second click returns
-- already_cancelled and cannot add a second email.
create function public.studio_booking_cancel_by_token(
  p_token text, p_subject text, p_body text, p_queue_mail boolean default true
) returns table (outcome text, calendar_event_id text, mail_queued boolean)
language plpgsql security definer set search_path = '' as $$
declare
  target public.studio_bookings%rowtype;
  approver uuid;
  created_task uuid;
  created_mail uuid;
begin
  if p_token is null or char_length(btrim(p_token)) <> 64 then
    return query select 'invalid'::text, null::text, false;
    return;
  end if;

  select * into target from public.studio_bookings
  where manage_token = btrim(p_token) and manage_token_expires_at > now()
  for update;
  if not found then
    return query select 'invalid'::text, null::text, false;
    return;
  end if;
  if target.status = 'cancelled' then
    return query select 'already_cancelled'::text, null::text, false;
    return;
  end if;
  if target.status not in ('pending', 'confirmed') then
    return query select 'invalid'::text, null::text, false;
    return;
  end if;

  if p_queue_mail then
    if p_subject is null or char_length(btrim(p_subject)) not between 1 and 160
      or btrim(p_subject) ~ '[[:cntrl:]]' then
      return query select 'invalid'::text, null::text, false;
      return;
    end if;
    if p_body is null or char_length(btrim(p_body)) not between 1 and 8000 then
      return query select 'invalid'::text, null::text, false;
      return;
    end if;
  end if;

  update public.studio_bookings b
  set status = 'cancelled', cancelled_via = 'client',
      requested_starts_at = null, reschedule_status = null,
      calendar_cleanup_status = case when b.calendar_event_id is null then 'none' else 'pending' end
  where b.id = target.id;

  update public.studio_tasks
  set status = 'done', closed_at = now(), result = 'The client cancelled the booking.'
  where source_event = 'booking-reschedule:' || target.id::text and status = 'review';

  if p_queue_mail then
    select m.user_id into approver from public.studio_members m
    where m.role = 'owner' and m.enabled
    order by m.user_id limit 1;
    if approver is not null then
      insert into public.studio_tasks
        (title, detail, lane, agent, status, source_email, source_event)
      values (
        left('Booking cancelled — ' || btrim(target.name), 160),
        btrim(p_body), 'Studio', 'pam', 'review', lower(btrim(target.email)),
        'booking-cancel-client:' || target.id::text
      ) returning id into created_task;

      insert into public.studio_outbox (task_id, recipient, subject, body, approved_by)
      values (created_task, lower(btrim(target.email)), btrim(p_subject), btrim(p_body), approver)
      returning id into created_mail;
    end if;
  end if;

  return query select 'cancelled'::text, target.calendar_event_id, (created_mail is not null);
end;
$$;

revoke all on function public.studio_booking_cancel_by_token(text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.studio_booking_cancel_by_token(text, text, text, boolean) to anon, authenticated, service_role;

-- Record one reschedule request. The same slot is idempotent; a different slot
-- is refused while a request is open. The requested time is what the staff page
-- shows, and a review task is created or reopened for the studio.
create function public.studio_booking_request_reschedule(p_token text, p_starts_at timestamptz)
returns text language plpgsql security definer set search_path = '' as $$
declare
  target public.studio_bookings%rowtype;
  local_start timestamp;
begin
  if p_token is null or char_length(btrim(p_token)) <> 64 or p_starts_at is null then
    return 'invalid';
  end if;

  select * into target from public.studio_bookings
  where manage_token = btrim(p_token) and manage_token_expires_at > now()
  for update;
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

  if target.reschedule_status = 'requested' and target.requested_starts_at is not null then
    if target.requested_starts_at = p_starts_at then return 'requested'; end if;
    return 'already_requested';
  end if;

  update public.studio_bookings
  set requested_starts_at = p_starts_at, reschedule_status = 'requested', reschedule_requested_at = now()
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

revoke all on function public.studio_booking_request_reschedule(text, timestamptz) from public, anon, authenticated;
grant execute on function public.studio_booking_request_reschedule(text, timestamptz) to anon, authenticated, service_role;

-- The server records the real Google Calendar outcome after it tries the
-- removal. This is service-role only, so a client cannot claim success.
create function public.studio_booking_record_calendar_cleanup(p_token text, p_outcome text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_outcome not in ('removed', 'failed', 'not_configured') then return false; end if;
  update public.studio_bookings
  set calendar_cleanup_status = p_outcome,
      calendar_event_id = case when p_outcome = 'removed' then null else calendar_event_id end
  where manage_token = btrim(p_token)
    and status = 'cancelled'
    and calendar_cleanup_status = 'pending';
  return found;
end;
$$;

revoke all on function public.studio_booking_record_calendar_cleanup(text, text) from public, anon, authenticated;
grant execute on function public.studio_booking_record_calendar_cleanup(text, text) to service_role;
