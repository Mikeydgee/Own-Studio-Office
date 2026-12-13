-- Error alerts stay in the Desk for the owner to review and clear. They do not
-- queue an owner email. Clearing keeps the record and who cleared it.

alter table public.studio_notifications
  add column cleared_at timestamptz,
  add column cleared_by uuid references auth.users(id) on delete set null;

alter table public.studio_notifications drop constraint studio_notifications_status_check;
alter table public.studio_notifications add constraint studio_notifications_status_check
  check (status in ('queued', 'sending', 'sent', 'expired', 'in_app'));

update public.studio_notifications
set status = 'in_app', claim_token = null, claimed_at = null
where kind in ('task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap')
  and status in ('queued', 'sending');

create index studio_notifications_alerts on public.studio_notifications (created_at desc, id desc)
  where cleared_at is null
    and kind in ('task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap');

-- Every insert path for an error alert starts in the Desk, never in the email
-- queue. This also covers a manual insert or a future notification producer.
create function studio_private.route_alert_to_desk()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.kind in ('task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap') then
    new.status := 'in_app';
    new.claim_token := null;
    new.claimed_at := null;
    new.recipient := null;
  end if;
  return new;
end;
$$;
create trigger studio_notification_alert_route before insert on public.studio_notifications
  for each row execute function studio_private.route_alert_to_desk();

-- Never claim an error alert for email. Review and digest notices still use
-- the normal claim path.
create or replace function public.studio_claim_notification(destination text, only_kind text default null)
returns setof public.studio_notifications language plpgsql security invoker set search_path = '' as $$
begin
  if destination is null or char_length(destination) > 254
    or destination !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$' then return; end if;

  update public.studio_notifications set status = 'expired', claim_token = null
  where (only_kind is null or kind = only_kind)
    and kind not in ('task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap')
    and (status = 'queued' or (status = 'sending' and claimed_at < now() - interval '4 minutes'))
    and (created_at < now() - interval '20 hours' or attempts >= 5 or (recipient is not null and recipient <> destination));

  return query with next_notice as (
    select id from public.studio_notifications
    where (only_kind is null or kind = only_kind)
      and kind not in ('task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap')
      and (status = 'queued' or (status = 'sending' and claimed_at < now() - interval '4 minutes'))
      and created_at >= now() - interval '20 hours' and attempts < 5
      and (recipient is null or recipient = destination)
    order by created_at, id limit 1 for update skip locked
  )
  update public.studio_notifications n set status='sending', recipient=destination, attempts=n.attempts+1,
    claimed_at=now(), claim_token=gen_random_uuid() from next_notice where n.id=next_notice.id returning n.*;
end;
$$;

create function public.studio_owner_alerts()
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
      and n.kind in ('task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap')
    order by n.created_at desc, n.id desc
    limit 20;
end;
$$;

create function public.studio_clear_owner_alert(alert_id uuid)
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
    and n.kind in ('task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap');
  return found;
end;
$$;

create function public.studio_clear_owner_alerts()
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
    and n.kind in ('task_failed', 'worker_failed', 'mail_attention', 'usage_near_cap', 'usage_cap');
  get diagnostics cleared = row_count;
  return cleared;
end;
$$;

revoke all on function studio_private.route_alert_to_desk(), public.studio_owner_alerts(),
  public.studio_clear_owner_alert(uuid), public.studio_clear_owner_alerts()
  from public, anon, authenticated;
grant execute on function public.studio_owner_alerts(),
  public.studio_clear_owner_alert(uuid), public.studio_clear_owner_alerts()
  to authenticated;
