-- Revised task criteria do not approve the existing copy. Keep it for review
-- and allow a separate, explicit internal re-draft with the current criteria.
alter table public.studio_tasks add column context_criteria_needs_redraft boolean not null default false;

create or replace function public.studio_set_task_acceptance(target uuid, goal text, outcome text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  clean_goal text := nullif(btrim(goal),'');
  clean_outcome text := nullif(btrim(outcome),'');
  current_task public.studio_tasks;
begin
  if studio_private.project_staff() is distinct from true or char_length(clean_goal)>800 or char_length(clean_outcome)>800 then return false; end if;
  select t.* into current_task from public.studio_tasks t
    where t.id=target and t.status in ('queued','review','failed')
      and t.claim_token is null and t.project_id is null
      and ((not t.owner_only and t.agent<>'oscar') or studio_private.project_staff(true))
    for update;
  if not found then return false; end if;
  if row(current_task.work_goal,current_task.done_when) is not distinct from row(clean_goal,clean_outcome) then return true; end if;
  if exists(select 1 from public.studio_outbox o where o.task_id=target and o.status in ('queued','sending')) then return false; end if;
  update public.studio_tasks t set work_goal=clean_goal,done_when=clean_outcome,
    context_criteria_needs_redraft=current_task.context_criteria_needs_redraft
      or current_task.draft_sections is not null or nullif(btrim(current_task.result),'') is not null
      or exists(select 1 from public.studio_outbox o where o.task_id=target)
    where t.id=target;
  return found;
end
$$;

create function public.studio_redraft_for_criteria(target uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if studio_private.project_staff() is distinct from true then return false; end if;
  update public.studio_tasks t set status='queued', not_before=null, defer_reason=null, attempts=0, claimed_at=null
    where t.id=target and t.status in ('review','failed') and t.claim_token is null
      and t.project_id is null and t.context_criteria_needs_redraft
      and ((not t.owner_only and t.agent<>'oscar') or studio_private.project_staff(true))
      and not studio_private.task_is_waiting(target)
      and not exists (select 1 from public.studio_outbox o where o.task_id=t.id);
  return found;
end
$$;
revoke all on function public.studio_redraft_for_criteria(uuid) from public, anon, authenticated;
grant execute on function public.studio_redraft_for_criteria(uuid) to authenticated;

-- Normal reviewed email, template email, and direct outbox paths share this
-- last check. Lock the task so a criteria change and an approval serialize.
create function studio_private.guard_criteria_mail_approval()
returns trigger language plpgsql security definer set search_path = '' as $$
declare needs_redraft boolean;
begin
  if new.task_id is null or new.status not in ('queued','sending') then return new; end if;
  select t.context_criteria_needs_redraft into needs_redraft from public.studio_tasks t
    where t.id=new.task_id for share;
  if needs_redraft then
    if new.status='sending' then return null; end if;
    raise exception 'Re-draft after changing the task criteria' using errcode='23514';
  end if;
  return new;
end
$$;
revoke all on function studio_private.guard_criteria_mail_approval() from public, anon, authenticated;
create trigger studio_outbox_criteria before insert or update of status on public.studio_outbox
for each row execute function studio_private.guard_criteria_mail_approval();

-- A valid held task can leave the hold only through a real worker claim
-- saving new structured review copy. Rotate the token even if the new copy
-- happens to match the old copy word-for-word.
create function studio_private.finish_criteria_redraft()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if old.context_criteria_needs_redraft and not new.context_criteria_needs_redraft then
    if current_user <> 'service_role' or old.status <> 'running' or old.claim_token is null
      or new.status <> 'review' or (new.claim_token is not null and new.claim_token is distinct from old.claim_token)
      or nullif(btrim(new.result),'') is null or nullif(btrim(new.draft_sections->>'summary'),'') is null
      or jsonb_typeof(new.draft_sections) is distinct from 'object' then
      raise exception 'Save a new reviewed draft before releasing the criteria hold' using errcode='23514';
    end if;
    new.approval_revision := gen_random_uuid();
  end if;
  return new;
end
$$;
revoke all on function studio_private.finish_criteria_redraft() from public, anon, authenticated;
create trigger studio_task_criteria_redraft before update of context_criteria_needs_redraft on public.studio_tasks
for each row execute function studio_private.finish_criteria_redraft();

notify pgrst, 'reload schema';
