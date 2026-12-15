-- Two small service-only records:
-- 1. Security notification dedupe: one notice per user, event and time bucket.
-- 2. Security failure counting: an owner alert fires once per window after the
--    threshold is reached.

create table public.studio_security_notify_log (
  user_id uuid not null references auth.users(id) on delete cascade,
  event text not null check (char_length(event) between 1 and 60),
  bucket text not null check (char_length(bucket) between 1 and 64),
  sent_at timestamptz not null default now(),
  primary key (user_id, event, bucket)
);

alter table public.studio_security_notify_log enable row level security;
revoke all on public.studio_security_notify_log from public, anon, authenticated;
grant all on public.studio_security_notify_log to service_role;

create function public.studio_security_notify_claim(p_user uuid, p_event text, p_bucket text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_user is null or p_event is null or p_bucket is null
    or char_length(p_event) > 60 or char_length(p_bucket) > 64 then
    return false;
  end if;
  insert into public.studio_security_notify_log (user_id, event, bucket)
  values (p_user, p_event, p_bucket)
  on conflict do nothing;
  return found;
end;
$$;

revoke all on function public.studio_security_notify_claim(uuid, text, text) from public, anon, authenticated;
grant execute on function public.studio_security_notify_claim(uuid, text, text) to service_role;

create table public.studio_security_failures (
  bucket text primary key check (char_length(bucket) between 8 and 160),
  attempts integer not null default 0 check (attempts >= 0),
  window_started_at timestamptz not null default now(),
  last_alert_at timestamptz
);

alter table public.studio_security_failures enable row level security;
revoke all on public.studio_security_failures from public, anon, authenticated;
grant all on public.studio_security_failures to service_role;

create function public.studio_security_failure_record(p_bucket text, p_threshold int, p_window_seconds int)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_threshold int := least(greatest(coalesce(p_threshold, 5), 1), 1000);
  v_window int := least(greatest(coalesce(p_window_seconds, 600), 1), 86400);
  v_row public.studio_security_failures%rowtype;
begin
  if p_bucket is null or char_length(p_bucket) < 8 or char_length(p_bucket) > 160 then
    return false;
  end if;

  insert into public.studio_security_failures as f (bucket, attempts, window_started_at)
  values (p_bucket, 1, now())
  on conflict (bucket) do update set
    attempts = case
      when f.window_started_at <= now() - make_interval(secs => v_window) then 1
      else f.attempts + 1
    end,
    window_started_at = case
      when f.window_started_at <= now() - make_interval(secs => v_window) then now()
      else f.window_started_at
    end
  returning * into v_row;

  if v_row.attempts < v_threshold then return false; end if;
  if v_row.last_alert_at is not null and v_row.last_alert_at > now() - make_interval(secs => v_window) then
    return false;
  end if;
  update public.studio_security_failures f set last_alert_at = now() where f.bucket = p_bucket;
  return true;
end;
$$;

revoke all on function public.studio_security_failure_record(text, int, int) from public, anon, authenticated;
grant execute on function public.studio_security_failure_record(text, int, int) to service_role;

-- Security failure alerts use the existing in-app owner alert bar. Add the
-- security_alert kind and keep the alert functions in step with it.

alter table public.studio_notifications drop constraint studio_notifications_kind_check;
alter table public.studio_notifications add constraint studio_notifications_kind_check check (kind in
  ('task_review', 'task_failed', 'mail_attention', 'daily_summary', 'worker_failed',
   'usage_near_cap', 'usage_cap', 'site_preview', 'new_enquiry', 'weekly_brief', 'security_alert'));

create or replace function studio_private.route_alert_to_desk()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.kind in ('task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap', 'security_alert') then
    new.status := 'in_app';
    new.claim_token := null;
    new.claimed_at := null;
    new.recipient := null;
  end if;
  return new;
end;
$$;

create or replace function public.studio_claim_notification(destination text, only_kind text default null)
returns setof public.studio_notifications language plpgsql security invoker set search_path = '' as $$
begin
  if destination is null or char_length(destination) > 254
    or destination !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$' then return; end if;

  update public.studio_notifications set status = 'expired', claim_token = null
  where (only_kind is null or kind = only_kind)
    and kind not in ('task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap', 'security_alert')
    and (status = 'queued' or (status = 'sending' and claimed_at < now() - interval '4 minutes'))
    and (created_at < now() - interval '20 hours' or attempts >= 5 or (recipient is not null and recipient <> destination));

  return query with next_notice as (
    select id from public.studio_notifications
    where (only_kind is null or kind = only_kind)
      and kind not in ('task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap', 'security_alert')
      and (status = 'queued' or (status = 'sending' and claimed_at < now() - interval '4 minutes'))
      and created_at >= now() - interval '20 hours' and attempts < 5
      and (recipient is null or recipient = destination)
    order by created_at, id limit 1 for update skip locked
  )
  update public.studio_notifications n set status='sending', recipient=destination, attempts=n.attempts+1,
    claimed_at=now(), claim_token=gen_random_uuid() from next_notice where n.id=next_notice.id returning n.*;
end;
$$;

create or replace function public.studio_owner_alerts()
returns table (id uuid, kind text, payload jsonb, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null
    or (select auth.jwt() ->> 'aal') is distinct from 'aal2'
    or not exists (
      select 1 from public.studio_members m
      where m.user_id = (select auth.uid()) and m.enabled and m.role = 'owner'
    ) then return; end if;

  return query
    select n.id, n.kind, n.payload, n.created_at
    from public.studio_notifications n
    where n.cleared_at is null
      and n.created_at >= now() - interval '30 days'
      and n.kind in ('task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap', 'security_alert')
    order by n.created_at desc, n.id desc
    limit 20;
end;
$$;

create or replace function public.studio_clear_owner_alert(alert_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null
    or (select auth.jwt() ->> 'aal') is distinct from 'aal2'
    or not exists (
      select 1 from public.studio_members m
      where m.user_id = (select auth.uid()) and m.enabled and m.role = 'owner'
    ) then return false; end if;

  update public.studio_notifications n
  set cleared_at = now(), cleared_by = (select auth.uid())
  where n.id = alert_id and n.cleared_at is null
    and n.kind in ('task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap', 'security_alert');
  return found;
end;
$$;

create or replace function public.studio_clear_owner_alerts()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  cleared integer;
begin
  if (select auth.uid()) is null
    or (select auth.jwt() ->> 'aal') is distinct from 'aal2'
    or not exists (
      select 1 from public.studio_members m
      where m.user_id = (select auth.uid()) and m.enabled and m.role = 'owner'
    ) then return 0; end if;

  update public.studio_notifications n
  set cleared_at = now(), cleared_by = (select auth.uid())
  where n.cleared_at is null
    and n.kind in ('task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap', 'security_alert');
  get diagnostics cleared = row_count;
  return cleared;
end;
$$;

revoke all on function studio_private.route_alert_to_desk(),
  public.studio_claim_notification(text, text), public.studio_owner_alerts(),
  public.studio_clear_owner_alert(uuid), public.studio_clear_owner_alerts()
  from public, anon, authenticated;
grant execute on function public.studio_claim_notification(text, text) to service_role;
grant execute on function public.studio_owner_alerts(),
  public.studio_clear_owner_alert(uuid), public.studio_clear_owner_alerts()
  to authenticated;
