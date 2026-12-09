create table public.studio_notifications (
  id uuid primary key default gen_random_uuid(),
  event_key text not null unique,
  kind text not null check (kind in ('task_review', 'task_failed', 'mail_attention', 'daily_summary')),
  payload jsonb not null default '{}' check (jsonb_typeof(payload) = 'object'),
  recipient text,
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'expired')),
  attempts integer not null default 0,
  claim_token uuid,
  claimed_at timestamptz,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index studio_notifications_pending on public.studio_notifications (created_at, id)
  where status in ('queued', 'sending');
alter table public.studio_notifications enable row level security;
revoke all on public.studio_notifications from public, anon, authenticated;
grant all on public.studio_notifications to service_role;

create function studio_private.note_task_attention()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'review' then
    insert into public.studio_notifications(event_key, kind) values ('review:' || new.id, 'task_review')
    on conflict (event_key) do nothing;
  elsif new.status = 'failed' and new.attempts >= 3 then
    insert into public.studio_notifications(event_key, kind) values ('failed:' || new.id, 'task_failed')
    on conflict (event_key) do nothing;
  end if;
  return new;
end;
$$;
create trigger studio_task_attention after insert or update of status on public.studio_tasks
  for each row execute function studio_private.note_task_attention();

create function studio_private.note_mail_attention()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'attention' then
    insert into public.studio_notifications(event_key, kind) values ('mail:' || new.id, 'mail_attention')
    on conflict (event_key) do nothing;
  end if;
  return new;
end;
$$;
create trigger studio_mail_attention after update of status on public.studio_outbox
  for each row execute function studio_private.note_mail_attention();

create function public.studio_claim_notification(destination text)
returns setof public.studio_notifications language plpgsql security invoker set search_path = '' as $$
begin
  if destination is null or char_length(destination) > 254
    or destination !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$' then return; end if;

  update public.studio_notifications set status = 'expired', claim_token = null
  where (status = 'queued' or (status = 'sending' and claimed_at < now() - interval '4 minutes'))
    and (created_at < now() - interval '20 hours' or attempts >= 5 or (recipient is not null and recipient <> destination));

  return query with next_notice as (
    select id from public.studio_notifications
    where (status = 'queued' or (status = 'sending' and claimed_at < now() - interval '4 minutes'))
      and created_at >= now() - interval '20 hours' and attempts < 5
      and (recipient is null or recipient = destination)
    order by created_at, id limit 1 for update skip locked
  )
  update public.studio_notifications n
  set status = 'sending', recipient = destination, attempts = n.attempts + 1, claimed_at = now(), claim_token = gen_random_uuid()
  from next_notice where n.id = next_notice.id returning n.*;
end;
$$;

create function public.studio_queue_owner_digest(digest_day date)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.studio_notifications(event_key, kind, payload)
  select 'digest:' || digest_day::text, 'daily_summary',
    jsonb_build_object('decisions', count(*) filter (where status in ('review', 'failed')),
      'due', count(*) filter (where status <> 'done' and (due_at at time zone 'Europe/London')::date <= digest_day))
  from public.studio_tasks
  on conflict (event_key) do nothing;
  return found;
end;
$$;

revoke all on function studio_private.note_task_attention(), studio_private.note_mail_attention(),
  public.studio_claim_notification(text), public.studio_queue_owner_digest(date) from public, anon, authenticated;
grant execute on function public.studio_claim_notification(text), public.studio_queue_owner_digest(date) to service_role;
