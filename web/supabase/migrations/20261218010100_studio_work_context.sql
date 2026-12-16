-- Work context is distinct from studio_tasks.project_id, the supervisor review.
create table public.studio_project_rooms (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  name text not null check (name = btrim(name) and char_length(name) between 1 and 110),
  active boolean not null default true,
  unique (project_id, id), unique (project_id, name)
);
alter table public.studio_project_rooms enable row level security;
revoke all on public.studio_project_rooms from public, anon, authenticated;
grant select on public.studio_project_rooms to authenticated;
grant all on public.studio_project_rooms to service_role;
create policy studio_project_rooms_staff_read on public.studio_project_rooms for select to authenticated
  using ((select studio_private.project_staff()));
insert into public.studio_project_rooms (project_id, name)
select p.id, left(btrim(room_name), 110) from public.studio_projects p, lateral unnest(p.rooms) room_name
where nullif(btrim(room_name), '') is not null on conflict do nothing;

create function studio_private.sync_project_rooms()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.studio_project_rooms r set active = false where r.project_id = new.id and r.active;
  insert into public.studio_project_rooms (project_id, name, active)
  select distinct new.id, left(btrim(room_name), 110), true from unnest(new.rooms) room_name
  where nullif(btrim(room_name), '') is not null
  on conflict (project_id, name) do update set active = excluded.active;
  return new;
end
$$;
revoke all on function studio_private.sync_project_rooms() from public, anon, authenticated;
create trigger studio_project_rooms_sync after insert or update of rooms on public.studio_projects
for each row execute function studio_private.sync_project_rooms();

alter table public.studio_chat_messages
  add column context_room_id uuid,
  add column owner_user_id uuid references auth.users(id) on delete set null,
  add constraint studio_chat_room_requires_project check (context_room_id is null or studio_project_id is not null),
  add constraint studio_chat_room_project_match foreign key (studio_project_id, context_room_id)
    references public.studio_project_rooms(project_id, id);
create index studio_chat_owner_scope on public.studio_chat_messages (owner_user_id, created_at desc, id desc)
  where author = 'owner' and owner_user_id is not null;

alter table public.studio_tasks
  add column context_project_id uuid references public.studio_projects(id),
  add column context_room_id uuid,
  add constraint studio_task_room_requires_project check (context_room_id is null or context_project_id is not null),
  add constraint studio_task_room_project_match foreign key (context_project_id, context_room_id)
    references public.studio_project_rooms(project_id, id);
grant insert (context_project_id, context_room_id) on public.studio_tasks to authenticated;

create function studio_private.inherit_handoff_work_context()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.studio_tasks child
  set context_project_id = coalesce(source.context_project_id, source.project_id),
      context_room_id = source.context_room_id
  from public.studio_tasks source
  where child.id = new.task_id and source.id = new.source_task_id
    and coalesce(source.context_project_id, source.project_id) is not null;
  return new;
end
$$;
revoke all on function studio_private.inherit_handoff_work_context() from public, anon, authenticated;
create trigger studio_handoff_work_context after insert or update of task_id on public.studio_handoffs for each row
execute function studio_private.inherit_handoff_work_context();
