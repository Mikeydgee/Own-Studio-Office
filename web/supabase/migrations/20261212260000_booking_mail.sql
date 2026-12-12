-- A confirmed or cancelled booking gets one approved client email. The
-- owner's confirm or cancel action is the approval. A unique source event
-- makes each status message one-shot, so a double click cannot send twice.
create function public.studio_queue_booking_email(
  booking uuid, email_kind text, q_subject text, q_body text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  target public.studio_bookings%rowtype;
  created_task uuid;
  created_mail uuid;
begin
  if not coalesce(studio_private.project_staff(true), false) then return null; end if;
  if booking is null or email_kind not in ('confirmed', 'cancelled') then return null; end if;
  if q_subject is null or char_length(btrim(q_subject)) not between 1 and 160
    or btrim(q_subject) ~ '[[:cntrl:]]' then return null; end if;
  if q_body is null or char_length(btrim(q_body)) not between 1 and 8000 then return null; end if;

  select * into target from public.studio_bookings where id = booking for update;
  if not found then return null; end if;
  if target.status <> email_kind then return null; end if;
  if target.email is null or char_length(btrim(target.email)) not between 3 and 254
    or btrim(target.email) !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$' then return null; end if;

  insert into public.studio_tasks
    (title, detail, lane, agent, status, source_email, source_event)
  values (
    left(case email_kind when 'confirmed' then 'Booking confirmed — ' else 'Booking cancelled — ' end
      || btrim(target.name), 160),
    btrim(q_body), 'Studio', 'pam', 'review', lower(btrim(target.email)),
    'booking-mail:' || booking::text || ':' || email_kind
  ) returning id into created_task;

  insert into public.studio_outbox (task_id, recipient, subject, body, approved_by)
  values (created_task, lower(btrim(target.email)), btrim(q_subject), btrim(q_body),
    (select auth.uid()))
  returning id into created_mail;

  return created_mail;
exception when unique_violation then
  return null;
end;
$$;

revoke all on function public.studio_queue_booking_email(uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.studio_queue_booking_email(uuid, text, text, text)
  to authenticated;
