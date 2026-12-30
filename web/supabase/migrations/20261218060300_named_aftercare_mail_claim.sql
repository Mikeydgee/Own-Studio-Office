-- A parked legacy follow-up must not get a new claim through either retry
-- RPC or the worker, including after an older send lease expires.
create function studio_private.named_aftercare_mail_blocked(p_followup uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.studio_followups f
    join public.studio_client_handover_receipts r on r.project_id=f.source_id
    where f.id=p_followup and f.source='project' and f.reason in ('check_in','referral')
  )
$$;
revoke all on function studio_private.named_aftercare_mail_blocked(uuid) from public, anon, authenticated;
grant execute on function studio_private.named_aftercare_mail_blocked(uuid) to service_role;

create or replace function studio_private.fence_legacy_aftercare_mail()
returns trigger language plpgsql security definer set search_path = '' as $$
declare linked_project uuid;
begin
  if new.followup_id is null or new.status not in ('queued','sending') then return new; end if;
  if tg_op='UPDATE' and old.followup_id=new.followup_id then
    if new.status='queued' and old.status='queued' then return new; end if;
    -- A live provider attempt is not rewritten or cancelled. Only new claims
    -- (including direct retry and renewed/expired leases) are refused.
    if new.status='sending' and old.status='sending' and old.claim_token is not null
      and old.claim_token is not distinct from new.claim_token
      and old.claimed_at is not distinct from new.claimed_at
      and old.attempts=new.attempts then return new; end if;
  end if;
  select f.source_id into linked_project from public.studio_followups f where f.id=new.followup_id
    and f.source='project' and f.reason in ('check_in','referral');
  if linked_project is not null then
    perform 1 from public.studio_projects p where p.id=linked_project for update;
    if studio_private.named_aftercare_mail_blocked(new.followup_id) then
      if new.status='sending' then return null; end if;
      raise exception 'Named handover requires owner review before legacy aftercare contact' using errcode='23514';
    end if;
  end if;
  return new;
end;
$$;

-- The two direct retry functions already claim by setting sending; the
-- trigger above applies to both. Exclude stale legacy entries from the UI's
-- retry list without hiding the parked outbox item or its review reason.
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
    and not studio_private.named_aftercare_mail_blocked(o.followup_id)
    and (o.status = 'attention'
      or (o.status = 'queued' and (o.attempts >= 5 or o.approved_at < now() - interval '20 hours'))
      or (o.status = 'sending' and (o.claimed_at is null or o.claimed_at < now() - interval '4 minutes')))
  order by o.approved_at desc
  limit 20;
$$;

-- Preserve the 18010300 evidence, ownership, question, age, lease and attempt
-- checks. Park the blocking row before selection, and filter the candidates
-- too so a blocked head item cannot starve otherwise eligible mail.
create or replace function public.studio_claim_mail()
returns setof public.studio_outbox language plpgsql security invoker set search_path = '' as $$
begin
  update public.studio_outbox o
  set status='attention', claim_token=null,
    failure_reason='Named handover and legacy aftercare both exist. Review the existing provider evidence before any client contact.'
  where o.followup_id is not null and o.provider_id is null
    and (o.status='queued' or (o.status='sending' and (o.claimed_at is null or o.claimed_at < now() - interval '4 minutes')))
    and studio_private.named_aftercare_mail_blocked(o.followup_id);

  update public.studio_outbox o
  set status='attention', claim_token=null, context_evidence_blocked=true,
    failure_reason='Measurement evidence changed after approval. Recheck the task; do not retry this message.'
  where o.task_id is not null and o.provider_id is null
    and (o.status='queued' or (o.status='sending' and o.claimed_at < now() - interval '4 minutes'))
    and (o.context_evidence_blocked or studio_private.context_evidence_stale(o.task_id));

  update public.studio_outbox o set status='attention', claim_token=null
  where (status='queued' or (status='sending' and claimed_at < now() - interval '4 minutes'))
    and not studio_private.named_aftercare_mail_blocked(o.followup_id)
    and (approved_at < now() - interval '20 hours' or attempts >= 5
      or not exists (select 1 from public.studio_members m where m.user_id=o.approved_by and m.enabled and m.role='owner'));

  return query with next_mail as (
    select id from public.studio_outbox o
    where attempts < 5 and approved_at >= now() - interval '20 hours'
      and (status='queued' or (status='sending' and claimed_at < now() - interval '4 minutes'))
      and not o.context_evidence_blocked
      and not studio_private.context_evidence_stale(o.task_id)
      and not studio_private.task_is_waiting(o.task_id)
      and not studio_private.named_aftercare_mail_blocked(o.followup_id)
      and exists (select 1 from public.studio_members m where m.user_id=o.approved_by and m.enabled and m.role='owner')
    order by approved_at limit 1 for update skip locked
  )
  update public.studio_outbox o
  set status='sending', attempts=o.attempts+1, claimed_at=now(), claim_token=gen_random_uuid()
  from next_mail where o.id=next_mail.id returning o.*;
end;
$$;
