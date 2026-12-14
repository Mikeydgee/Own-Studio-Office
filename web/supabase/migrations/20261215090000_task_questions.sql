-- A desk can pause its own task for a fact only Michael can supply. This is a
-- question, not a handoff: the task keeps its desk and its handoff chain, and
-- the one-open-handoff rule is untouched. One question can be open per task.
create table public.studio_task_questions (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.studio_tasks(id) on delete cascade,
  asked_by text not null check (asked_by in ('michael', 'pam', 'meredith', 'oscar', 'nick', 'iris', 'angela')),
  question text not null check (char_length(question) between 8 and 2000),
  status text not null default 'waiting' check (status in ('waiting', 'answered')),
  answer text check (answer is null or char_length(btrim(answer)) between 1 and 4000),
  asked_by_user uuid references auth.users(id) on delete set null,
  answered_by uuid references auth.users(id) on delete set null,
  asked_at timestamptz not null default now(),
  answered_at timestamptz,
  constraint studio_task_questions_answer_state check (
    (status = 'waiting' and answer is null and answered_at is null and answered_by is null)
    or (status = 'answered' and answer is not null and answered_at is not null)
  )
);

create unique index studio_task_questions_open on public.studio_task_questions (task_id)
  where status = 'waiting';
create index studio_task_questions_task on public.studio_task_questions (task_id, asked_at desc);
create index studio_task_questions_waiting on public.studio_task_questions (asked_at)
  where status = 'waiting';

alter table public.studio_task_questions enable row level security;
revoke all on public.studio_task_questions from public, anon, authenticated;
grant select on public.studio_task_questions to authenticated;
grant all on public.studio_task_questions to service_role;

create policy studio_task_questions_read on public.studio_task_questions for select to authenticated
using (
  (select auth.jwt() ->> 'aal') = 'aal2'
  and exists (
    select 1
    from public.studio_tasks t
    join public.studio_members m on m.user_id = (select auth.uid()) and m.enabled
    where t.id = studio_task_questions.task_id
      and (t.agent <> 'oscar' or m.role = 'owner')
      and (not t.owner_only or m.role = 'owner')
  )
);

-- A waiting question keeps the task at its desk. It cannot start, close or be
-- reassigned until Michael's answer is stored. The update is skipped, so the
-- existing review and modify RPCs still return false rather than throwing.
create function studio_private.guard_waiting_task_question()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (new.agent is distinct from old.agent or new.status is distinct from old.status)
    and (new.agent is distinct from old.agent or new.status in ('running', 'done'))
    and exists (
      select 1 from public.studio_task_questions q
      where q.task_id = new.id and q.status = 'waiting'
    ) then
    return null;
  end if;
  return new;
end;
$$;
revoke all on function studio_private.guard_waiting_task_question() from public, anon, authenticated;
create trigger studio_task_question_guard before update of status, agent on public.studio_tasks
  for each row execute function studio_private.guard_waiting_task_question();

create function studio_private.raise_task_question(target uuid, question text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  current_task public.studio_tasks;
  is_owner boolean;
  clean text := btrim(question);
  question_id uuid;
begin
  if studio_private.project_staff() is distinct from true then return null; end if;
  if clean is null or char_length(clean) not between 8 and 2000 then return null; end if;

  select * into current_task from public.studio_tasks where id = target for update;
  if not found then return null; end if;
  is_owner := studio_private.project_staff(true);
  -- The question is for Michael, so Michael cannot ask himself. A running or
  -- closed task has no desk waiting for facts.
  if current_task.agent = 'michael' or current_task.status in ('running', 'done') then return null; end if;
  if current_task.agent = 'oscar' and not is_owner then return null; end if;
  if current_task.owner_only and not is_owner then return null; end if;
  if exists (
    select 1 from public.studio_task_questions q
    where q.task_id = target and q.status = 'waiting'
  ) then return null; end if;

  insert into public.studio_task_questions (task_id, asked_by, question, asked_by_user)
  values (target, current_task.agent, clean, (select auth.uid()))
  returning id into question_id;

  -- A queued or failed task moves into review, so the worker cannot claim it
  -- while the desk is waiting. A review task already stays at the desk.
  if current_task.status in ('queued', 'failed') then
    update public.studio_tasks set status = 'review' where id = target;
  end if;

  insert into public.studio_events (task_id, actor, action, detail)
  values (target, (select auth.uid()), 'Question for Michael', left(clean, 500));
  return question_id;
exception when unique_violation then
  return null;
end;
$$;

create function studio_private.answer_task_question(target uuid, answer text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  current_question public.studio_task_questions;
  current_task public.studio_tasks;
  clean text := btrim(answer);
begin
  if studio_private.project_staff(true) is distinct from true then return false; end if;
  if clean is null or char_length(clean) not between 1 and 4000 then return false; end if;

  select * into current_question from public.studio_task_questions where id = target for update;
  if not found or current_question.status <> 'waiting' then return false; end if;
  select * into current_task from public.studio_tasks where id = current_question.task_id for update;
  if not found then return false; end if;

  update public.studio_task_questions
  set status = 'answered', answer = clean, answered_by = (select auth.uid()), answered_at = now()
  where id = target;

  -- The answer returns the task to the asking desk. A failed task becomes
  -- review so the desk can continue; the task was already put in review when
  -- the question was raised.
  if current_task.status = 'failed' then
    update public.studio_tasks set status = 'review' where id = current_task.id;
  end if;

  insert into public.studio_events (task_id, actor, action, detail)
  values (current_task.id, (select auth.uid()), 'Answer from Michael', left(clean, 500));
  return true;
end;
$$;

create function public.studio_raise_task_question(task uuid, question text)
returns uuid language sql security invoker set search_path = '' as $$
  select studio_private.raise_task_question(task, question)
$$;
create function public.studio_answer_task_question(question uuid, answer text)
returns boolean language sql security invoker set search_path = '' as $$
  select studio_private.answer_task_question(question, answer)
$$;

revoke all on function studio_private.raise_task_question(uuid, text), public.studio_raise_task_question(uuid, text),
  studio_private.answer_task_question(uuid, text), public.studio_answer_task_question(uuid, text)
  from public, anon, authenticated;
grant execute on function studio_private.raise_task_question(uuid, text), public.studio_raise_task_question(uuid, text),
  studio_private.answer_task_question(uuid, text), public.studio_answer_task_question(uuid, text)
  to authenticated;
