create table public.studio_projects (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 160),
  project_type text not null check (project_type in ('Residential', 'Commercial', 'eDesign')),
  source_ref text check (char_length(source_ref) <= 200),
  source_brief text check (char_length(source_brief) <= 8000),
  description text check (char_length(description) <= 2000),
  rooms text[] not null default '{}' check (cardinality(rooms) <= 24 and octet_length(rooms::text) <= 4000),
  location text check (char_length(location) <= 200),
  budget text check (char_length(budget) <= 80),
  budget_label text check (char_length(budget_label) <= 160),
  start_date date,
  target_date date,
  client_name text check (char_length(client_name) <= 160),
  client_company text check (char_length(client_company) <= 160),
  team text[] not null default '{}' check (cardinality(team) <= 24 and octet_length(team::text) <= 6000),
  current_stage smallint not null default 0 check (current_stage between 0 and 6),
  progress smallint not null default 0 check (progress between 0 and 100),
  status text not null default 'active' check (status in ('active', 'paused', 'completed')),
  open_snags integer check (open_snags between 0 and 10000),
  renders_url text check (char_length(renders_url) <= 2048 and renders_url ~ '^https://[^[:space:]]+$'),
  signoff_status text check (signoff_status in ('pending', 'signed')),
  signoff_note text check (char_length(signoff_note) <= 800),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (target_date is null or start_date is null or target_date >= start_date)
);

create table public.studio_project_activity (
  id bigint generated always as identity primary key,
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  actor text not null,
  text text not null,
  created_at timestamptz not null default now()
);

alter table public.studio_tasks
  add column project_id uuid references public.studio_projects(id) on delete restrict,
  add column project_proposal jsonb,
  add column project_version integer;
create unique index studio_project_pending_review on public.studio_tasks (project_id)
  where project_id is not null and status in ('queued', 'running', 'review');
create index studio_project_activity_recent on public.studio_project_activity (project_id, created_at desc, id desc);

alter table public.studio_projects enable row level security;
alter table public.studio_project_activity enable row level security;
revoke all on public.studio_projects, public.studio_project_activity from public, anon, authenticated;
grant all on public.studio_projects, public.studio_project_activity to service_role;
grant select on public.studio_projects, public.studio_project_activity to authenticated;
grant insert (title, project_type, source_ref, source_brief, client_name, client_company)
  on public.studio_projects to authenticated;
grant update (title, project_type, source_brief, description, rooms, location, budget, budget_label,
  start_date, target_date, client_name, client_company, team, current_stage, progress, status,
  open_snags, renders_url) on public.studio_projects to authenticated;
grant insert (project_id) on public.studio_tasks to authenticated;

create function studio_private.project_staff(owner_only boolean default false)
returns boolean language sql stable security invoker set search_path = '' as $$
  select (select auth.jwt() ->> 'aal') = 'aal2' and exists (
    select 1 from public.studio_members m
    where m.user_id = (select auth.uid()) and m.enabled and (not owner_only or m.role = 'owner')
  )
$$;
revoke all on function studio_private.project_staff(boolean) from public, anon, authenticated;
grant execute on function studio_private.project_staff(boolean) to authenticated;

create policy studio_projects_read on public.studio_projects for select to authenticated
using ((select studio_private.project_staff()));
create policy studio_projects_create on public.studio_projects for insert to authenticated
with check ((select studio_private.project_staff()));
create policy studio_projects_edit on public.studio_projects for update to authenticated
using ((select studio_private.project_staff()) and signoff_status is distinct from 'signed')
with check ((select studio_private.project_staff()) and status in ('active', 'paused'));
create policy studio_project_activity_read on public.studio_project_activity for select to authenticated
using ((select studio_private.project_staff()));

-- Keep existing task grants and finance permissions. A linked project review
-- is always assigned to the supervisor and has one active review per project.
alter policy studio_tasks_create on public.studio_tasks
with check (
  (select auth.jwt() ->> 'aal') = 'aal2'
  and created_by = (select auth.uid())
  and exists (
    select 1 from public.studio_members m
    where m.user_id = (select auth.uid()) and m.enabled and (studio_tasks.agent <> 'oscar' or m.role = 'owner')
  )
  and (project_id is null or (agent = 'meredith' and exists (
    select 1 from public.studio_projects p where p.id = studio_tasks.project_id and p.signoff_status is distinct from 'signed'
  )))
);

-- Version every edit and record activity without trusting browser-supplied
-- timestamps or display names.
create function studio_private.log_project_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  actor_name text;
  summary text;
begin
  if (select auth.uid()) is null then
    actor_name := 'Studio Desk';
  elsif exists (select 1 from public.studio_members m where m.user_id = (select auth.uid()) and m.role = 'owner') then
    actor_name := 'Studio owner';
  else
    actor_name := 'Studio team';
  end if;

  new.version := old.version + 1;
  new.updated_at := now();
  summary := case
    when new.signoff_status = 'signed' and old.signoff_status is distinct from 'signed' then 'Recorded final sign-off.'
    when new.signoff_status = 'pending' and old.signoff_status is distinct from 'pending' then 'Requested final sign-off.'
    when new.current_stage <> old.current_stage or new.progress <> old.progress then 'Updated the design stage or progress.'
    when new.open_snags is distinct from old.open_snags then 'Updated the open snag count.'
    else 'Updated the project record.'
  end;
  insert into public.studio_project_activity(project_id, actor, text) values (new.id, actor_name, summary);
  return new;
end;
$$;
create trigger studio_project_updates before update on public.studio_projects
  for each row execute function studio_private.log_project_change();

create function studio_private.log_project_created()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.studio_project_activity(project_id, actor, text)
  values (new.id, 'Studio team', 'Created the project.');
  return new;
end;
$$;
create trigger studio_project_created after insert on public.studio_projects
  for each row execute function studio_private.log_project_created();
revoke all on function studio_private.log_project_change(), studio_private.log_project_created() from public, anon, authenticated;

create function studio_private.project_signoff(project uuid, action text, note text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(action = 'record'), false) then return false; end if;
  if action = 'request' then
    update public.studio_projects set signoff_status = 'pending', signoff_note = null
    where id = project and signoff_status is null and open_snags = 0 and (progress >= 60 or current_stage >= 4);
  elsif action = 'record' and nullif(btrim(note), '') is not null and char_length(note) <= 800 then
    update public.studio_projects set signoff_status = 'signed', signoff_note = btrim(note),
      status = 'completed', progress = 100, current_stage = 6
    where id = project and signoff_status = 'pending' and open_snags = 0;
  else
    return false;
  end if;
  return found;
end;
$$;
create function public.studio_project_signoff(project uuid, action text, note text)
returns boolean language sql security invoker set search_path = '' as $$
  select studio_private.project_signoff(project, action, note)
$$;

create function studio_private.apply_project_review(review uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  task public.studio_tasks;
  p public.studio_projects;
  fields jsonb;
  submitted_start date;
  submitted_target date;
begin
  if not coalesce(studio_private.project_staff(), false) then return false; end if;
  select * into task from public.studio_tasks where id = review and project_id is not null and status = 'review' for update;
  if not found or task.project_proposal is null or task.project_proposal = '{}'::jsonb then return false; end if;
  select * into p from public.studio_projects where id = task.project_id for update;
  if not found or p.version is distinct from task.project_version or p.signoff_status = 'signed' then return false; end if;

  fields := task.project_proposal;
  submitted_start := coalesce(p.start_date, (fields -> 'start_date' ->> 'value')::date);
  submitted_target := coalesce(p.target_date, (fields -> 'target_date' ->> 'value')::date);
  if submitted_start is not null and submitted_target is not null and submitted_target < submitted_start then
    return false;
  end if;
  update public.studio_projects set
    description = coalesce(p.description, fields -> 'description' ->> 'value'),
    location = coalesce(p.location, fields -> 'location' ->> 'value'),
    budget = coalesce(p.budget, fields -> 'budget' ->> 'value'),
    budget_label = coalesce(p.budget_label, fields -> 'budget_label' ->> 'value'),
    client_name = coalesce(p.client_name, fields -> 'client_name' ->> 'value'),
    client_company = coalesce(p.client_company, fields -> 'client_company' ->> 'value'),
    start_date = submitted_start, target_date = submitted_target,
    rooms = case when cardinality(p.rooms) = 0 and fields ? 'rooms'
      then array(select jsonb_array_elements_text(fields -> 'rooms' -> 'value')) else p.rooms end,
    team = case when cardinality(p.team) = 0 and fields ? 'team'
      then array(select jsonb_array_elements_text(fields -> 'team' -> 'value')) else p.team end
  where id = p.id;

  update public.studio_tasks set status = 'done', closed_by = (select auth.uid()), closed_at = now() where id = task.id;
  insert into public.studio_project_activity(project_id, actor, text)
  values (p.id, 'Meredith · Project Supervisor', 'Applied the reviewed details from the brief.');
  return true;
end;
$$;
create function public.studio_apply_project_review(review uuid)
returns boolean language sql security invoker set search_path = '' as $$
  select studio_private.apply_project_review(review)
$$;
revoke all on function studio_private.project_signoff(uuid, text, text), public.studio_project_signoff(uuid, text, text),
  studio_private.apply_project_review(uuid), public.studio_apply_project_review(uuid) from public, anon, authenticated;
grant execute on function studio_private.project_signoff(uuid, text, text), public.studio_project_signoff(uuid, text, text),
  studio_private.apply_project_review(uuid), public.studio_apply_project_review(uuid) to authenticated;
