-- A person who queues work expects that work to start. The immediate start now
-- names the task it just created, so the worker does not take an older queued
-- task instead. A call with no task keeps the cron behaviour: take the oldest.

drop function if exists public.studio_claim_task();

create function public.studio_claim_task(target uuid default null)
returns setof public.studio_tasks language plpgsql security invoker set search_path = '' as $$
begin
  update public.studio_tasks set status = 'failed', claim_token = null
  where status = 'running' and claimed_at < now() - interval '4 minutes' and attempts >= 3
    and (target is null or id = target);

  return query with next_task as (
    select id from public.studio_tasks
    where attempts < 3
      and (not_before is null or not_before <= now())
      and (
        status = 'queued' or (status = 'running' and claimed_at < now() - interval '4 minutes')
      )
      and (target is null or id = target)
    order by created_at limit 1 for update skip locked
  )
  update public.studio_tasks t
  set status = 'running', attempts = t.attempts + 1, claimed_at = now(), claim_token = gen_random_uuid()
  from next_task where t.id = next_task.id returning t.*;
end;
$$;

revoke all on function public.studio_claim_task(uuid) from public, anon, authenticated;
grant execute on function public.studio_claim_task(uuid) to service_role;
