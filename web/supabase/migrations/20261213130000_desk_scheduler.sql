-- The Hobby plan has no Vercel schedule for the worker. Supabase pg_cron calls
-- the worker and the daily digest, and prunes both run logs. The bearer secret
-- stays in studio_cron.config and is never stored in Git.
create schema if not exists studio_cron;

create table if not exists studio_cron.config (
  name text primary key,
  value text not null
);
alter table studio_cron.config enable row level security;
revoke all on studio_cron.config from public, anon, authenticated;

create or replace function studio_cron.call_desk_worker()
returns void language plpgsql security definer set search_path = '' as $$
declare
  worker_url text;
  worker_secret text;
begin
  select value into worker_url from studio_cron.config where name = 'url';
  select value into worker_secret from studio_cron.config where name = 'secret';
  if worker_url is null or worker_secret is null then return; end if;
  perform net.http_get(
    url => worker_url,
    headers => jsonb_build_object('Authorization', 'Bearer ' || worker_secret),
    timeout_milliseconds => 60000
  );
end;
$$;

create or replace function studio_cron.call_desk_digest()
returns void language plpgsql security definer set search_path = '' as $$
declare
  worker_url text;
  worker_secret text;
begin
  select value into worker_url from studio_cron.config where name = 'url';
  select value into worker_secret from studio_cron.config where name = 'secret';
  if worker_url is null or worker_secret is null then return; end if;
  perform net.http_get(
    url => regexp_replace(worker_url, '/api/cron/?$', '/api/digest'),
    headers => jsonb_build_object('Authorization', 'Bearer ' || worker_secret),
    timeout_milliseconds => 30000
  );
end;
$$;

revoke all on function studio_cron.call_desk_worker(), studio_cron.call_desk_digest() from public, anon, authenticated;
grant usage on schema studio_cron to service_role;
grant execute on function studio_cron.call_desk_worker(), studio_cron.call_desk_digest() to service_role;

do $sched$
declare
  existing record;
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    for existing in select jobid from cron.job
      where jobname in ('desk-worker-5m', 'desk-worker-12m', 'desk-runs-retention', 'desk-cron-log-retention', 'desk-daily-digest')
    loop
      perform cron.unschedule(existing.jobid);
    end loop;
    perform cron.schedule('desk-worker-12m', '*/12 * * * *', 'select studio_cron.call_desk_worker()');
    perform cron.schedule('desk-runs-retention', '17 3 * * *', 'select public.studio_prune_runs()');
    perform cron.schedule('desk-cron-log-retention', '23 3 * * *', $job$delete from cron.job_run_details where end_time < now() - interval '30 days'$job$);
    perform cron.schedule('desk-daily-digest', '0 7,8 * * *', 'select studio_cron.call_desk_digest()');
  end if;
end
$sched$;
