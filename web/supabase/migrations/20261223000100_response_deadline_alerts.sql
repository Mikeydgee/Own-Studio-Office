-- BQ-17: persist first-response threshold alerts and surface them in the owner alert bar.

alter table public.studio_response_obligation
  add column notified_due_soon_at timestamptz,
  add column notified_breached_at timestamptz;

alter table public.studio_notifications drop constraint studio_notifications_kind_check;
alter table public.studio_notifications add constraint studio_notifications_kind_check check (kind in
  ('task_review', 'task_failed', 'mail_attention', 'daily_summary', 'worker_failed',
   'usage_near_cap', 'usage_cap', 'site_preview', 'new_enquiry', 'weekly_brief', 'security_alert', 'response_alert'));

create or replace function studio_private.route_alert_to_desk()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.kind in ('task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap', 'security_alert', 'response_alert') then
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
    and kind not in ('task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap', 'security_alert', 'response_alert')
    and (status = 'queued' or (status = 'sending' and claimed_at < now() - interval '4 minutes'))
    and (created_at < now() - interval '20 hours' or attempts >= 5 or (recipient is not null and recipient <> destination));

  return query with next_notice as (
    select id from public.studio_notifications
    where (only_kind is null or kind = only_kind)
      and kind not in ('task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap', 'security_alert', 'response_alert')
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
      and n.kind in ('task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap', 'security_alert', 'response_alert')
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
    and n.kind in ('task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap', 'security_alert', 'response_alert');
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
    and n.kind in ('task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap', 'security_alert', 'response_alert');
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
