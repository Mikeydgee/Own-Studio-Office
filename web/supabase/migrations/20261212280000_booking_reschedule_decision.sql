-- Staff accept or decline a client reschedule request. The decision and its
-- approved client email happen in one transaction. The request id makes one
-- email per decision; the outbox row id remains the provider idempotency key.

alter table public.studio_bookings
  add column reschedule_request_id uuid,
  add column reschedule_decided_at timestamptz,
  add column reschedule_decided_by uuid references auth.users(id) on delete set null,
  add column calendar_move_status text check (calendar_move_status is null
    or calendar_move_status in ('pending', 'updated', 'created', 'failed', 'not_configured', 'none')),
  add column calendar_move_at timestamptz;

create index studio_bookings_reschedule_waiting
  on public.studio_bookings (reschedule_requested_at)
  where reschedule_status = 'requested';

-- Replace the request function so every fresh request gets a stable id. The
-- old function stays compatible for callers and tests, but a new request after
-- a decline can now queue a separate decision email.
create or replace function public.studio_booking_request_reschedule(p_token text, p_starts_at timestamptz)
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

revoke all on function public.studio_booking_request_reschedule(text, timestamptz) from public, anon, authenticated;
grant execute on function public.studio_booking_request_reschedule(text, timestamptz) to anon, authenticated, service_role;

-- One owner decision for one pending request. The expected requested time is
-- part of the guard, so an old staff page cannot accept a newer request. The
-- booking row is locked, so a double click sees an already-resolved request.
create function public.studio_booking_decide_reschedule(
  p_booking uuid,
  p_decision text,
  p_expected_requested_at timestamptz,
  p_subject text,
  p_body text,
  p_queue_mail boolean default true
) returns table (
  outcome text,
  starts_at timestamptz,
  calendar_event_id text,
  mail_queued boolean,
  request_id uuid
) language plpgsql security definer set search_path = '' as $$
declare
  target public.studio_bookings%rowtype;
  requested timestamptz;
  local_start timestamp;
  request_id uuid;
  created_task uuid;
  created_mail uuid;
  mail_key text;
begin
  if not coalesce(studio_private.project_staff(true), false) then
    return query select 'denied'::text, null::timestamptz, null::text, false, null::uuid;
    return;
  end if;
  if p_booking is null or p_decision not in ('accept', 'decline') or p_expected_requested_at is null then
    return query select 'invalid'::text, null::timestamptz, null::text, false, null::uuid;
    return;
  end if;

  select * into target from public.studio_bookings where id = p_booking for update;
  if not found then
    return query select 'missing'::text, null::timestamptz, null::text, false, null::uuid;
    return;
  end if;
  if target.status = 'cancelled' then
    return query select 'cancelled'::text, target.starts_at, target.calendar_event_id, false,
      target.reschedule_request_id;
    return;
  end if;
  if target.starts_at <= now() then
    return query select 'expired'::text, target.starts_at, target.calendar_event_id, false,
      target.reschedule_request_id;
    return;
  end if;
  if target.reschedule_status = 'accepted' then
    return query select 'already_accepted'::text, target.starts_at, target.calendar_event_id, false,
      target.reschedule_request_id;
    return;
  end if;
  if target.reschedule_status = 'declined' then
    return query select 'already_declined'::text, target.starts_at, target.calendar_event_id, false,
      target.reschedule_request_id;
    return;
  end if;
  if target.reschedule_status is distinct from 'requested' or target.requested_starts_at is null then
    return query select 'stale'::text, target.starts_at, target.calendar_event_id, false,
      target.reschedule_request_id;
    return;
  end if;
  if target.requested_starts_at is distinct from p_expected_requested_at then
    return query select 'stale'::text, target.starts_at, target.calendar_event_id, false,
      target.reschedule_request_id;
    return;
  end if;

  requested := target.requested_starts_at;
  request_id := coalesce(target.reschedule_request_id, gen_random_uuid());

  if p_queue_mail then
    if p_subject is null or char_length(btrim(p_subject)) not between 1 and 160
      or btrim(p_subject) ~ '[[:cntrl:]]' then
      return query select 'invalid'::text, target.starts_at, target.calendar_event_id, false, request_id;
      return;
    end if;
    if p_body is null or char_length(btrim(p_body)) not between 1 and 8000 then
      return query select 'invalid'::text, target.starts_at, target.calendar_event_id, false, request_id;
      return;
    end if;
  end if;

  if p_decision = 'accept' then
    if requested <= now() + interval '2 hours' or requested > now() + interval '30 days' then
      return query select 'invalid_slot'::text, target.starts_at, target.calendar_event_id, false, request_id;
      return;
    end if;
    local_start := requested at time zone 'Europe/London';
    if extract(isodow from local_start) not between 1 and 5
      or to_char(local_start, 'HH24:MI') not in ('10:00', '14:00') then
      return query select 'invalid_slot'::text, target.starts_at, target.calendar_event_id, false, request_id;
      return;
    end if;
    if exists (
      select 1 from public.studio_bookings b
      where b.starts_at = requested and b.id <> target.id and b.status <> 'cancelled'
    ) then
      return query select 'conflict'::text, target.starts_at, target.calendar_event_id, false, request_id;
      return;
    end if;

    begin
      update public.studio_bookings b
      set starts_at = requested,
          status = 'confirmed',
          requested_starts_at = null,
          reschedule_status = 'accepted',
          reschedule_request_id = request_id,
          reschedule_decided_at = now(),
          reschedule_decided_by = (select auth.uid()),
          calendar_move_status = 'pending',
          calendar_move_at = null
      where b.id = target.id;
    exception when unique_violation then
      return query select 'conflict'::text, target.starts_at, target.calendar_event_id, false, request_id;
      return;
    end;

    update public.studio_tasks
    set status = 'done', closed_at = now(), result = 'The studio accepted the client reschedule request.'
    where source_event = 'booking-reschedule:' || target.id::text and status = 'review';

    if p_queue_mail then
      mail_key := 'booking-reschedule-accepted:' || target.id::text || ':' || request_id::text;
      insert into public.studio_tasks
        (title, detail, lane, agent, status, source_email, source_event)
      values (
        left('Reschedule accepted — ' || btrim(target.name), 160),
        btrim(p_body), 'Studio', 'pam', 'review', lower(btrim(target.email)), mail_key
      )
      on conflict (source_event) do nothing
      returning id into created_task;
      if created_task is null then
        select t.id into created_task from public.studio_tasks t where t.source_event = mail_key;
      end if;
      if created_task is not null then
        insert into public.studio_outbox (task_id, recipient, subject, body, approved_by)
        values (created_task, lower(btrim(target.email)), btrim(p_subject), btrim(p_body), (select auth.uid()))
        on conflict (task_id) do nothing
        returning id into created_mail;
        if created_mail is null then
          select o.id into created_mail from public.studio_outbox o where o.task_id = created_task;
        end if;
      end if;
    end if;

    return query select 'accepted'::text, requested, target.calendar_event_id,
      (created_mail is not null), request_id;
    return;
  end if;

  update public.studio_bookings b
  set requested_starts_at = null,
      reschedule_status = 'declined',
      reschedule_request_id = request_id,
      reschedule_decided_at = now(),
      reschedule_decided_by = (select auth.uid()),
      calendar_move_status = 'none',
      calendar_move_at = now()
  where b.id = target.id;

  update public.studio_tasks
  set status = 'done', closed_at = now(), result = 'The studio declined the client reschedule request.'
  where source_event = 'booking-reschedule:' || target.id::text and status = 'review';

  if p_queue_mail then
    mail_key := 'booking-reschedule-declined:' || target.id::text || ':' || request_id::text;
    insert into public.studio_tasks
      (title, detail, lane, agent, status, source_email, source_event)
    values (
      left('Reschedule declined — ' || btrim(target.name), 160),
      btrim(p_body), 'Studio', 'pam', 'review', lower(btrim(target.email)), mail_key
    )
    on conflict (source_event) do nothing
    returning id into created_task;
    if created_task is null then
      select t.id into created_task from public.studio_tasks t where t.source_event = mail_key;
    end if;
    if created_task is not null then
      insert into public.studio_outbox (task_id, recipient, subject, body, approved_by)
      values (created_task, lower(btrim(target.email)), btrim(p_subject), btrim(p_body), (select auth.uid()))
      on conflict (task_id) do nothing
      returning id into created_mail;
      if created_mail is null then
        select o.id into created_mail from public.studio_outbox o where o.task_id = created_task;
      end if;
    end if;
  end if;

  return query select 'declined'::text, target.starts_at, target.calendar_event_id,
    (created_mail is not null), request_id;
end;
$$;

revoke all on function public.studio_booking_decide_reschedule(uuid, text, timestamptz, text, text, boolean)
  from public, anon, authenticated;
grant execute on function public.studio_booking_decide_reschedule(uuid, text, timestamptz, text, text, boolean)
  to authenticated;

-- The server records the real Google Calendar outcome after it moves or
-- creates the event. A client or a non-owner cannot claim a calendar result.
create function public.studio_booking_record_calendar_move(
  p_booking uuid, p_outcome text, p_event_id text default null
) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_outcome not in ('updated', 'created', 'failed', 'not_configured', 'none') then return false; end if;
  if p_event_id is not null and (char_length(btrim(p_event_id)) not between 1 and 1024
    or btrim(p_event_id) ~ '[[:cntrl:]]') then return false; end if;

  update public.studio_bookings
  set calendar_move_status = p_outcome,
      calendar_move_at = now(),
      calendar_event_id = case
        when p_outcome in ('updated', 'created') and nullif(btrim(p_event_id), '') is not null
          then btrim(p_event_id)
        else calendar_event_id
      end
  where id = p_booking
    and reschedule_status = 'accepted'
    and calendar_move_status = 'pending';
  return found;
end;
$$;

revoke all on function public.studio_booking_record_calendar_move(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.studio_booking_record_calendar_move(uuid, text, text)
  to service_role;
