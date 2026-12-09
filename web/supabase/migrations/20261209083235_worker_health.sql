create table public.studio_runs (
  id uuid primary key default gen_random_uuid(),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'running' check (status in ('running', 'ok', 'failed')),
  last_error text[] not null default '{}' check (last_error <@ array['reviews', 'client_mail', 'owner_mail', 'timeout']::text[]),
  reviews integer not null default 0 check (reviews between 0 and 3),
  sent integer not null default 0 check (sent between 0 and 3),
  notified integer not null default 0 check (notified between 0 and 3)
);
create index studio_runs_recent on public.studio_runs (started_at desc, id desc);
create index studio_runs_status_recent on public.studio_runs (status, started_at desc, id desc);
alter table public.studio_runs enable row level security;
revoke all on public.studio_runs from public, anon, authenticated;
grant select on public.studio_runs to authenticated;
grant all on public.studio_runs to service_role;
create policy studio_runs_owner_read on public.studio_runs for select to authenticated
using ((select studio_private.project_staff(true)));

alter table public.studio_notifications drop constraint studio_notifications_kind_check;
alter table public.studio_notifications add constraint studio_notifications_kind_check
  check (kind in ('task_review', 'task_failed', 'mail_attention', 'daily_summary', 'worker_failed'));

create function studio_private.note_worker_failure()
returns void language plpgsql security invoker set search_path = '' as $$
declare
  streak_key uuid;
  failed_in_row bigint;
begin
  select count(*) into failed_in_row
  from (select status from public.studio_runs where status <> 'running'
    order by started_at desc, id desc limit 3) recent
  where recent.status = 'failed';
  if failed_in_row < 3 then return; end if;

  select failed.id into streak_key
  from public.studio_runs failed
  left join lateral (
    select started_at, id from public.studio_runs where status = 'ok'
    order by started_at desc, id desc limit 1
  ) last_ok on true
  where failed.status = 'failed' and (last_ok.id is null or (failed.started_at, failed.id) > (last_ok.started_at, last_ok.id))
  order by failed.started_at, failed.id limit 1;

  if streak_key is not null then
    insert into public.studio_notifications (event_key, kind)
      values ('worker:' || streak_key, 'worker_failed') on conflict (event_key) do nothing;
  end if;
end;
$$;

create function public.studio_start_run()
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  new_id uuid;
begin
  perform pg_advisory_xact_lock(1050630739);
  update public.studio_runs
    set status = 'failed', last_error = array['timeout'], finished_at = now()
    where status = 'running' and started_at < now() - interval '2 minutes';
  if found then perform studio_private.note_worker_failure(); end if;
  insert into public.studio_runs default values returning id into new_id;
  return new_id;
end;
$$;

create function public.studio_finish_run(run uuid, errors text[], reviewed_count integer, sent_count integer, notified_count integer)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(1050630739);
  update public.studio_runs set
    status = case when cardinality(errors) > 0 then 'failed' else 'ok' end,
    last_error = errors, reviews = reviewed_count, sent = sent_count, notified = notified_count, finished_at = now()
  where id = run and status = 'running';
  if not found then return false; end if;
  if cardinality(errors) > 0 then perform studio_private.note_worker_failure(); end if;
  return true;
end;
$$;

create function public.studio_client_mail_today()
returns bigint language sql stable security invoker set search_path = '' as $$
  select case when studio_private.project_staff(true) then (
    select count(*) from public.studio_outbox
    where status = 'sent' and sent_at >= date_trunc('day', now(), 'Europe/London')
  ) end
$$;

grant usage on schema studio_private to service_role;
revoke all on function studio_private.note_worker_failure(), public.studio_start_run(),
  public.studio_finish_run(uuid, text[], integer, integer, integer),
  public.studio_client_mail_today() from public, anon, authenticated;
grant execute on function studio_private.note_worker_failure(), public.studio_start_run(),
  public.studio_finish_run(uuid, text[], integer, integer, integer) to service_role;
grant execute on function public.studio_client_mail_today() to authenticated;
