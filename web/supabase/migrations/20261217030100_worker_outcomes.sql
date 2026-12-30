-- A budget-deferred task remains queued, without consuming its attempts.
alter table public.studio_tasks add column defer_reason text
  check (defer_reason in ('monthly_budget'));

create or replace function public.studio_claim_task(target uuid default null)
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
    order by created_at, id limit 1 for update skip locked
  )
  update public.studio_tasks t
  set status = 'running', attempts = t.attempts + 1, claimed_at = now(), claim_token = gen_random_uuid(),
      not_before = null, defer_reason = null
  from next_task where t.id = next_task.id returning t.*;
end;
$$;

alter table public.studio_runs drop constraint studio_runs_last_error_check;
alter table public.studio_runs add constraint studio_runs_last_error_check
  check (last_error <@ array[
    'reviews', 'client_mail', 'owner_mail', 'timeout', 'storage', 'webhooks',
    'site_previews', 'weekly_brief', 'followups', 'enquiry_leads', 'session_retention', 'access_digest'
  ]::text[]);
