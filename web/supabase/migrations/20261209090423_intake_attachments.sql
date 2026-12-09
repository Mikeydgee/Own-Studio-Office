insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('studio-files','studio-files',false,3145728,array['application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document','image/png','image/jpeg','image/webp']);

create table public.studio_intake_receipts (
  source_event text primary key,
  received_at timestamptz not null default now()
);
alter table public.studio_intake_receipts enable row level security;
revoke all on public.studio_intake_receipts from public, anon, authenticated;
grant all on public.studio_intake_receipts to service_role;
insert into public.studio_intake_receipts(source_event,received_at)
  select source_event,created_at from public.studio_tasks where source_event is not null;

create table public.studio_files (
  id uuid primary key default gen_random_uuid(),
  task_id uuid references public.studio_tasks(id) on delete set null,
  intake_key text not null,
  path text not null unique check (path ~ '^own/[a-f0-9]{64}/[a-f0-9]{64}$'),
  name text not null check (char_length(name) between 1 and 180),
  media_type text not null check (media_type in ('application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document','image/png','image/jpeg','image/webp')),
  bytes integer not null check (bytes between 1 and 3145728),
  expires_at timestamptz not null default now()+interval '1 day'
);
create index studio_files_task on public.studio_files(task_id);
create index studio_files_expiry on public.studio_files(expires_at);
alter table public.studio_files enable row level security;
revoke all on public.studio_files from public, anon, authenticated;
grant select (id,task_id,name,media_type,bytes,expires_at) on public.studio_files to authenticated;
grant all on public.studio_files to service_role;
create policy studio_files_visible on public.studio_files for select to authenticated using (
  expires_at>now() and exists (select 1 from public.studio_tasks t where t.id=task_id)
);

create function public.studio_finish_intake(entry jsonb, paths text[])
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  task uuid;
  matched integer;
  event_key text := entry->>'source_event';
begin
  insert into public.studio_intake_receipts (source_event) values (event_key) on conflict do nothing;
  if not found then return false; end if;
  insert into public.studio_tasks (title,detail,lane,agent,status,due_at,source_ref,source_email,source_event,inbound_message_id,inbound_references)
  values (entry->>'title',entry->>'detail',entry->>'lane','pam','review',(entry->>'due_at')::timestamptz,
    entry->>'source_ref',entry->>'source_email',event_key,entry->>'inbound_message_id',entry->>'inbound_references') returning id into task;
  update public.studio_files f set task_id=task, expires_at=now()+interval '90 days'
  where f.intake_key=event_key and f.path=any(paths) and f.task_id is null and f.expires_at>now();
  get diagnostics matched = row_count;
  if matched <> cardinality(paths) then raise exception 'Intake files are unavailable'; end if;
  return true;
end;
$$;
revoke all on function public.studio_finish_intake(jsonb,text[]) from public, anon, authenticated;
grant execute on function public.studio_finish_intake(jsonb,text[]) to service_role;

create function studio_private.expire_removed_task_files() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if old.task_id is not null and new.task_id is null then new.expires_at := now(); end if;
  return new;
end;
$$;
revoke all on function studio_private.expire_removed_task_files() from public, anon, authenticated;
create trigger studio_files_task_removed before update of task_id on public.studio_files
  for each row execute function studio_private.expire_removed_task_files();

alter table public.studio_runs drop constraint studio_runs_last_error_check;
alter table public.studio_runs add constraint studio_runs_last_error_check
  check (last_error <@ array['reviews', 'client_mail', 'owner_mail', 'timeout', 'storage']::text[]);
