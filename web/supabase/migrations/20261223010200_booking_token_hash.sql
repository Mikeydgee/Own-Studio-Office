-- SEC-04: store only a SHA-256 hash of each booking manage token. The raw
-- token stays in the client link and is never written to the database. The
-- token-scoped functions hash the supplied token before comparing it.
--
-- The client cancel function keeps its four arguments so existing grants and
-- callers stay valid, but it ignores the caller subject and body. The studio
-- now builds the cancellation email from the booking record, so an anonymous
-- caller cannot choose the wording sent as the studio.

alter table public.studio_bookings
  add column if not exists manage_token_hash text
    check (manage_token_hash is null or manage_token_hash ~ '^[a-f0-9]{64}$');

update public.studio_bookings
set manage_token_hash = encode(sha256(convert_to(manage_token, 'UTF8')), 'hex')
where manage_token is not null and manage_token_hash is null;

create unique index if not exists studio_bookings_manage_token_hash
  on public.studio_bookings (manage_token_hash)
  where manage_token_hash is not null;

-- Same England and Wales bank holidays as web/lib/uk-bank-holidays.ts. The
-- token-scoped RPCs can be called directly, so they must refuse bank holidays
-- as well as owner closure dates.
create or replace function studio_private.is_booking_closed_day(p_day date)
returns boolean language sql immutable security invoker set search_path = '' as $$
  select p_day is not null and p_day = any(array[
    date '2026-01-01', date '2026-04-03', date '2026-04-06', date '2026-05-04',
    date '2026-05-25', date '2026-08-31', date '2026-12-25', date '2026-12-28',
    date '2027-01-01', date '2027-03-26', date '2027-03-29', date '2027-05-03',
    date '2027-05-31', date '2027-08-30', date '2027-12-27', date '2027-12-28',
    date '2028-01-03', date '2028-04-14', date '2028-04-17', date '2028-05-01',
    date '2028-05-29', date '2028-08-28', date '2028-12-25', date '2028-12-26'
  ]::date[])
$$;

revoke all on function studio_private.is_booking_closed_day(date) from public, anon, authenticated;

create or replace function public.studio_booking_manage_view(p_token text)
returns table (
  name text, kind text, starts_at timestamptz, status text,
  requested_starts_at timestamptz, reschedule_status text
) language sql security definer set search_path = '' as $$
  select split_part(btrim(b.name), ' ', 1), b.kind, b.starts_at, b.status,
    b.requested_starts_at, b.reschedule_status
  from public.studio_bookings b
  where p_token is not null
    and char_length(btrim(p_token)) = 64
    and b.manage_token_hash = encode(sha256(convert_to(btrim(p_token), 'UTF8')), 'hex')
    and b.manage_token_expires_at > now()
  limit 1
$$;

revoke all on function public.studio_booking_manage_view(text) from public, anon, authenticated;
grant execute on function public.studio_booking_manage_view(text) to anon, authenticated, service_role;

create or replace function public.studio_booking_cancel_by_token(
  p_token text, p_subject text, p_body text, p_queue_mail boolean default true
) returns table (outcome text, calendar_event_id text, mail_queued boolean)
language plpgsql security definer set search_path = '' as $$
declare
  target public.studio_bookings%rowtype;
  approver uuid;
  created_task uuid;
  created_mail uuid;
  kind_label text;
  when_text text;
  fixed_subject text;
  fixed_body text;
begin
  -- p_subject and p_body are deliberately ignored. They stay in the signature
  -- so anon grants and older callers keep working.
  if p_token is null or char_length(btrim(p_token)) <> 64 then
    return query select 'invalid'::text, null::text, false;
    return;
  end if;

  select * into target from public.studio_bookings
  where manage_token_hash = encode(sha256(convert_to(btrim(p_token), 'UTF8')), 'hex')
    and manage_token_expires_at > now()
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
      kind_label := case target.kind when 'site_visit' then 'site visit' else 'consultation' end;
      when_text := to_char(target.starts_at at time zone 'Europe/London', 'Dy, DD Mon YYYY HH24:MI');
      fixed_subject := 'Booking update — Own. Interior Design';
      fixed_body := left(
        'Hello ' || coalesce(nullif(split_part(btrim(target.name), ' ', 1), ''), 'there') || ',' || E'\n\n'
        || 'Your ' || kind_label || ' on ' || when_text || ' (Europe/London) has been cancelled.' || E'\n\n'
        || 'Reply to this email if you would like to arrange another time.' || E'\n\n'
        || 'With best wishes,' || E'\n' || 'John' || E'\n' || 'Own. Interior Design', 8000);

      insert into public.studio_tasks
        (title, detail, lane, agent, status, source_email, source_event)
      values (
        left('Booking cancelled — ' || btrim(target.name), 160),
        fixed_body, 'Studio', 'pam', 'review', lower(btrim(target.email)),
        'booking-cancel-client:' || target.id::text
      ) returning id into created_task;

      insert into public.studio_outbox (task_id, recipient, subject, body, approved_by)
      values (created_task, lower(btrim(target.email)), fixed_subject, fixed_body, approver)
      returning id into created_mail;
    end if;
  end if;

  return query select 'cancelled'::text, target.calendar_event_id, (created_mail is not null);
end;
$$;

revoke all on function public.studio_booking_cancel_by_token(text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.studio_booking_cancel_by_token(text, text, text, boolean) to anon, authenticated, service_role;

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
  where manage_token_hash = encode(sha256(convert_to(btrim(p_token), 'UTF8')), 'hex')
    and manage_token_expires_at > now()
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

revoke all on function public.studio_booking_request_reschedule(text, timestamptz) from public, anon, authenticated;
grant execute on function public.studio_booking_request_reschedule(text, timestamptz) to anon, authenticated, service_role;

create or replace function public.studio_booking_record_calendar_cleanup(p_token text, p_outcome text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_outcome not in ('removed', 'failed', 'not_configured') then return false; end if;
  update public.studio_bookings
  set calendar_cleanup_status = p_outcome,
      calendar_event_id = case when p_outcome = 'removed' then null else calendar_event_id end
  where manage_token_hash = encode(sha256(convert_to(btrim(p_token), 'UTF8')), 'hex')
    and status = 'cancelled'
    and calendar_cleanup_status = 'pending';
  return found;
end;
$$;

revoke all on function public.studio_booking_record_calendar_cleanup(text, text) from public, anon, authenticated;
grant execute on function public.studio_booking_record_calendar_cleanup(text, text) to service_role;

-- Staff accept a requested time only when it is an offered open day.
create or replace function public.studio_booking_decide_reschedule(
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
    if studio_private.is_booking_closed_day(local_start::date)
    or exists (select 1 from public.studio_booking_closures c where c.closed_on = local_start::date) then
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

-- The raw token column is no longer needed. Drop its index and column after
-- the hash backfill so no raw manage token can stay in the database.
drop index if exists public.studio_bookings_manage_token;
alter table public.studio_bookings drop column if exists manage_token;
