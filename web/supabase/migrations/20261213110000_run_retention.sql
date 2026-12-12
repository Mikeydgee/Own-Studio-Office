-- The worker adds a run row every five minutes, so old rows are pruned daily.
-- The desk only reads the newest rows; 30 days keeps a month of worker history.
create function public.studio_prune_runs(p_keep_days integer default 30)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  removed bigint := 0;
  batch bigint;
begin
  if p_keep_days < 7 then
    raise exception 'keep at least 7 days of worker runs';
  end if;
  loop
    delete from public.studio_runs
      where id in (
        select id from public.studio_runs
        where started_at < now() - make_interval(days => p_keep_days)
        order by started_at
        limit 1000
      );
    get diagnostics batch = row_count;
    removed := removed + batch;
    exit when batch = 0;
  end loop;
  return removed;
end;
$$;

revoke all on function public.studio_prune_runs(integer) from public, anon, authenticated;
grant execute on function public.studio_prune_runs(integer) to service_role;

do $do$
declare
  existing bigint;
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    select jobid into existing from cron.job where jobname = 'desk-runs-retention';
    if existing is not null then perform cron.unschedule(existing); end if;
    perform cron.schedule('desk-runs-retention', '17 3 * * *', 'select public.studio_prune_runs()');
  end if;
end
$do$;
