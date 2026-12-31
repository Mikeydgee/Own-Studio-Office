-- A fetch timeout or lost acknowledgement is not evidence of failure. Hold
-- that exact attempted send for reconciliation instead of a second send.
alter table public.studio_outbox add column dispatch_started_at timestamptz;

-- Only the maximum signed delivery state per provider ID is kept, not the
-- webhook body, address, subject, headers, or other provider fields.
create table public.studio_mail_delivery_receipts (
  provider_id text primary key check (char_length(provider_id) between 1 and 200),
  status text not null check (status in ('delayed','delivered','bounced','complained')),
  event_at timestamptz not null check (isfinite(event_at)),
  recorded_at timestamptz not null default now()
);
alter table public.studio_mail_delivery_receipts enable row level security;
revoke all on public.studio_mail_delivery_receipts from public, anon, authenticated, service_role;
create index studio_mail_delivery_receipts_retention on public.studio_mail_delivery_receipts(recorded_at);
create index studio_outbox_provider_lookup on public.studio_outbox(provider_id) where provider_id is not null;

-- Terminal delivery evidence outranks delays; within a state use the newest
-- provider timestamp. Complaint and bounce evidence is never downgraded.
create function studio_private.mail_delivery_rank(status text)
returns integer language sql immutable set search_path = '' as $$
  select case status when 'delayed' then 1 when 'delivered' then 2 when 'bounced' then 3 when 'complained' then 4 else 0 end
$$;

create function studio_private.apply_mail_delivery_receipt(p_provider text)
returns void language plpgsql security definer set search_path = '' as $$
declare receipt public.studio_mail_delivery_receipts%rowtype; actual_recipient text;
begin
  select * into receipt from public.studio_mail_delivery_receipts r where r.provider_id=p_provider;
  if not found then return; end if;
  update public.studio_outbox o set delivery_status=receipt.status, delivery_event_at=receipt.event_at
  where o.provider_id=p_provider and (
    studio_private.mail_delivery_rank(o.delivery_status) < studio_private.mail_delivery_rank(receipt.status)
    or (o.delivery_status=receipt.status and (o.delivery_event_at is null or o.delivery_event_at<receipt.event_at))
  )
  returning o.recipient into actual_recipient;
  -- The outbox authorises exactly one address. No body, addresses from the
  -- webhook, or raw bounce detail are copied into the receipt buffer.
  if actual_recipient is not null and receipt.status in ('bounced','complained') then
    insert into public.studio_email_suppressions(address,reason,provider_id,detail,updated_at)
    values (lower(btrim(actual_recipient)),receipt.status,p_provider,
      case receipt.status when 'complained' then 'The recipient marked the email as spam.'
        else 'The receiving server rejected the message.' end, receipt.event_at)
    on conflict(address) do update
      set reason=excluded.reason,provider_id=excluded.provider_id,detail=excluded.detail,updated_at=excluded.updated_at
    where studio_private.mail_delivery_rank(studio_email_suppressions.reason) < studio_private.mail_delivery_rank(excluded.reason)
      or (studio_email_suppressions.reason=excluded.reason and studio_email_suppressions.updated_at<excluded.updated_at);
  end if;
end;
$$;

create function public.studio_record_provider_delivery(p_provider text,p_status text,p_at timestamptz)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_provider is null or p_provider !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or studio_private.mail_delivery_rank(p_status)=0 or p_at is null or not isfinite(p_at) then return false; end if;
  -- Keep old orphan metadata bounded, without affecting delivered history.
  delete from public.studio_mail_delivery_receipts
    where provider_id in (select r.provider_id from public.studio_mail_delivery_receipts r
      where r.recorded_at<now()-interval '30 days' order by r.recorded_at limit 100 for update skip locked);
  -- The acceptance RPC uses the same lock order so neither path can miss the
  -- other's commit when the signed event is delivered before acceptance.
  perform pg_advisory_xact_lock(hashtextextended(p_provider,51501));
  insert into public.studio_mail_delivery_receipts(provider_id,status,event_at)
  values(p_provider,p_status,p_at)
  on conflict(provider_id) do update set status=excluded.status,event_at=excluded.event_at,recorded_at=now()
  where studio_private.mail_delivery_rank(studio_mail_delivery_receipts.status) < studio_private.mail_delivery_rank(excluded.status)
    or (studio_mail_delivery_receipts.status=excluded.status and studio_mail_delivery_receipts.event_at<excluded.event_at);
  if found then perform studio_private.apply_mail_delivery_receipt(p_provider); end if;
  return true;
end;
$$;

create function public.studio_start_mail_dispatch(p_mail uuid,p_lease uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.studio_outbox o set dispatch_started_at=now()
  where o.id=p_mail and o.claim_token=p_lease and o.status='sending'
    and o.claimed_at>now()-interval '4 minutes'
    and o.provider_id is null and o.dispatch_started_at is null
    and not o.context_evidence_blocked
    and not studio_private.context_evidence_stale(o.task_id)
    and not studio_private.task_is_waiting(o.task_id)
    and not studio_private.named_aftercare_mail_blocked(o.followup_id);
  return found;
end;
$$;

create function public.studio_ack_mail_dispatch(p_mail uuid,p_lease uuid,p_provider text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_provider is null or char_length(btrim(p_provider)) not between 1 and 200 then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_provider,51501));
  if exists(select 1 from public.studio_outbox o where o.provider_id=p_provider and o.id<>p_mail) then return false; end if;
  update public.studio_outbox o set status='sent',provider_id=p_provider,sent_at=now(),claim_token=null,failure_reason=null
  where o.id=p_mail and o.claim_token=p_lease and o.status='sending' and o.dispatch_started_at is not null
    and o.provider_id is null;
  if not found then return false; end if;
  perform studio_private.apply_mail_delivery_receipt(p_provider);
  return true;
end;
$$;
revoke all on function studio_private.mail_delivery_rank(text),studio_private.apply_mail_delivery_receipt(text),
  public.studio_record_provider_delivery(text,text,timestamptz),public.studio_start_mail_dispatch(uuid,uuid),
  public.studio_ack_mail_dispatch(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.studio_record_provider_delivery(text,text,timestamptz),public.studio_start_mail_dispatch(uuid,uuid),
  public.studio_ack_mail_dispatch(uuid,uuid,text) to service_role;

-- A single claim fence protects both owner and API retry writers regardless
-- of whether an uncertain row is in attention or an expired sending lease.
create function studio_private.guard_unknown_mail_retry()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status='sending' and old.dispatch_started_at is not null and (
    old.status is distinct from new.status or old.claim_token is distinct from new.claim_token
    or old.claimed_at is distinct from new.claimed_at or old.attempts is distinct from new.attempts
  ) then return null; end if;
  return new;
end;
$$;
revoke all on function studio_private.guard_unknown_mail_retry() from public,anon,authenticated;
create trigger studio_outbox_unknown_retry before update of status on public.studio_outbox
for each row execute function studio_private.guard_unknown_mail_retry();

-- Preserve the previous named aftercare/evidence/question claim fences.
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
    and o.dispatch_started_at is null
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
  update public.studio_outbox o set status='attention',claim_token=null,
    failure_reason='The provider outcome could not be verified. Check provider history; do not resend this message.'
  where o.status='sending' and o.provider_id is null and o.dispatch_started_at is not null
    and (o.claimed_at is null or o.claimed_at<now()-interval '4 minutes');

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
    where o.dispatch_started_at is null and attempts < 5 and approved_at >= now() - interval '20 hours'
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

notify pgrst,'reload schema';
