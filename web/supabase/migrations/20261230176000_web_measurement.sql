-- Privacy-safe first-party web measurement for the public pages only.
-- Events store a fixed event name, a coarse route class, a bucketed vital
-- value and a coarse device class. No IP, path, query, referrer, email, user
-- agent or token is ever stored. Rows are service-role only and read by the
-- owner through one aggregate RPC.

create table public.studio_web_events (
  id uuid primary key default gen_random_uuid(),
  event text not null check (event in (
    'page_view', 'booking_form_start', 'booking_request_success',
    'booking_request_error', 'booking_linkage_failed',
    'web_vital_lcp', 'web_vital_cls', 'web_vital_inp'
  )),
  route_class text not null check (route_class in (
    'book', 'answers', 'privacy', 'sign_in', 'home', 'other'
  )),
  duration_ms integer check (duration_ms is null or duration_ms between 0 and 600000),
  value_bucket text check (value_bucket is null or value_bucket in ('good', 'ok', 'poor')),
  device_class text check (device_class is null or device_class in ('phone', 'tablet', 'desktop', 'unknown')),
  created_at timestamptz not null default now()
);

create index studio_web_events_created_idx on public.studio_web_events (created_at desc);
create index studio_web_events_event_route_idx on public.studio_web_events (event, route_class, created_at desc);

alter table public.studio_web_events enable row level security;
revoke all on public.studio_web_events from public, anon, authenticated;
grant all on public.studio_web_events to service_role;

comment on table public.studio_web_events is
  'Aggregate-only public page funnel and Core Web Vitals buckets. No PII, IP, path, query or token. Service role writes; owner reads via studio_web_measurement_summary.';

-- The events beacon and public booking action run with the server key, so the
-- hashed throttle RPC must also be executable by service_role.
grant execute on function public.studio_auth_throttle_take(text, int, int) to service_role;

create function public.studio_web_event_record(
  p_event text,
  p_route_class text,
  p_duration_ms integer default null,
  p_value_bucket text default null,
  p_device_class text default null
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_event is null or p_event not in (
    'page_view', 'booking_form_start', 'booking_request_success',
    'booking_request_error', 'booking_linkage_failed',
    'web_vital_lcp', 'web_vital_cls', 'web_vital_inp'
  ) then return false; end if;
  if p_route_class is null or p_route_class not in (
    'book', 'answers', 'privacy', 'sign_in', 'home', 'other'
  ) then return false; end if;
  if p_duration_ms is not null and (p_duration_ms < 0 or p_duration_ms > 600000) then return false; end if;
  if p_value_bucket is not null and p_value_bucket not in ('good', 'ok', 'poor') then return false; end if;
  if p_device_class is not null and p_device_class not in ('phone', 'tablet', 'desktop', 'unknown') then return false; end if;

  insert into public.studio_web_events (event, route_class, duration_ms, value_bucket, device_class)
  values (p_event, p_route_class, p_duration_ms, p_value_bucket, p_device_class);

  -- Opportunistic 180-day retention. The created_at index keeps this bounded.
  delete from public.studio_web_events where created_at < now() - interval '180 days';
  return true;
end;
$$;

revoke all on function public.studio_web_event_record(text, text, integer, text, text)
  from public, anon, authenticated;
grant execute on function public.studio_web_event_record(text, text, integer, text, text)
  to service_role;

-- Owner-only aggregate read. Returns fixed counts and bucket totals only.
create function public.studio_web_measurement_summary(p_days integer default 28)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_days integer := least(greatest(coalesce(p_days, 28), 1), 365);
  v_since timestamptz := now() - make_interval(days => least(greatest(coalesce(p_days, 28), 1), 365));
  v_result jsonb;
begin
  if not coalesce(studio_private.project_staff(true), false)
    or public.studio_auth_session_active() is distinct from true then
    return jsonb_build_object('error', 'owner_required');
  end if;

  select jsonb_build_object(
    'days', v_days,
    'total', (select count(*)::integer from public.studio_web_events where created_at >= v_since),
    'latestAt', (select max(created_at) from public.studio_web_events),
    'events', coalesce((
      select jsonb_object_agg(e.event, e.n)
      from (
        select event, count(*)::integer as n
        from public.studio_web_events
        where created_at >= v_since
        group by event
      ) e
    ), '{}'::jsonb),
    'routeClasses', coalesce((
      select jsonb_object_agg(r.route_class, r.n)
      from (
        select route_class, count(*)::integer as n
        from public.studio_web_events
        where created_at >= v_since
        group by route_class
      ) r
    ), '{}'::jsonb),
    'vitals', coalesce((
      select jsonb_agg(jsonb_build_object(
        'event', v.event, 'samples', v.n, 'p75Ms', v.p75,
        'good', v.good, 'ok', v.ok, 'poor', v.poor
      ) order by v.event)
      from (
        select event,
          count(*)::integer as n,
          round(percentile_cont(0.75) within group (order by duration_ms))::integer as p75,
          count(*) filter (where value_bucket = 'good')::integer as good,
          count(*) filter (where value_bucket = 'ok')::integer as ok,
          count(*) filter (where value_bucket = 'poor')::integer as poor
        from public.studio_web_events
        where event like 'web_vital_%' and created_at >= v_since
        group by event
      ) v
    ), '[]'::jsonb)
  ) into v_result;
  return v_result;
end;
$$;

revoke all on function public.studio_web_measurement_summary(integer)
  from public, anon;
grant execute on function public.studio_web_measurement_summary(integer)
  to authenticated;
