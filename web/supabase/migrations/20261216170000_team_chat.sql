-- The Team room and task threads. Every agent-to-agent step, owner order,
-- question, decision note and status change is copied here so the owner can
-- follow the work live and trace any result back to the chain of decisions.
-- Rows are append-only and only the owner can read the table from the app.

alter table public.studio_tasks add column if not exists team_thread uuid;

create table public.studio_team_messages (
  id uuid primary key default gen_random_uuid(),
  task_id uuid,
  thread_id uuid not null,
  kind text not null check (kind in ('order', 'request', 'reply', 'handoff', 'status', 'decision', 'question', 'answer')),
  from_actor text not null check (from_actor in ('owner', 'michael', 'pam', 'meredith', 'oscar', 'nick', 'iris', 'angela', 'system')),
  to_actor text check (to_actor in ('all', 'michael', 'pam', 'meredith', 'oscar', 'nick', 'iris', 'angela')),
  subject text check (subject is null or char_length(btrim(subject)) between 1 and 160),
  body text not null check (char_length(btrim(body)) between 1 and 8000),
  facts jsonb not null default '{}'::jsonb
    check (jsonb_typeof(facts) = 'object' and pg_column_size(facts) <= 12000),
  source text not null default 'owner' check (source in ('owner', 'worker', 'handoff', 'task', 'question')),
  source_id uuid,
  created_at timestamptz not null default now(),
  constraint studio_team_messages_owner_source check ((from_actor = 'owner') = (source = 'owner'))
);

create index studio_team_messages_recent on public.studio_team_messages (created_at desc, id desc);
create index studio_team_messages_thread on public.studio_team_messages (thread_id, created_at, id);
create index studio_team_messages_task on public.studio_team_messages (task_id);
create unique index studio_team_messages_source on public.studio_team_messages (source, source_id, kind)
  where source_id is not null and source in ('handoff', 'worker', 'question', 'owner');

alter table public.studio_team_messages enable row level security;
revoke all on public.studio_team_messages from public, anon, authenticated;
grant select on public.studio_team_messages to authenticated;
grant all on public.studio_team_messages to service_role;

create policy studio_team_messages_owner_read on public.studio_team_messages for select to authenticated
using (
  (select auth.jwt() ->> 'aal') = 'aal2'
  and exists (
    select 1 from public.studio_members m
    where m.user_id = (select auth.uid()) and m.enabled and m.role = 'owner'
  )
);

-- History stays as written. Agents and people cannot edit or remove a row.
create function studio_private.team_messages_append_only()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  raise exception 'Team messages cannot be changed';
end;
$$;
revoke all on function studio_private.team_messages_append_only() from public, anon, authenticated;
create trigger studio_team_messages_no_change before update or delete on public.studio_team_messages
  for each row execute function studio_private.team_messages_append_only();

-- One read mark per owner, so the menu and the room can show what is new.
create table public.studio_team_reads (
  user_id uuid primary key references auth.users(id) on delete cascade,
  last_read_at timestamptz not null default now()
);
alter table public.studio_team_reads enable row level security;
revoke all on public.studio_team_reads from public, anon, authenticated;
grant select on public.studio_team_reads to authenticated;
grant all on public.studio_team_reads to service_role;
create policy studio_team_reads_owner on public.studio_team_reads for select to authenticated
using (
  (select auth.jwt() ->> 'aal') = 'aal2'
  and user_id = (select auth.uid())
  and exists (
    select 1 from public.studio_members m
    where m.user_id = (select auth.uid()) and m.enabled and m.role = 'owner'
  )
);

-- A thread is a whole handoff chain, or one task that never handed work on.
-- An owner follow-up task joins the thread it replies to through team_thread.
create function studio_private.team_thread_for(p_task uuid)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare
  own uuid;
  chain uuid;
  root_task uuid;
  root_thread uuid;
begin
  select coalesce(t.team_thread, t.id) into own from public.studio_tasks t where t.id = p_task;
  select h.chain_id into chain from public.studio_handoffs h
    where h.task_id = p_task or h.source_task_id = p_task
    order by h.hop desc, h.created_at desc limit 1;
  if chain is not null then
    select coalesce(h.source_task_id, h.task_id) into root_task from public.studio_handoffs h
      where h.chain_id = chain order by h.hop asc, h.created_at asc limit 1;
    if root_task is not null then
      select coalesce(t.team_thread, t.id) into root_thread from public.studio_tasks t where t.id = root_task;
    end if;
  end if;
  return coalesce(root_thread, own, p_task);
end;
$$;
revoke all on function studio_private.team_thread_for(uuid) from public, anon, authenticated;

create function public.studio_team_thread(target uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select studio_private.team_thread_for(target);
$$;
revoke all on function public.studio_team_thread(uuid) from public, anon, authenticated;
grant execute on function public.studio_team_thread(uuid) to service_role;

-- Copy every handoff and each status change it goes through.
create function studio_private.copy_handoff_to_team()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  note text;
begin
  if tg_op = 'INSERT' then
    insert into public.studio_team_messages
      (task_id, thread_id, kind, from_actor, to_actor, subject, body, facts, source, source_id, created_at)
    values (
      coalesce(new.source_task_id, new.task_id),
      studio_private.team_thread_for(coalesce(new.source_task_id, new.task_id)),
      'handoff', new.from_agent, new.to_agent, new.subject, btrim(new.message),
      coalesce(new.payload, '{}'::jsonb), 'handoff', new.id, new.created_at
    )
    on conflict (source, source_id, kind)
      where source_id is not null and source in ('handoff', 'worker', 'question', 'owner') do nothing;
    return new;
  end if;
  if new.status is distinct from old.status then
    note := case new.status
      when 'accepted' then 'Picked up the handoff.'
      when 'completed' then 'Finished the handoff.'
      else 'Handoff is back in the queue.'
    end;
    insert into public.studio_team_messages
      (task_id, thread_id, kind, from_actor, to_actor, subject, body, facts, source, source_id)
    values (
      coalesce(new.task_id, new.source_task_id),
      studio_private.team_thread_for(coalesce(new.source_task_id, new.task_id)),
      'status', new.to_agent, new.from_agent, new.subject, note, '{}'::jsonb, 'handoff', new.id
    )
    on conflict (source, source_id, kind)
      where source_id is not null and source in ('handoff', 'worker', 'question', 'owner') do nothing;
  end if;
  return new;
end;
$$;
revoke all on function studio_private.copy_handoff_to_team() from public, anon, authenticated;
create trigger studio_handoffs_team_copy after insert or update of status on public.studio_handoffs
  for each row execute function studio_private.copy_handoff_to_team();

-- Copy task status moves so a thread shows when an agent started, finished,
-- needs review, or failed.
create function studio_private.copy_task_status_to_team()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  note text;
begin
  if new.status is distinct from old.status then
    note := case new.status
      when 'running' then 'Started work.'
      when 'review' then 'Finished this step. It is ready for review.'
      when 'done' then 'Closed this step.'
      when 'failed' then 'This step failed and needs a check.'
      else 'Back in the queue.'
    end;
    insert into public.studio_team_messages
      (task_id, thread_id, kind, from_actor, to_actor, subject, body, facts, source, source_id)
    values (
      new.id, studio_private.team_thread_for(new.id), 'status', new.agent, null, new.title,
      note, jsonb_build_object('status', new.status), 'task', new.id
    );
  end if;
  return new;
end;
$$;
revoke all on function studio_private.copy_task_status_to_team() from public, anon, authenticated;
create trigger studio_tasks_team_status after update of status on public.studio_tasks
  for each row execute function studio_private.copy_task_status_to_team();

-- A question pauses work for John. The question and its answer stay in the
-- same task thread.
create function studio_private.copy_task_question_to_team()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  title text;
begin
  select t.title into title from public.studio_tasks t where t.id = new.task_id;
  if tg_op = 'INSERT' then
    insert into public.studio_team_messages
      (task_id, thread_id, kind, from_actor, to_actor, subject, body, facts, source, source_id, created_at)
    values (
      new.task_id, studio_private.team_thread_for(new.task_id), 'question', new.asked_by, 'michael',
      coalesce(title, 'Task question'), btrim(new.question), '{}'::jsonb, 'question', new.id, new.asked_at
    )
    on conflict (source, source_id, kind)
      where source_id is not null and source in ('handoff', 'worker', 'question', 'owner') do nothing;
    return new;
  end if;
  if old.status = 'waiting' and new.status = 'answered' and new.answer is not null then
    insert into public.studio_team_messages
      (task_id, thread_id, kind, from_actor, to_actor, subject, body, facts, source, source_id, created_at)
    values (
      new.task_id, studio_private.team_thread_for(new.task_id), 'answer', 'michael', new.asked_by,
      coalesce(title, 'Task answer'), btrim(new.answer), '{}'::jsonb, 'question', new.id, coalesce(new.answered_at, now())
    )
    on conflict (source, source_id, kind)
      where source_id is not null and source in ('handoff', 'worker', 'question', 'owner') do nothing;
  end if;
  return new;
end;
$$;
revoke all on function studio_private.copy_task_question_to_team() from public, anon, authenticated;
create trigger studio_task_questions_team_copy after insert or update of status on public.studio_task_questions
  for each row execute function studio_private.copy_task_question_to_team();

-- The menu badge counts new team messages for the owner only. Keep the
-- waiting-count logic from 20261214093000 and add the team key.
create or replace function public.studio_nav_counts()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare counts jsonb;
begin
  if (select auth.uid()) is null
    or (select auth.jwt() ->> 'aal') is distinct from 'aal2'
    or not exists (
      select 1 from public.studio_members m
      where m.user_id = (select auth.uid()) and m.enabled
    ) then return '{}'::jsonb; end if;

  select jsonb_build_object(
    'today', (
      (w->>'review_tasks')::int + (w->>'documents')::int + (w->>'templates')::int
      + (w->>'questions')::int + (w->>'followups')::int
    ),
    'office', (select count(*) from public.studio_tasks where status <> 'done'),
    'handoffs', (select count(*) from public.studio_handoffs where status in ('queued', 'accepted')),
    'team', case when exists (
        select 1 from public.studio_members m
        where m.user_id = (select auth.uid()) and m.enabled and m.role = 'owner'
      ) then (
        select count(*) from public.studio_team_messages tm
        where tm.from_actor <> 'owner'
          and tm.created_at > coalesce(
            (select r.last_read_at from public.studio_team_reads r where r.user_id = (select auth.uid())),
            'epoch'::timestamptz
          )
      ) else 0 end,
    'enquiries', (select count(*) from public.studio_enquiry_feed f
      where lower(btrim(f.status)) = 'new'
        and not exists (
          select 1 from public.studio_enquiries e
          where e.enquiry_id = f.id and e.status <> 'new'
        )),
    'questions', (w->>'questions')::int,
    'follow-ups', (w->>'followups')::int,
    'projects', (select count(*) from public.studio_project_decisions where status = 'open'),
    'bookings', (select count(*) from public.studio_bookings where status = 'pending' and starts_at >= now()),
    'sourcing', (select count(*) from public.studio_sourcing_items where status = 'proposed'),
    'growth', (select count(*) from public.studio_opportunities
      where stage in ('new', 'scoping', 'proposal') and next_on is not null
        and next_on <= (now() at time zone 'Europe/London')::date),
    'knowledge', (w->>'documents')::int,
    'templates', (w->>'templates')::int,
    'own-site', (select count(*) from public.studio_site_suggestions where state in ('new', 'held'))
  ) into counts
  from public.studio_waiting_counts() w;
  return counts;
end;
$$;

revoke all on function public.studio_nav_counts() from public, anon, authenticated;
grant execute on function public.studio_nav_counts() to authenticated;
