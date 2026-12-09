alter table public.studio_tasks add column reopen_reason text check (char_length(reopen_reason) <= 400);

create function studio_private.modify_task(task uuid, operation text, changes jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  current_task public.studio_tasks;
  is_owner boolean;
  assignee text := changes->>'agent';
begin
  if studio_private.project_staff() is distinct from true then return false; end if;
  is_owner := studio_private.project_staff(true);
  select * into current_task from public.studio_tasks where id = task for update;
  if not found or (current_task.agent = 'oscar' and not is_owner) or current_task.status = 'running' or current_task.project_id is not null then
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
  elsif operation = 'assign' and assignee in ('michael', 'pam', 'meredith', 'oscar', 'nick')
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

create function public.studio_modify_task(task uuid, operation text, changes jsonb)
returns boolean language sql security invoker set search_path = '' as $$
  select studio_private.modify_task(task, operation, changes)
$$;
revoke all on function studio_private.modify_task(uuid,text,jsonb), public.studio_modify_task(uuid,text,jsonb) from public, anon, authenticated;
grant execute on function studio_private.modify_task(uuid,text,jsonb), public.studio_modify_task(uuid,text,jsonb) to authenticated;
