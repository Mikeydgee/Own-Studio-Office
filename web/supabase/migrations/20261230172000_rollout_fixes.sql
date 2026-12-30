-- Rollout reliability fixes for 30 Dec 2026:
-- 1. Public booking source/campaign capture and lead linkage columns.
-- 2. One-shot response deadline alert tracking.
-- 3. Notification kind check and alert routing/claim lists. The 27 Dec
--    chat follow-up migration dropped 'response_alert' and 'client_decision'
--    from the kind check and from the in-app alert functions; restore them and
--    keep response alerts out of email/push claims.

-- enquiry_id already exists from 20261223000200_booking_attribution.sql.
alter table public.studio_bookings
  add column opportunity_id uuid references public.studio_opportunities(id) on delete set null,
  add column source_channel text check (source_channel is null or (char_length(source_channel) between 1 and 40 and source_channel ~ '^[a-z0-9_]+$')),
  add column source_campaign text check (source_campaign is null or (char_length(source_campaign) between 1 and 80 and source_campaign !~ '[[:cntrl:]]')),
  add column source_ref text check (source_ref is null or (char_length(source_ref) between 1 and 80 and source_ref !~ '[[:cntrl:]]'));

create index studio_bookings_enquiry_idx on public.studio_bookings (enquiry_id)
  where enquiry_id is not null;
create index studio_bookings_opportunity_idx on public.studio_bookings (opportunity_id)
  where opportunity_id is not null;
create index studio_bookings_source_idx on public.studio_bookings (source_channel, source_campaign);

comment on column public.studio_bookings.opportunity_id is
  'Growth lead created for this booking. No raw PII is stored in source columns.';

alter table public.studio_response_obligation
  add column due_soon_notified_at timestamptz,
  add column breach_notified_at timestamptz;

comment on column public.studio_response_obligation.due_soon_notified_at is
  'Set once when the 60-minute due-soon alert was queued, so repeated cron runs never duplicate it.';
comment on column public.studio_response_obligation.breach_notified_at is
  'Set once when the breach alert was queued, so repeated cron runs never duplicate it.';

alter table public.studio_notifications drop constraint studio_notifications_kind_check;
alter table public.studio_notifications add constraint studio_notifications_kind_check check (kind in
  ('task_review', 'task_failed', 'mail_attention', 'daily_summary', 'worker_failed',
   'usage_near_cap', 'usage_cap', 'site_preview', 'new_enquiry', 'weekly_brief', 'security_alert',
   'outcome_failed', 'response_alert', 'client_decision'));

-- Response alerts stay in the owner alert bar; they are never emailed or pushed.
create or replace function studio_private.route_alert_to_desk()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.kind in ('task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap', 'security_alert', 'outcome_failed', 'response_alert') then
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
    and kind not in ('task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap', 'security_alert', 'outcome_failed', 'response_alert')
    and (status = 'queued' or (status = 'sending' and claimed_at < now() - interval '4 minutes'))
    and (created_at < now() - interval '20 hours' or attempts >= 5 or (recipient is not null and recipient <> destination));

  return query with next_notice as (
    select id from public.studio_notifications
    where (only_kind is null or kind = only_kind)
      and kind not in ('task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap', 'security_alert', 'outcome_failed', 'response_alert')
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
      and n.kind in ('task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap', 'security_alert', 'outcome_failed', 'response_alert')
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
    and n.kind in ('task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap', 'security_alert', 'outcome_failed', 'response_alert');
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
    and n.kind in ('task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap', 'security_alert', 'outcome_failed', 'response_alert');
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
