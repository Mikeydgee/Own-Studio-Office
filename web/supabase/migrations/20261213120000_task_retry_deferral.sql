-- A failed draft is deferred, so it cannot block the rest of the queue.
alter table public.studio_tasks add column if not exists not_before timestamptz;

create or replace function public.studio_claim_task()
returns setof public.studio_tasks language plpgsql security invoker set search_path = '' as $$
begin
  update public.studio_tasks set status = 'failed', claim_token = null
  where status = 'running' and claimed_at < now() - interval '4 minutes' and attempts >= 3;

  return query with next_task as (
    select id from public.studio_tasks
    where attempts < 3
      and (not_before is null or not_before <= now())
      and (
        status = 'queued' or (status = 'running' and claimed_at < now() - interval '4 minutes')
      )
    order by created_at limit 1 for update skip locked
  )
  update public.studio_tasks t
  set status = 'running', attempts = t.attempts + 1, claimed_at = now(), claim_token = gen_random_uuid()
  from next_task where t.id = next_task.id returning t.*;
end;
$$;

revoke all on function public.studio_claim_task() from public, anon, authenticated;
grant execute on function public.studio_claim_task() to service_role;
