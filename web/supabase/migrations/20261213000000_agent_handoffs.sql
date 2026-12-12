-- Agent handoffs are persisted conversations between the Desk roles. Every
-- handoff creates one queued task for the receiving agent, carries a small
-- JSON payload and keeps its chain across multiple hops. Michael is the
-- default route. A direct handoff between two other agents needs a recorded
-- exception reason in both the app and the database.

alter table public.studio_tasks add column owner_only boolean not null default false;

-- A handoff from Finance can route through Michael without exposing the work to
-- staff. Existing task visibility and finance ownership stay unchanged.
drop policy studio_tasks_read on public.studio_tasks;
create policy studio_tasks_read on public.studio_tasks for select to authenticated
using (
  (select auth.jwt() ->> 'aal') = 'aal2'
  and exists (
    select 1 from public.studio_members m
    where m.user_id = (select auth.uid()) and m.enabled
      and (studio_tasks.agent <> 'oscar' or m.role = 'owner')
      and (not studio_tasks.owner_only or m.role = 'owner')
  )
);

create table public.studio_handoffs (
  id uuid primary key default gen_random_uuid(),
  chain_id uuid not null,
  parent_id uuid references public.studio_handoffs(id) on delete set null,
  source_task_id uuid references public.studio_tasks(id) on delete cascade,
  task_id uuid references public.studio_tasks(id) on delete cascade,
  hop smallint not null default 1 check (hop between 1 and 8),
  from_agent text not null check (from_agent in ('michael', 'pam', 'meredith', 'oscar', 'nick', 'iris', 'angela')),
  to_agent text not null check (to_agent in ('michael', 'pam', 'meredith', 'oscar', 'nick', 'iris', 'angela')),
  subject text not null check (char_length(btrim(subject)) between 1 and 160),
  message text not null check (char_length(message) between 1 and 8000),
  payload jsonb not null default '{}'::jsonb
    check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) <= 12000),
  exception_reason text check (exception_reason is null or char_length(btrim(exception_reason)) between 8 and 400),
  sensitive boolean not null default false,
  status text not null default 'queued' check (status in ('queued', 'accepted', 'completed')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  completed_at timestamptz,
  constraint studio_handoffs_route_reason check (
    to_agent = 'michael' or from_agent = 'michael'
    or (exception_reason is not null and char_length(btrim(exception_reason)) >= 8)
  ),
  constraint studio_handoffs_different_agent check (from_agent <> to_agent)
);

create index studio_handoffs_chain on public.studio_handoffs (chain_id, hop);
create index studio_handoffs_source on public.studio_handoffs (source_task_id);
create index studio_handoffs_task on public.studio_handoffs (task_id);
create unique index studio_handoffs_open_source on public.studio_handoffs (source_task_id)
  where source_task_id is not null and status in ('queued', 'accepted');

alter table public.studio_handoffs enable row level security;
revoke all on public.studio_handoffs from public, anon, authenticated;
grant select on public.studio_handoffs to authenticated;
grant all on public.studio_handoffs to service_role;

-- Finance stays owner-only. A staff member sees a handoff unless it involves Oscar.
create policy studio_handoffs_read on public.studio_handoffs for select to authenticated
using (
  (select auth.jwt() ->> 'aal') = 'aal2'
  and exists (
    select 1 from public.studio_members m
    where m.user_id = (select auth.uid()) and m.enabled
      and (
        (not studio_handoffs.sensitive
          and studio_handoffs.from_agent <> 'oscar' and studio_handoffs.to_agent <> 'oscar')
        or m.role = 'owner'
      )
  )
);

-- One function creates the handoff and the receiving task in the same
-- transaction. Only the two validated wrappers below may call it.
create function studio_private.create_handoff(
  source uuid, recipient text, subject text, message text, payload jsonb,
  reason text, actor uuid, allow_finance boolean
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  source_task public.studio_tasks%rowtype;
  parent_handoff public.studio_handoffs%rowtype;
  new_task uuid;
  new_handoff uuid := gen_random_uuid();
  new_chain uuid;
  next_hop integer := 1;
  clean_subject text := btrim(subject);
  clean_message text := btrim(message);
  clean_reason text := nullif(btrim(reason), '');
  sensitive boolean;
begin
  select * into source_task from public.studio_tasks where id = source for update;
  if not found then return null; end if;
  if source_task.status = 'running' then return null; end if;
  if source_task.owner_only and not allow_finance then return null; end if;
  if recipient is null or recipient not in ('michael', 'pam', 'meredith', 'oscar', 'nick', 'iris', 'angela') then return null; end if;
  if recipient = source_task.agent then return null; end if;
  if not allow_finance and (source_task.agent = 'oscar' or recipient = 'oscar') then return null; end if;
  if clean_subject is null or char_length(clean_subject) not between 1 and 160 then return null; end if;
  if clean_subject ~ '[[:cntrl:]]' then return null; end if;
  if clean_message is null or char_length(clean_message) not between 1 and 8000 then return null; end if;
  if payload is null or jsonb_typeof(payload) <> 'object' or pg_column_size(payload) > 12000 then return null; end if;
  if clean_reason is not null and char_length(clean_reason) not between 8 and 400 then return null; end if;
  if clean_reason is not null and clean_reason ~ '[[:cntrl:]]' then return null; end if;
  if recipient <> 'michael' and source_task.agent <> 'michael' and clean_reason is null then return null; end if;
  if exists (
    select 1 from public.studio_handoffs h
    where h.source_task_id = source and h.status in ('queued', 'accepted')
  ) then return null; end if;
  select * into parent_handoff from public.studio_handoffs h
    where h.task_id = source or h.source_task_id = source
    order by h.hop desc, h.created_at desc limit 1;
  if found then
    next_hop := parent_handoff.hop + 1;
    if next_hop > 8 then return null; end if;
    new_chain := parent_handoff.chain_id;
  else
    new_chain := new_handoff;
  end if;
  sensitive := source_task.owner_only or source_task.agent = 'oscar' or recipient = 'oscar'
    or (found and parent_handoff.sensitive);

  insert into public.studio_handoffs
    (id, chain_id, parent_id, source_task_id, hop, from_agent, to_agent, subject, message,
     payload, exception_reason, sensitive, status, created_by)
  values
    (new_handoff, new_chain, case when found then parent_handoff.id else null end, source, next_hop,
     source_task.agent, recipient, clean_subject, clean_message, payload, clean_reason, sensitive, 'queued', actor);

  insert into public.studio_tasks (title, detail, lane, agent, source_ref, created_by, owner_only)
  values (
    clean_subject,
    left(
      'Handoff from ' || initcap(source_task.agent) || ' to ' || initcap(recipient) || '.' ||
      E'\n\n' || clean_message ||
      E'\n\nShared data:\n' || payload::text ||
      E'\n\nSource task: ' || source_task.title ||
      case when nullif(source_task.result, '') is not null
        then E'\n\nSource result:\n' || source_task.result else '' end,
      8000
    ),
    source_task.lane, recipient, 'handoff', actor, sensitive
  ) returning id into new_task;

  update public.studio_handoffs set task_id = new_task where id = new_handoff;
  insert into public.studio_events (task_id, actor, action, detail)
  values
    (source, actor, 'Handoff sent', case when sensitive then '' else recipient || ' · ' || clean_subject end),
    (new_task, actor, 'Handoff received', case when sensitive then '' else source_task.agent || ' · ' || clean_subject end);
  return new_task;
end;
$$;
revoke all on function studio_private.create_handoff(uuid, text, text, text, jsonb, text, uuid, boolean)
  from public, anon, authenticated, service_role;

-- A signed-in member can send from the current task's agent. The source task
-- supplies the sender identity, so a browser cannot impersonate another agent.
create function public.studio_send_handoff(
  source uuid, recipient text, subject text, message text, payload jsonb, reason text default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  member_role text;
begin
  if (select auth.uid()) is null or (select auth.jwt() ->> 'aal') is distinct from 'aal2' then return null; end if;
  select m.role into member_role from public.studio_members m
    where m.user_id = (select auth.uid()) and m.enabled;
  if member_role is null or member_role not in ('owner', 'staff') then return null; end if;
  return studio_private.create_handoff(
    source, recipient, subject, message, payload, reason,
    (select auth.uid()), member_role = 'owner'
  );
end;
$$;

-- The drafting worker may create the next hop after it saves a valid draft.
-- It must present the live claim token, so a stale worker cannot route work.
create function public.studio_worker_handoff(
  source uuid, claim uuid, recipient text, subject text, message text, payload jsonb, reason text default null
) returns uuid language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.studio_tasks t
    where t.id = source and t.status in ('running', 'review') and t.claim_token = claim
  ) then return null; end if;
  return studio_private.create_handoff(
    source, recipient, subject, message, payload, reason, null, false
  );
end;
$$;

revoke all on function public.studio_send_handoff(uuid, text, text, text, jsonb, text),
  public.studio_worker_handoff(uuid, uuid, text, text, text, jsonb, text)
  from public, anon, authenticated, service_role;
grant execute on function public.studio_send_handoff(uuid, text, text, text, jsonb, text) to authenticated;
grant execute on function public.studio_worker_handoff(uuid, uuid, text, text, text, jsonb, text) to service_role;

-- Reading a task shows its whole chain. The row policy above still applies.
create function public.studio_task_handoffs(target uuid)
returns setof public.studio_handoffs language sql stable security invoker set search_path = '' as $$
  with direct as (
    select chain_id from public.studio_handoffs h
    where h.task_id = target or h.source_task_id = target
  )
  select h.* from public.studio_handoffs h
  where h.chain_id in (select chain_id from direct)
  order by h.hop, h.created_at;
$$;
revoke all on function public.studio_task_handoffs(uuid) from public, anon, authenticated;
grant execute on function public.studio_task_handoffs(uuid) to authenticated;

-- The receiving task drives the visible handoff state.
create function studio_private.track_handoff_task()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'running' then
    update public.studio_handoffs h
    set status = 'accepted', accepted_at = coalesce(h.accepted_at, now())
    where h.task_id = new.id and h.status = 'queued';
  elsif new.status = 'done' then
    update public.studio_handoffs h
    set status = 'completed', accepted_at = coalesce(h.accepted_at, now()), completed_at = now()
    where h.task_id = new.id and h.status <> 'completed';
  end if;
  return new;
end;
$$;
revoke all on function studio_private.track_handoff_task() from public, anon, authenticated;
create trigger studio_handoff_task_status after update of status on public.studio_tasks
  for each row execute function studio_private.track_handoff_task();

-- A staff member cannot act on an owner-only finance handoff even if they
-- learn its task id. The ordinary review and edit paths keep the same rule.
create or replace function studio_private.review_task(task uuid, transition text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    return false;
  end if;

  update public.studio_tasks t
  set status = case transition when 'close' then 'done' when 'draft' then 'queued' else 'review' end,
      closed_by = case when transition = 'close' then (select auth.uid()) else null end,
      closed_at = case when transition = 'close' then now() else null end
  where t.id = task
    and (
      (transition = 'close' and t.status = 'review'
        and not exists (select 1 from public.studio_outbox o where o.task_id = t.id and o.status in ('queued', 'sending')))
      or (transition = 'manual' and t.status in ('queued', 'failed'))
      or (transition = 'draft' and t.status = 'review' and t.result is null and t.source_event is not null
        and t.attempts < 3 and not exists (select 1 from public.studio_outbox o where o.task_id = t.id))
    )
    and exists (
      select 1 from public.studio_members m
      where m.user_id = (select auth.uid()) and m.enabled
        and (t.agent <> 'oscar' or m.role = 'owner')
        and (not t.owner_only or m.role = 'owner')
    );
  return found;
end;
$$;

create or replace function studio_private.modify_task(task uuid, operation text, changes jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  current_task public.studio_tasks;
  is_owner boolean;
  assignee text := changes->>'agent';
begin
  if studio_private.project_staff() is distinct from true then return false; end if;
  is_owner := studio_private.project_staff(true);
  select * into current_task from public.studio_tasks where id = task for update;
  if not found or (current_task.agent = 'oscar' and not is_owner) or (current_task.owner_only and not is_owner)
    or current_task.status = 'running' or current_task.project_id is not null then
    return false;
  end if;
  if exists (select 1 from public.studio_outbox where task_id = task and status in ('queued', 'sending')) then return false; end if;
  if operation = 'reopen' and current_task.status = 'done' and char_length(trim(changes->>'reason')) between 1 and 400 then
    update public.studio_tasks set status='review', closed_by=null, closed_at=null, reopen_reason=trim(changes->>'reason') where id=task;
  elsif current_task.status = 'done' then
    return false;
  elsif operation = 'reschedule' and ((changes->>'due') is null or (changes->>'due')::timestamptz > now()) then
    update public.studio_tasks set due_at=(changes->>'due')::timestamptz where id=task;
  elsif operation = 'edit' and char_length(trim(changes->>'title')) between 1 and 160 and char_length(trim(changes->>'detail')) between 1 and 8000 then
    update public.studio_tasks set title=trim(changes->>'title'), detail=trim(changes->>'detail'), result=null, draft_sections=null where id=task;
  elsif operation = 'assign' and assignee in ('michael', 'pam', 'meredith', 'oscar', 'nick', 'iris', 'angela')
        and (is_owner or assignee <> 'oscar') and assignee <> current_task.agent then
    update public.studio_tasks set agent=assignee, result=null, draft_sections=null where id=task;
  else
    return false;
  end if;
  return found;
exception when invalid_datetime_format or datetime_field_overflow then
  return false;
end;
$$;

create or replace function public.studio_queue_document_task(source uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  created uuid;
  member_role text;
  source_task public.studio_tasks%rowtype;
begin
  if (select auth.uid()) is null or (select auth.jwt() ->> 'aal') is distinct from 'aal2' then return null; end if;
  select m.role into member_role from public.studio_members m
    where m.user_id = (select auth.uid()) and m.enabled;
  if member_role is null or member_role not in ('owner', 'staff') then return null; end if;
  select t.* into source_task from public.studio_tasks t
    where t.id = source and t.status in ('review', 'done')
      and (t.agent <> 'oscar' or member_role = 'owner')
      and (not t.owner_only or member_role = 'owner');
  if not found then return null; end if;
  insert into public.studio_tasks (title, detail, lane, agent, source_ref, created_by, owner_only)
  values (
    left('Document the decision: ' || source_task.title, 160),
    left('Source task ' || source_task.id || E'\n\nResult:\n' || coalesce(source_task.result, source_task.detail), 8000),
    'Studio', 'iris', 'knowledge', (select auth.uid()), source_task.owner_only
  ) returning id into created;
  return created;
end;
$$;
