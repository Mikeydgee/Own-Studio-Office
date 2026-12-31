-- One latest question per task. The previous read capped rows across all tasks,
-- so an old waiting question could fall out of the page and stop looking blocked.
create view public.studio_task_questions_latest
with (security_invoker = true) as
  select distinct on (task_id)
    id, task_id, asked_by, question, status, answer, asked_at, answered_at
  from public.studio_task_questions
  order by task_id, asked_at desc, id desc;

revoke all on public.studio_task_questions_latest from public, anon, authenticated, service_role;
grant select on public.studio_task_questions_latest to authenticated, service_role;

-- A task waiting on Michael cannot also send a handoff. Keep the existing
-- creation body in one place; the only change is a guard at its shared entry.
alter function studio_private.create_handoff(uuid, text, text, text, jsonb, text, uuid, boolean)
  rename to create_handoff_unchecked;

create function studio_private.create_handoff(
  source uuid, recipient text, subject text, message text, payload jsonb,
  reason text, actor uuid, allow_finance boolean
) returns uuid language plpgsql security definer set search_path = '' as $$
begin
  if exists (
    select 1 from public.studio_task_questions q
    where q.task_id = source and q.status = 'waiting'
  ) then return null; end if;
  return studio_private.create_handoff_unchecked(
    source, recipient, subject, message, payload, reason, actor, allow_finance
  );
end;
$$;

revoke all on function studio_private.create_handoff(uuid, text, text, text, jsonb, text, uuid, boolean)
  from public, anon, authenticated, service_role;
revoke all on function studio_private.create_handoff_unchecked(uuid, text, text, text, jsonb, text, uuid, boolean)
  from public, anon, authenticated, service_role;

notify pgrst, 'reload schema';
