-- A reassigned task starts a fresh draft for the new agent. Before this, the
-- assignment cleared the draft and left the task in review, so no agent worked
-- and the copy was lost. A manual draft request now also clears a retry delay,
-- so the immediate worker run can claim it.

create or replace function studio_private.review_task(task uuid, transition text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    return false;
  end if;

  update public.studio_tasks t
  set status = case transition when 'close' then 'done' when 'draft' then 'queued' else 'review' end,
      closed_by = case when transition = 'close' then (select auth.uid()) else null end,
      closed_at = case when transition = 'close' then now() else null end,
      not_before = case when transition = 'draft' then null else not_before end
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
    update public.studio_tasks
      set agent=assignee, status='queued', result=null, draft_sections=null,
          attempts=0, not_before=null, claim_token=null, claimed_at=null
      where id=task;
  else
    return false;
  end if;
  return found;
exception when invalid_datetime_format or datetime_field_overflow then
  return false;
end;
$$;
