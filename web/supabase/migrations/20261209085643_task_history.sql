create table public.studio_events (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null,
  actor uuid,
  action text not null,
  at timestamptz not null default now(),
  detail text not null default ''
);
create index studio_events_by_task on public.studio_events(task_id, at desc);
create index studio_events_latest on public.studio_events(at desc);
alter table public.studio_events enable row level security;
revoke all on public.studio_events from public, anon, authenticated, service_role;
grant select on public.studio_events to authenticated;
create policy studio_events_read on public.studio_events for select to authenticated using (
  (select studio_private.project_staff(true)) or exists (select 1 from public.studio_tasks t where t.id=task_id)
);

create function studio_private.record_studio_event()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  actor_id uuid := auth.uid();
  target uuid;
  event_name text;
  detail_text text := '';
begin
  if tg_table_name = 'studio_tasks' then
    target := new.id;
    if tg_op = 'INSERT' then
      event_name := 'Task created';
    elsif old.agent <> new.agent then
      event_name := 'Task reassigned';
      detail_text := new.agent;
    elsif old.due_at is distinct from new.due_at then
      event_name := 'Review date changed';
    elsif old.title <> new.title or old.detail <> new.detail then
      event_name := 'Task details edited';
    elsif old.status = 'done' and new.status = 'review' then
      event_name := 'Task reopened';
    elsif old.status <> new.status then
      event_name := case new.status when 'done' then 'Task completed' when 'review' then 'Review ready'
        when 'failed' then 'Draft failed' when 'running' then 'Draft started' else 'Task queued' end;
    end if;
  else
    target := new.task_id;
    if tg_op = 'INSERT' then
      event_name := 'Email approved';
      actor_id := new.approved_by;
    elsif old.status <> new.status and new.status in ('sent', 'attention') then
      event_name := case new.status when 'sent' then 'Email sent' else 'Email needs attention' end;
    end if;
  end if;
  if event_name is not null then
    insert into public.studio_events (task_id, actor, action, detail) values (target, actor_id, event_name, detail_text);
  end if;
  return new;
end;
$$;
revoke all on function studio_private.record_studio_event() from public, anon, authenticated;
create trigger studio_task_history after insert or update on public.studio_tasks
  for each row execute function studio_private.record_studio_event();
create trigger studio_mail_history after insert or update on public.studio_outbox
  for each row execute function studio_private.record_studio_event();

insert into public.studio_events (task_id, actor, action, at)
  select id,created_by,'Task created',created_at from public.studio_tasks;
insert into public.studio_events (task_id, actor, action, at)
  select task_id,approved_by,'Email approved',approved_at from public.studio_outbox;
insert into public.studio_events (task_id, action, at)
  select task_id,'Email sent',sent_at from public.studio_outbox where status='sent' and sent_at is not null;
