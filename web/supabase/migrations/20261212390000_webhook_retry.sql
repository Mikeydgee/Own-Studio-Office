-- Reliable webhook retries for an external tool.
--
-- Every delivery now records the moment it was signed. A retry reuses that
-- exact signed timestamp, the same raw body and therefore the same HMAC
-- signature, so a receiver can de-duplicate on the event id in the payload or
-- on the stable delivery id header. The signing scheme is unchanged:
-- sha256(HMAC(secret, "<timestamp>.<raw body>")).
--
-- Automatic retries stay bounded at four attempts with waits of 10, 30 and 90
-- seconds (10 * 3^(n-1)). A failed delivery can gain one more attempt from the
-- owner through studio_webhook_delivery_retry. Manual attempts stop at a hard
-- ceiling of eight so a broken receiver cannot be retried forever.
--
-- The attempt count, HTTP status, outcome and timestamp of every attempt stay
-- in studio_webhook_attempts. The original delivery row keeps its event id,
-- body and signed timestamp unchanged.

alter table public.studio_webhook_deliveries
  add column attempt_limit integer not null default 4,
  add column signed_at timestamptz not null default now();

alter table public.studio_webhook_deliveries
  add constraint studio_webhook_deliveries_attempt_limit_check
  check (attempt_limit between 4 and 8);

alter table public.studio_webhook_deliveries
  drop constraint studio_webhook_deliveries_attempts_check;
alter table public.studio_webhook_deliveries
  add constraint studio_webhook_deliveries_attempts_check
  check (attempts between 0 and 8);

alter table public.studio_webhook_attempts
  drop constraint studio_webhook_attempts_attempt_check;
alter table public.studio_webhook_attempts
  add constraint studio_webhook_attempts_attempt_check
  check (attempt between 1 and 8);

-- The worker receives the fixed signed timestamp and the current attempt
-- budget. The return type changes, so the function is replaced, not modified.
drop function public.studio_claim_webhook_delivery();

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
  claim_token uuid,
  signed_at timestamptz,
  attempt_limit integer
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
  where d.status = 'sending' and d.claimed_at < now() - interval '4 minutes'
    and d.attempts >= d.attempt_limit;

  update public.studio_webhook_deliveries d
  set status = 'queued', next_attempt_at = now(), claim_token = null, updated_at = now()
  where d.status = 'sending' and d.claimed_at < now() - interval '4 minutes'
    and d.attempts < d.attempt_limit;

  update public.studio_webhook_deliveries d
  set status = 'skipped', next_attempt_at = null, claim_token = null,
      last_error = 'The endpoint is paused or deleted.', updated_at = now()
  from public.studio_webhook_endpoints e
  where e.id = d.endpoint_id
    and (not e.enabled or e.deleted_at is not null)
    and d.status in ('queued', 'sending');

  select d.id, d.endpoint_id, e.url, e.secret, d.event_name, d.request_body, d.attempts,
    d.signed_at, d.attempt_limit
    into target
  from public.studio_webhook_deliveries d
  join public.studio_webhook_endpoints e on e.id = d.endpoint_id
  where d.status = 'queued'
    and d.attempts < d.attempt_limit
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
    target.event_name, target.request_body, next_attempt, new_attempt, new_claim,
    target.signed_at, target.attempt_limit;
end;
$$;

-- A retry uses the delivery's own attempt_limit, which the owner can extend
-- one attempt at a time up to the ceiling.
create or replace function public.studio_webhook_record_attempt(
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
    if coalesce(endpoint_ok, false) and target.attempts < target.attempt_limit then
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

-- The delivery list shows the current budget, so the page can say
-- "attempt 2 of 5" after a manual retry.
drop function public.studio_webhook_delivery_list(uuid, integer);

create function public.studio_webhook_delivery_list(
  p_endpoint uuid default null,
  p_limit integer default 20
) returns table (
  delivery_id uuid,
  endpoint_id uuid,
  endpoint_label text,
  event_id uuid,
  event_name text,
  status text,
  attempts integer,
  attempt_limit integer,
  last_response_code integer,
  last_error text,
  created_at timestamptz,
  updated_at timestamptz,
  delivered_at timestamptz,
  replay_of uuid,
  replayed_at timestamptz,
  replay_id uuid
) language plpgsql security definer set search_path = '' as $$
declare
  take integer := coalesce(p_limit, 20);
begin
  if not coalesce(studio_private.project_staff(true), false) then return; end if;
  if take < 1 or take > 50 then take := 20; end if;
  if p_endpoint is not null and not exists (
    select 1 from public.studio_webhook_endpoints e
    where e.id = p_endpoint and e.created_by = (select auth.uid())
  ) then return; end if;

  return query
  select d.id, e.id, e.label, d.event_id, d.event_name, d.status, d.attempts,
    d.attempt_limit, d.last_response_code, d.last_error, d.created_at, d.updated_at,
    d.delivered_at, d.replay_of, d.replayed_at,
    (
      select r.id from public.studio_webhook_deliveries r
      where r.replay_of = d.id
      order by r.created_at desc, r.id desc
      limit 1
    )
  from public.studio_webhook_deliveries d
  join public.studio_webhook_endpoints e on e.id = d.endpoint_id
  where e.created_by = (select auth.uid())
    and (p_endpoint is null or d.endpoint_id = p_endpoint)
  order by d.created_at desc, d.id desc
  limit take;
end;
$$;

-- Queue one more attempt on the same delivery. The attempt number continues,
-- the body and signature stay the same, and the budget grows by one. The
-- owner is verified here as well as by the caller, so a staff session cannot
-- extend a delivery.
create function public.studio_webhook_delivery_retry(p_delivery uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  target record;
begin
  if not coalesce(studio_private.project_staff(true), false) then return 'denied'; end if;
  if p_delivery is null then return 'invalid'; end if;

  select d.id, d.status, d.attempts, d.attempt_limit, e.created_by,
    e.enabled, e.deleted_at
    into target
  from public.studio_webhook_deliveries d
  join public.studio_webhook_endpoints e on e.id = d.endpoint_id
  where d.id = p_delivery
  for update of d;
  if not found then return 'missing'; end if;
  if target.created_by is distinct from (select auth.uid()) then return 'missing'; end if;
  if target.status <> 'failed' then return 'not_failed'; end if;
  if not target.enabled or target.deleted_at is not null then return 'inactive'; end if;
  if target.attempts >= 8 then return 'limit'; end if;

  update public.studio_webhook_deliveries d
  set status = 'queued', attempt_limit = least(target.attempts + 1, 8),
      next_attempt_at = now(), claim_token = null, claimed_at = null, updated_at = now()
  where d.id = p_delivery;
  return 'queued';
end;
$$;

-- A replay is a new delivery row for the same event. It copies the original
-- signed timestamp as well as the body, so its signature is the same.
create or replace function public.studio_webhook_delivery_replay(p_delivery uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  original record;
  new_id uuid;
begin
  if not coalesce(studio_private.project_staff(true), false) then return null; end if;
  if p_delivery is null then return null; end if;

  select d.id, d.event_id, d.endpoint_id, d.event_name, d.request_body, d.signed_at,
    d.status as delivery_status, e.enabled as endpoint_enabled,
    e.deleted_at as endpoint_deleted_at
    into original
  from public.studio_webhook_deliveries d
  join public.studio_webhook_endpoints e on e.id = d.endpoint_id
  where d.id = p_delivery
    and e.created_by = (select auth.uid())
  for update of d;
  if not found then return null; end if;
  if original.delivery_status <> 'failed' then return null; end if;
  if not original.endpoint_enabled or original.endpoint_deleted_at is not null then return null; end if;
  if exists (
    select 1 from public.studio_webhook_deliveries r where r.replay_of = p_delivery
  ) then return null; end if;

  insert into public.studio_webhook_deliveries
    (event_id, endpoint_id, event_name, request_body, status, attempts,
     next_attempt_at, signed_at, replay_of, replayed_by, replayed_at)
  values
    (original.event_id, original.endpoint_id, original.event_name, original.request_body,
     'queued', 0, now(), original.signed_at, p_delivery, (select auth.uid()), now())
  returning id into new_id;
  return new_id;
exception when unique_violation then
  return null;
end;
$$;

-- The test fire returns the fixed signed timestamp too, so a failed test that
-- the owner retries keeps its original signature.
drop function public.studio_webhook_test_create(uuid);

create function public.studio_webhook_test_create(p_endpoint uuid)
returns table (
  delivery_id uuid,
  attempt_id uuid,
  claim_token uuid,
  endpoint_url text,
  secret text,
  request_body text,
  signed_at timestamptz
) language plpgsql security definer set search_path = '' as $$
declare
  target public.studio_webhook_endpoints%rowtype;
  new_delivery uuid;
  new_attempt uuid;
  new_claim uuid := gen_random_uuid();
  new_event uuid := gen_random_uuid();
  new_signed_at timestamptz := now();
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
    (event_id, endpoint_id, event_name, request_body, status, attempts, claim_token,
     claimed_at, signed_at)
  values
    (new_event, p_endpoint, 'webhook.test', body, 'sending', 1, new_claim, now(), new_signed_at)
  returning id into new_delivery;

  insert into public.studio_webhook_attempts (delivery_id, endpoint_id, attempt, status)
  values (new_delivery, p_endpoint, 1, 'running')
  returning id into new_attempt;

  return query select new_delivery, new_attempt, new_claim, target.url, target.secret,
    body, new_signed_at;
end;
$$;

revoke all on function public.studio_claim_webhook_delivery(),
  public.studio_webhook_delivery_list(uuid, integer),
  public.studio_webhook_delivery_retry(uuid)
  from public, anon, authenticated;
grant execute on function public.studio_claim_webhook_delivery() to service_role;
grant execute on function public.studio_webhook_delivery_list(uuid, integer),
  public.studio_webhook_delivery_retry(uuid) to authenticated;

revoke all on function public.studio_webhook_test_create(uuid) from public, anon, authenticated;
grant execute on function public.studio_webhook_test_create(uuid) to authenticated;

comment on column public.studio_webhook_deliveries.signed_at is
  'The timestamp used for the signature. Retries and replays reuse it unchanged.';
comment on column public.studio_webhook_deliveries.attempt_limit is
  'Automatic attempts are capped at 4. A manual owner retry raises it by one, up to 8.';
comment on function public.studio_claim_webhook_delivery() is
  'Service-role claim of one due webhook delivery. Returns the fixed signed timestamp and the current attempt budget.';
comment on function public.studio_webhook_delivery_retry(uuid) is
  'Queue one more attempt on a failed delivery. Owner-only, keeps the body and signature, hard cap of 8 attempts.';
comment on function public.studio_webhook_delivery_replay(uuid) is
  'Queue one new delivery for the same event and endpoint as a failed delivery. Copies the signed timestamp. Owner-only.';
comment on function public.studio_webhook_test_create(uuid) is
  'MFA-owner start of one test delivery for their own active endpoint. Returns the endpoint secret and fixed signed timestamp only to the server that sends the request.';
