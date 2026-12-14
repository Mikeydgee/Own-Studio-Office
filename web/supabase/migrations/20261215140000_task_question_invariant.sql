-- A waiting question must stop every way a task can move, not only the two the
-- first guard covered. A draft could still send the task back to the queue, and
-- the mail and documentation paths never checked at all.

create or replace function studio_private.guard_waiting_task_question()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (new.agent is distinct from old.agent or new.status is distinct from old.status)
    and exists (
      select 1 from public.studio_task_questions q
      where q.task_id = new.id and q.status = 'waiting'
    ) then
    return null;
  end if;
  return new;
end;
$$;

-- The task moves to review before the question exists, so the stricter guard
-- allows the one update this function needs. A queued or failed task must not
-- stay claimable while the desk waits for Michael.
create or replace function studio_private.raise_task_question(target uuid, question text)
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

  if current_task.status in ('queued', 'failed') then
    update public.studio_tasks set status = 'review' where id = target;
  end if;

  insert into public.studio_task_questions (task_id, asked_by, question, asked_by_user)
  values (target, current_task.agent, clean, (select auth.uid()))
  returning id into question_id;

  insert into public.studio_events (task_id, actor, action, detail)
  values (target, (select auth.uid()), 'Question for Michael', left(clean, 500));
  return question_id;
exception when unique_violation then
  return null;
end;
$$;

-- Documentation work starts a new task from a finished one. It must not start
-- while the source task is still waiting on Michael.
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
      and (not t.owner_only or member_role = 'owner')
      and not exists (
        select 1 from public.studio_task_questions q
        where q.task_id = source and q.status = 'waiting'
      );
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

-- Every waiting question with its task, so a page that reads only the newest
-- hundred tasks cannot hide an older one from the owner.
create function public.studio_waiting_task_questions()
returns table (
  id uuid, task_id uuid, asked_by text, question text, status text,
  answer text, asked_at timestamptz, answered_at timestamptz,
  task_title text, task_agent text, task_status text
) language sql stable security definer set search_path = '' as $$
  with me as (
    select m.role from public.studio_members m
    where m.user_id = (select auth.uid()) and m.enabled
  )
  select q.id, q.task_id, q.asked_by, q.question, q.status, q.answer,
    q.asked_at, q.answered_at, t.title, t.agent, t.status
  from public.studio_task_questions q
  join public.studio_tasks t on t.id = q.task_id
  cross join me
  where q.status = 'waiting'
    and (select auth.uid()) is not null
    and (select auth.jwt() ->> 'aal') = 'aal2'
    and (t.agent <> 'oscar' or me.role = 'owner')
    and (not t.owner_only or me.role = 'owner')
  order by q.asked_at
$$;

revoke all on function public.studio_waiting_task_questions() from public, anon, authenticated;
grant execute on function public.studio_waiting_task_questions() to authenticated;

notify pgrst, 'reload schema';
