create table public.studio_usage (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null,
  month date not null,
  reserved_tokens integer not null check (reserved_tokens > 0),
  input_tokens integer check (input_tokens >= 0),
  output_tokens integer check (output_tokens >= 0),
  created_at timestamptz not null default now()
);
create index studio_usage_month on public.studio_usage(month);
alter table public.studio_usage enable row level security;
revoke all on public.studio_usage from public, anon, authenticated;
grant all on public.studio_usage to service_role;
grant select on public.studio_usage to authenticated;
create policy studio_usage_owner on public.studio_usage for select to authenticated using ((select studio_private.project_staff(true)));

alter table public.studio_notifications drop constraint studio_notifications_kind_check;
alter table public.studio_notifications add constraint studio_notifications_kind_check check (kind in
  ('task_review', 'task_failed', 'mail_attention', 'daily_summary', 'worker_failed', 'usage_near_cap', 'usage_cap'));

create function public.studio_reserve_usage(task uuid, estimate integer, monthly_cap integer)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  period date := date_trunc('month', now() at time zone 'Europe/London')::date;
  used bigint;
  reservation uuid;
begin
  if estimate is null or estimate <= 0 or monthly_cap is null or monthly_cap <= 0 then return null; end if;
  perform pg_advisory_xact_lock(1050630740);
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

create function public.studio_finish_usage(reservation uuid, input_count integer, output_count integer, monthly_cap integer)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  period date;
  used bigint;
begin
  if input_count is null or output_count is null or input_count < 0 or output_count < 0 or monthly_cap <= 0 then return false; end if;
  perform pg_advisory_xact_lock(1050630740);
  update public.studio_usage set input_tokens=input_count, output_tokens=output_count
    where id=reservation and input_tokens is null returning month into period;
  if not found then return false; end if;
  select sum(coalesce(input_tokens + output_tokens,0)) into used from public.studio_usage where month=period;
  if used >= monthly_cap * 0.8 then
    insert into public.studio_notifications (event_key,kind) values ('usage-near:' || period,'usage_near_cap') on conflict do nothing;
  end if;
  if used >= monthly_cap then
    insert into public.studio_notifications (event_key,kind) values ('usage-limit:' || period,'usage_cap') on conflict do nothing;
  end if;
  return true;
end;
$$;

create function public.studio_monthly_usage()
returns table(input_tokens bigint, output_tokens bigint, reserved_tokens bigint)
language sql stable security invoker set search_path = '' as $$
  select coalesce(sum(u.input_tokens),0), coalesce(sum(u.output_tokens),0),
    coalesce(sum(u.reserved_tokens) filter (where u.input_tokens is null),0)
  from public.studio_usage u where u.month = date_trunc('month', now() at time zone 'Europe/London')::date
  having (select studio_private.project_staff(true))
$$;
revoke all on function public.studio_reserve_usage(uuid,integer,integer), public.studio_finish_usage(uuid,integer,integer,integer),
  public.studio_monthly_usage() from public, anon, authenticated;
grant execute on function public.studio_reserve_usage(uuid,integer,integer), public.studio_finish_usage(uuid,integer,integer,integer) to service_role;
grant execute on function public.studio_monthly_usage() to authenticated;
