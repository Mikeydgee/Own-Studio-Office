create table public.studio_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'staff')),
  enabled boolean not null default true
);

create table public.studio_tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 160),
  detail text not null check (char_length(detail) between 1 and 8000),
  lane text not null check (lane in ('eDesign', 'Home', 'Commercial', 'Studio')),
  agent text not null check (agent in ('michael', 'pam', 'meredith', 'oscar', 'nick')),
  status text not null default 'queued' check (status in ('queued', 'running', 'review', 'done', 'failed')),
  due_at timestamptz,
  result text check (char_length(result) <= 12000),
  source_ref text check (char_length(source_ref) <= 200),
  source_email text check (char_length(source_email) <= 254),
  source_event text unique,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  closed_by uuid references auth.users(id) on delete set null,
  closed_at timestamptz,
  attempts integer not null default 0,
  claim_token uuid,
  claimed_at timestamptz
);

create table public.studio_outbox (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null unique references public.studio_tasks(id) on delete restrict,
  recipient text not null check (char_length(recipient) between 3 and 254 and recipient ~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$'),
  subject text not null check (char_length(subject) between 1 and 160 and subject !~ '[[:cntrl:]]'),
  body text not null check (char_length(body) between 1 and 10000),
  approved_by uuid default auth.uid() references auth.users(id) on delete set null,
  approved_at timestamptz not null default now(),
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'attention')),
  claim_token uuid,
  claimed_at timestamptz,
  attempts integer not null default 0,
  provider_id text,
  sent_at timestamptz
);

create index studio_tasks_work_idx on public.studio_tasks (status, created_at);
create index studio_outbox_work_idx on public.studio_outbox (status, approved_at);

alter table public.studio_members enable row level security;
alter table public.studio_tasks enable row level security;
alter table public.studio_outbox enable row level security;

-- Revoke implicit grants on projects that still expose new tables by default.
revoke all on public.studio_members, public.studio_tasks, public.studio_outbox from public, anon, authenticated;
grant select on public.studio_members to authenticated;
grant select on public.studio_tasks, public.studio_outbox to authenticated;
grant insert (title, detail, lane, agent, due_at, source_ref) on public.studio_tasks to authenticated;
grant insert (task_id, recipient, subject, body) on public.studio_outbox to authenticated;
grant all on public.studio_members, public.studio_tasks, public.studio_outbox to service_role;

create policy studio_members_self on public.studio_members for select to authenticated
using (user_id = (select auth.uid()) and enabled);

create policy studio_tasks_read on public.studio_tasks for select to authenticated
using (
  (select auth.jwt() ->> 'aal') = 'aal2'
  and exists (
    select 1 from public.studio_members m
    where m.user_id = (select auth.uid()) and m.enabled and (studio_tasks.agent <> 'oscar' or m.role = 'owner')
  )
);

create policy studio_tasks_create on public.studio_tasks for insert to authenticated
with check (
  (select auth.jwt() ->> 'aal') = 'aal2'
  and created_by = (select auth.uid())
  and exists (
    select 1 from public.studio_members m
    where m.user_id = (select auth.uid()) and m.enabled and (studio_tasks.agent <> 'oscar' or m.role = 'owner')
  )
);

create policy studio_outbox_read on public.studio_outbox for select to authenticated
using (
  (select auth.jwt() ->> 'aal') = 'aal2'
  and exists (
    select 1 from public.studio_members m where m.user_id = (select auth.uid()) and m.enabled and m.role = 'owner'
  )
);

create policy studio_outbox_approve on public.studio_outbox for insert to authenticated
with check (
  (select auth.jwt() ->> 'aal') = 'aal2'
  and approved_by = (select auth.uid())
  and exists (
    select 1 from public.studio_members m where m.user_id = (select auth.uid()) and m.enabled and m.role = 'owner'
  )
  and exists (
    select 1 from public.studio_tasks t where t.id = task_id and t.status = 'review'
  )
);

-- Claims are leased and fenced by an attempt token, so a stale worker cannot
-- overwrite a newer result. Browser roles cannot invoke either worker entry point.
create function public.studio_claim_task()
returns setof public.studio_tasks language plpgsql security invoker set search_path = '' as $$
begin
  update public.studio_tasks set status = 'failed', claim_token = null
  where status = 'running' and claimed_at < now() - interval '4 minutes' and attempts >= 3;

  return query with next_task as (
    select id from public.studio_tasks
    where attempts < 3 and (
      status = 'queued' or (status = 'running' and claimed_at < now() - interval '4 minutes')
    )
    order by created_at limit 1 for update skip locked
  )
  update public.studio_tasks t
  set status = 'running', attempts = t.attempts + 1, claimed_at = now(), claim_token = gen_random_uuid()
  from next_task where t.id = next_task.id returning t.*;
end;
$$;

-- Resend retains idempotency keys for 24 hours. Stop retrying before that
-- window closes, including when the app lost the response to a successful send.
create function public.studio_claim_mail()
returns setof public.studio_outbox language plpgsql security invoker set search_path = '' as $$
begin
  update public.studio_outbox o set status = 'attention', claim_token = null
  where (status = 'queued' or (status = 'sending' and claimed_at < now() - interval '4 minutes'))
    and (approved_at < now() - interval '20 hours' or attempts >= 5
      or not exists (select 1 from public.studio_members m where m.user_id = o.approved_by and m.enabled and m.role = 'owner'));

  return query with next_mail as (
    select id from public.studio_outbox o
    where attempts < 5 and approved_at >= now() - interval '20 hours'
      and (status = 'queued' or (status = 'sending' and claimed_at < now() - interval '4 minutes'))
      and exists (select 1 from public.studio_members m where m.user_id = o.approved_by and m.enabled and m.role = 'owner')
    order by approved_at limit 1 for update skip locked
  )
  update public.studio_outbox o
  set status = 'sending', attempts = o.attempts + 1, claimed_at = now(), claim_token = gen_random_uuid()
  from next_mail where o.id = next_mail.id returning o.*;
end;
$$;

revoke all on function public.studio_claim_task(), public.studio_claim_mail() from public, anon, authenticated;
grant execute on function public.studio_claim_task(), public.studio_claim_mail() to service_role;

-- Explicit human review when the AI provider is disabled, and closure after
-- review. Only the state and actor are writable by this authenticated RPC.
create schema if not exists studio_private;
revoke all on schema studio_private from public, anon;
grant usage on schema studio_private to authenticated;

create function studio_private.review_task(task uuid, transition text)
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
      where m.user_id = (select auth.uid()) and m.enabled and (t.agent <> 'oscar' or m.role = 'owner')
    );
  return found;
end;
$$;

create function public.studio_review_task(task uuid, transition text)
returns boolean language sql security invoker set search_path = '' as $$
  select studio_private.review_task(task, transition);
$$;
revoke all on function studio_private.review_task(uuid, text), public.studio_review_task(uuid, text)
  from public, anon, authenticated;
grant execute on function studio_private.review_task(uuid, text), public.studio_review_task(uuid, text)
  to authenticated;
