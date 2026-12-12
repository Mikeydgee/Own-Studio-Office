-- A task remembers which configured inbox received it. The address and agent
-- permissions live in Vercel, not in this repository. The outbox copies that
-- inbox when no explicit sender was chosen, so a reply leaves from the address
-- that received the message.
alter table public.studio_tasks add column mailbox_id text
  check (mailbox_id is null or mailbox_id ~ '^[a-z][a-z0-9_-]{1,31}$');
alter table public.studio_outbox add column mailbox_id text
  check (mailbox_id is null or mailbox_id ~ '^[a-z][a-z0-9_-]{1,31}$');

create index studio_tasks_mailbox on public.studio_tasks (mailbox_id)
  where mailbox_id is not null;
create index studio_outbox_mailbox on public.studio_outbox (mailbox_id)
  where mailbox_id is not null;

grant insert (mailbox_id) on public.studio_outbox to authenticated;

create function studio_private.copy_task_mailbox()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.mailbox_id is null and new.task_id is not null then
    select t.mailbox_id into new.mailbox_id from public.studio_tasks t where t.id = new.task_id;
  end if;
  return new;
end;
$$;
revoke all on function studio_private.copy_task_mailbox() from public, anon, authenticated;
create trigger studio_outbox_task_mailbox before insert on public.studio_outbox
  for each row execute function studio_private.copy_task_mailbox();

-- Intake accepts the routing fields supplied by the receiving webhook. A
-- missing or unknown route keeps the old behaviour: the task goes to Pam and
-- has no inbox identity.
create or replace function public.studio_finish_intake(entry jsonb, paths text[])
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  task uuid;
  matched integer;
  event_key text := entry->>'source_event';
  chosen_agent text := coalesce(nullif(entry->>'agent', ''), 'pam');
  mailbox text := nullif(entry->>'mailbox_id', '');
begin
  if chosen_agent not in ('michael', 'pam', 'meredith', 'oscar', 'nick', 'iris', 'angela') then
    chosen_agent := 'pam';
  end if;
  if mailbox is not null and mailbox !~ '^[a-z][a-z0-9_-]{1,31}$' then
    mailbox := null;
  end if;
  insert into public.studio_intake_receipts (source_event) values (event_key) on conflict do nothing;
  if not found then return false; end if;
  insert into public.studio_tasks
    (title,detail,lane,agent,status,due_at,source_ref,source_email,source_event,inbound_message_id,inbound_references,mailbox_id)
  values (entry->>'title',entry->>'detail',entry->>'lane',chosen_agent,'review',(entry->>'due_at')::timestamptz,
    entry->>'source_ref',entry->>'source_email',event_key,entry->>'inbound_message_id',entry->>'inbound_references',mailbox)
  returning id into task;
  update public.studio_files f set task_id=task, expires_at=now()+interval '90 days'
  where f.intake_key=event_key and f.path=any(paths) and f.task_id is null and f.expires_at>now();
  get diagnostics matched = row_count;
  if matched <> cardinality(paths) then raise exception 'Intake files are unavailable'; end if;
  return true;
end;
$$;
