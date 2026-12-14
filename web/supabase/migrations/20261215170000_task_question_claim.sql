-- The worker must not claim an approved email while Michael holds a question,
-- even when that email was approved before the question was raised. This is the
-- last path that could send mail from a task the screen calls paused.

grant usage on schema studio_private to service_role;
grant execute on function studio_private.task_is_waiting(uuid) to service_role;

create or replace function public.studio_claim_mail()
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
      and not studio_private.task_is_waiting(o.task_id)
      and exists (select 1 from public.studio_members m where m.user_id = o.approved_by and m.enabled and m.role = 'owner')
    order by approved_at limit 1 for update skip locked
  )
  update public.studio_outbox o
  set status = 'sending', attempts = o.attempts + 1, claimed_at = now(), claim_token = gen_random_uuid()
  from next_mail where o.id = next_mail.id returning o.*;
end;
$$;
