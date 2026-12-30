-- A failed email on a paused task must not be retried. The retry list and the
-- retry claim both refuse while Michael holds a question, so no screen can
-- send mail for a task that is waiting for a fact.

create or replace function public.studio_retryable_mail()
returns table (
  id uuid, recipient text, subject text, status text, failure_reason text,
  approved_at timestamptz, task_id uuid, question_id uuid, followup_id uuid, quote_document_id uuid
)
language sql stable security definer set search_path = '' as $$
  select o.id, o.recipient, o.subject, o.status, o.failure_reason, o.approved_at,
    o.task_id, o.question_id, o.followup_id, o.quote_document_id
  from public.studio_outbox o
  where studio_private.project_staff(true)
    and o.provider_id is null
    and not studio_private.task_is_waiting(o.task_id)
    and (o.status = 'attention'
      or (o.status = 'queued' and (o.attempts >= 5 or o.approved_at < now() - interval '20 hours'))
      or (o.status = 'sending' and (o.claimed_at is null or o.claimed_at < now() - interval '4 minutes')))
  order by o.approved_at desc
  limit 20;
$$;
revoke all on function public.studio_retryable_mail() from public, anon;
grant execute on function public.studio_retryable_mail() to authenticated, service_role;

create or replace function public.studio_retry_mail(mail uuid)
returns setof public.studio_outbox
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return; end if;
  if mail is null then return; end if;

  return query
  update public.studio_outbox o
  set status = 'sending',
      attempts = o.attempts + 1,
      claimed_at = now(),
      claim_token = gen_random_uuid(),
      approved_at = now(),
      failure_reason = null
  where o.id = mail
    and o.provider_id is null
    and not studio_private.task_is_waiting(o.task_id)
    and (o.status = 'attention'
      or (o.status = 'queued' and (o.attempts >= 5 or o.approved_at < now() - interval '20 hours'))
      or (o.status = 'sending' and (o.claimed_at is null or o.claimed_at < now() - interval '4 minutes')))
    and exists (
      select 1 from public.studio_members m
      where m.user_id = o.approved_by and m.enabled and m.role = 'owner'
    )
  returning o.*;
end;
$$;
revoke all on function public.studio_retry_mail(uuid) from public, anon;
grant execute on function public.studio_retry_mail(uuid) to authenticated, service_role;

notify pgrst, 'reload schema';
