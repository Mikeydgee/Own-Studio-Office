create table public.studio_enquiries (
  enquiry_id uuid primary key,
  status text not null default 'new' check (status in ('new', 'contacted', 'brief_sent', 'quoted', 'won', 'lost')),
  owner_note text not null default '' check (char_length(owner_note) <= 2000)
);
alter table public.studio_enquiries enable row level security;
revoke all on public.studio_enquiries from public, anon, authenticated;
grant select on public.studio_enquiries to authenticated;
grant insert (enquiry_id, status, owner_note), update (enquiry_id, status, owner_note) on public.studio_enquiries to authenticated;
create policy studio_enquiries_read on public.studio_enquiries for select to authenticated
  using ((select studio_private.project_staff()));
create policy studio_enquiries_create on public.studio_enquiries for insert to authenticated
  with check ((select studio_private.project_staff(true)));
create policy studio_enquiries_update on public.studio_enquiries for update to authenticated
  using ((select studio_private.project_staff(true))) with check ((select studio_private.project_staff(true)));

alter table public.studio_tasks add column source_enquiry_id uuid;
grant insert (source_enquiry_id) on public.studio_tasks to authenticated;
create index studio_tasks_source_enquiry on public.studio_tasks (source_enquiry_id) where source_enquiry_id is not null;
create function public.studio_enquiry_task_counts(enquiries uuid[])
returns table(enquiry_id uuid, task_count integer) language sql stable security invoker set search_path = '' as $$
  select source_enquiry_id, count(*)::integer from public.studio_tasks
  where source_enquiry_id = any(enquiries) group by source_enquiry_id
$$;
revoke all on function public.studio_enquiry_task_counts(uuid[]) from public, anon;
grant execute on function public.studio_enquiry_task_counts(uuid[]) to authenticated;
