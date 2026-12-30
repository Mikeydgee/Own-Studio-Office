-- BQ-21: a reservation left unfinished for more than a day is stale. Remove it
-- under the same cap lock before counting the monthly usage.
create or replace function public.studio_reserve_usage(task uuid, estimate integer, monthly_cap integer)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  period date := date_trunc('month', now() at time zone 'Europe/London')::date;
  used bigint;
  reservation uuid;
begin
  if estimate is null or estimate <= 0 or monthly_cap is null or monthly_cap <= 0 then return null; end if;
  perform pg_advisory_xact_lock(1050630740);
  delete from public.studio_usage
  where input_tokens is null and created_at < now() - interval '1 day';
  select coalesce(sum(coalesce(input_tokens + output_tokens, reserved_tokens)),0) into used
  from public.studio_usage where month=period;
  if used + estimate > monthly_cap then
    insert into public.studio_notifications (event_key,kind) values ('usage-limit:' || period,'usage_cap') on conflict do nothing;
    return null;
  end if;
  insert into public.studio_usage(task_id,month,reserved_tokens) values (task,period,estimate) returning id into reservation;
  return reservation;
end;
$$;
