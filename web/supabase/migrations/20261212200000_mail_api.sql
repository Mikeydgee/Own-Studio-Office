-- The versioned mail queue API uses the service role because an outside tool
-- has no browser session. The claim mirrors studio_retry_mail exactly, and the
-- idempotency ledger makes a repeated HTTP request safe.

create table public.studio_mail_api_attempts (
  id uuid primary key default gen_random_uuid(),
  scope text not null check (scope = 'retry_mail'),
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 200),
  mail_id uuid not null,
  state text not null default 'in_progress' check (state in ('in_progress', 'completed')),
  http_status integer check (http_status between 200 and 599),
  response jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (scope, idempotency_key)
);
create index studio_mail_api_attempts_mail on public.studio_mail_api_attempts (mail_id);
alter table public.studio_mail_api_attempts enable row level security;
revoke all on public.studio_mail_api_attempts from public, anon, authenticated;
grant all on public.studio_mail_api_attempts to service_role;

create function public.studio_api_begin_retry(mail uuid, idem text)
returns table (
  attempt_id uuid, attempt_mail uuid, attempt_state text,
  attempt_status integer, attempt_body jsonb, attempt_created boolean
)
language plpgsql security definer set search_path = '' as $$
declare
  fresh uuid;
  existing public.studio_mail_api_attempts;
begin
  if mail is null or idem is null then return; end if;

  insert into public.studio_mail_api_attempts(scope, idempotency_key, mail_id)
  values ('retry_mail', idem, mail)
  on conflict (scope, idempotency_key) do nothing
  returning id into fresh;

  if fresh is not null then
    return query select a.id, a.mail_id, a.state, a.http_status, a.response, true
      from public.studio_mail_api_attempts a where a.id = fresh;
    return;
  end if;

  select * into existing from public.studio_mail_api_attempts a
    where a.scope = 'retry_mail' and a.idempotency_key = idem;
  if not found then return; end if;

  -- A request that died left its key in progress. After ten minutes the same
  -- key may try again for the same row. The row claim and the provider's
  -- stable idempotency key still stop a second delivery.
  if existing.mail_id = mail and existing.state = 'in_progress'
      and existing.updated_at < now() - interval '10 minutes' then
    update public.studio_mail_api_attempts a
    set updated_at = now(), http_status = null, response = null
    where a.id = existing.id
    returning * into existing;
    return query select existing.id, existing.mail_id, existing.state, existing.http_status, existing.response, true;
    return;
  end if;

  return query select existing.id, existing.mail_id, existing.state, existing.http_status, existing.response, false;
end;
$$;

create function public.studio_api_claim_mail(mail uuid)
returns setof public.studio_outbox
language plpgsql security definer set search_path = '' as $$
begin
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

create function public.studio_api_finish_retry(attempt uuid, result_status integer, payload jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.studio_mail_api_attempts a
  set state = 'completed', http_status = result_status, response = payload, updated_at = now()
  where a.id = attempt and a.state = 'in_progress';
  return found;
end;
$$;

revoke all on function public.studio_api_begin_retry(uuid, text), public.studio_api_claim_mail(uuid),
  public.studio_api_finish_retry(uuid, integer, jsonb) from public, anon, authenticated;
grant execute on function public.studio_api_begin_retry(uuid, text), public.studio_api_claim_mail(uuid),
  public.studio_api_finish_retry(uuid, integer, jsonb) to service_role;
