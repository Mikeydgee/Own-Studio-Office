-- Context is checked on any claim, including both retry RPCs. A previously
-- approved payload is not rewritten: no claim row is returned when it is held.
create or replace function studio_private.guard_context_mail_approval()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.task_id is not null and new.status in ('queued','sending') and
    (new.context_evidence_blocked or studio_private.context_evidence_stale(new.task_id)) then
    if new.status='queued' then
      raise exception 'Recheck changed measurements before approving this draft' using errcode='23514';
    end if;
    return null;
  end if;
  return new;
end
$$;

grant execute on function studio_private.context_evidence_stale(uuid) to service_role;

-- Report a held item instead of repeatedly stopping at the oldest queued
-- item. Preserve the existing approver, lease, expiry and question checks.
create or replace function public.studio_claim_mail()
returns setof public.studio_outbox language plpgsql security invoker set search_path = '' as $$
begin
  update public.studio_outbox o
  set status='attention', claim_token=null, context_evidence_blocked=true,
    failure_reason='Measurement evidence changed after approval. Recheck the task; do not retry this message.'
  where o.task_id is not null and o.provider_id is null
    and (o.status='queued' or (o.status='sending' and o.claimed_at < now() - interval '4 minutes'))
    and (o.context_evidence_blocked or studio_private.context_evidence_stale(o.task_id));

  update public.studio_outbox o set status='attention', claim_token=null
  where (status='queued' or (status='sending' and claimed_at < now() - interval '4 minutes'))
    and (approved_at < now() - interval '20 hours' or attempts >= 5
      or not exists (select 1 from public.studio_members m where m.user_id=o.approved_by and m.enabled and m.role='owner'));

  return query with next_mail as (
    select id from public.studio_outbox o
    where attempts < 5 and approved_at >= now() - interval '20 hours'
      and (status='queued' or (status='sending' and claimed_at < now() - interval '4 minutes'))
      and not o.context_evidence_blocked
      and not studio_private.context_evidence_stale(o.task_id)
      and not studio_private.task_is_waiting(o.task_id)
      and exists (select 1 from public.studio_members m where m.user_id=o.approved_by and m.enabled and m.role='owner')
    order by approved_at limit 1 for update skip locked
  )
  update public.studio_outbox o
  set status='sending', attempts=o.attempts+1, claimed_at=now(), claim_token=gen_random_uuid()
  from next_mail where o.id=next_mail.id returning o.*;
end;
$$;
