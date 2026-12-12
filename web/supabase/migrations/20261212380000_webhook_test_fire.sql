-- Owner-started test delivery. The owner proves the wiring now instead of
-- waiting for a booking event. The delivery and its single attempt are stored
-- before the request leaves the server, so the log always shows the attempt.
-- The outcome is recorded through the same function the worker uses, and a
-- test is never retried: one request, one result.
--
-- The test event is `webhook.test`. It uses the documented signature over
-- `<timestamp>.<raw body>` with the endpoint secret and the same headers as a
-- booking delivery. The payload carries no client data.

alter table public.studio_webhook_deliveries
  drop constraint if exists studio_webhook_deliveries_event_name_check;

alter table public.studio_webhook_deliveries
  add constraint studio_webhook_deliveries_event_name_check
  check (event_name in ('booking.confirmed', 'booking.cancelled', 'booking.rescheduled',
    'booking.reschedule_requested', 'booking.reschedule_declined', 'webhook.test'));

create function public.studio_webhook_test_create(p_endpoint uuid)
returns table (
  delivery_id uuid,
  attempt_id uuid,
  claim_token uuid,
  endpoint_url text,
  secret text,
  request_body text
) language plpgsql security definer set search_path = '' as $$
declare
  target public.studio_webhook_endpoints%rowtype;
  new_delivery uuid;
  new_attempt uuid;
  new_claim uuid := gen_random_uuid();
  new_event uuid := gen_random_uuid();
  body text;
begin
  if not coalesce(studio_private.project_staff(true), false) then return; end if;
  if p_endpoint is null then return; end if;

  select * into target from public.studio_webhook_endpoints e
  where e.id = p_endpoint
    and e.enabled
    and e.deleted_at is null
    and e.created_by = (select auth.uid());
  if not found then return; end if;

  body := jsonb_build_object(
    'version', '2026-12-12',
    'id', new_event,
    'event', 'webhook.test',
    'occurred_at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'test', true
  )::text;

  insert into public.studio_webhook_deliveries
    (event_id, endpoint_id, event_name, request_body, status, attempts, claim_token, claimed_at)
  values
    (new_event, p_endpoint, 'webhook.test', body, 'sending', 1, new_claim, now())
  returning id into new_delivery;

  insert into public.studio_webhook_attempts (delivery_id, endpoint_id, attempt, status)
  values (new_delivery, p_endpoint, 1, 'running')
  returning id into new_attempt;

  return query select new_delivery, new_attempt, new_claim, target.url, target.secret, body;
end;
$$;

create function public.studio_webhook_test_record(
  p_delivery uuid,
  p_claim uuid,
  p_attempt_id uuid,
  p_success boolean,
  p_response_code integer,
  p_error text
) returns text language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return 'denied'; end if;
  return public.studio_webhook_record_attempt(
    p_delivery, p_claim, p_attempt_id, p_success, p_response_code, p_error, false
  );
end;
$$;

revoke all on function public.studio_webhook_test_create(uuid),
  public.studio_webhook_test_record(uuid, uuid, uuid, boolean, integer, text)
  from public, anon, authenticated;
grant execute on function public.studio_webhook_test_create(uuid),
  public.studio_webhook_test_record(uuid, uuid, uuid, boolean, integer, text)
  to authenticated;

comment on function public.studio_webhook_test_create(uuid) is
  'MFA-owner start of one test delivery for their own active endpoint. Returns the endpoint secret only to the server that sends the request.';
comment on function public.studio_webhook_test_record(uuid, uuid, uuid, boolean, integer, text) is
  'MFA-owner recording of one test outcome. Never retries a test delivery.';
