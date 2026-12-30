-- Out-of-scope proposals: an email or client request outside the agreed scope
-- becomes a draft separate additional-works agreement and bill. The owner can
-- edit the draft and approve it in one click. Approval raises the invoice,
-- records the scope decision, queues the client email and publishes the
-- agreement to the client project page. Drafts and decisions are staff-only.

create table public.studio_out_of_scope_proposals (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  status text not null default 'draft' check (status in ('draft', 'approved', 'discarded')),
  source text not null default 'manual' check (source in ('email', 'client', 'manual')),
  source_ref text check (source_ref is null or char_length(btrim(source_ref)) between 1 and 200),
  sender_email text check (sender_email is null or char_length(btrim(sender_email)) between 3 and 254),
  request_text text not null check (char_length(btrim(request_text)) between 1 and 1200),
  reason text not null check (char_length(btrim(reason)) between 1 and 1000),
  covers text[] not null default '{}'::text[] check (cardinality(covers) <= 24),
  exclusions text[] not null default '{}'::text[] check (cardinality(exclusions) <= 24),
  contract_title text not null check (char_length(btrim(contract_title)) between 1 and 160),
  contract_body text not null check (char_length(btrim(contract_body)) between 1 and 6000),
  bill_lines jsonb not null default '[]'::jsonb
    check (jsonb_typeof(bill_lines) = 'array' and jsonb_array_length(bill_lines) <= 12),
  suggested_fee_pence integer check (suggested_fee_pence is null or suggested_fee_pence between 0 and 100000000),
  fee_pence integer check (fee_pence is null or fee_pence between 1 and 100000000),
  fee_basis text check (fee_basis is null or char_length(fee_basis) <= 300),
  scope_request_id uuid references public.studio_scope_requests(id) on delete set null,
  invoice_id uuid references public.studio_income(id) on delete restrict,
  outbox_id uuid references public.studio_outbox(id) on delete set null,
  email_status text not null default 'not_sent'
    check (email_status in ('not_sent', 'queued', 'missing_email', 'no_owner')),
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status <> 'approved' or (fee_pence is not null and invoice_id is not null and approved_at is not null))
);
create index studio_out_of_scope_project on public.studio_out_of_scope_proposals(project_id, status, created_at desc);
create unique index studio_out_of_scope_source_ref
  on public.studio_out_of_scope_proposals(source, source_ref) where source_ref is not null;

alter table public.studio_out_of_scope_proposals enable row level security;
revoke all on public.studio_out_of_scope_proposals from public, anon, authenticated;
grant select on public.studio_out_of_scope_proposals to authenticated;
grant all on public.studio_out_of_scope_proposals to service_role;
create policy studio_out_of_scope_staff_read on public.studio_out_of_scope_proposals
  for select to authenticated using ((select studio_private.project_staff()));

-- Save or edit a draft. Returns null when the input is not valid or the row
-- is not a draft on this project. Never overwrites the original source data.
create function public.studio_project_out_of_scope_save(
  p_project uuid,
  p_id uuid,
  p_request_text text,
  p_reason text,
  p_covers text[],
  p_exclusions text[],
  p_contract_title text,
  p_contract_body text,
  p_bill_lines jsonb,
  p_fee_pence integer,
  p_suggested_fee_pence integer,
  p_fee_basis text,
  p_source text,
  p_source_ref text,
  p_sender_email text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_request text := btrim(regexp_replace(coalesce(p_request_text, ''), '[[:cntrl:]]', ' ', 'g'));
  v_reason text := btrim(regexp_replace(coalesce(p_reason, ''), '[[:cntrl:]]', ' ', 'g'));
  v_title text := btrim(regexp_replace(coalesce(p_contract_title, ''), '[[:cntrl:]]', ' ', 'g'));
  v_body text := btrim(regexp_replace(coalesce(p_contract_body, ''), E'\r\n?', E'\n', 'g'));
  v_basis text := nullif(btrim(regexp_replace(coalesce(p_fee_basis, ''), '[[:cntrl:]]', ' ', 'g')), '');
  v_source text := coalesce(nullif(btrim(p_source), ''), 'manual');
  v_source_ref text := nullif(btrim(regexp_replace(coalesce(p_source_ref, ''), '[[:cntrl:]]', ' ', 'g')), '');
  v_sender text := nullif(lower(btrim(regexp_replace(coalesce(p_sender_email, ''), '[[:cntrl:]]', ' ', 'g'))), '');
  v_covers text[];
  v_exclusions text[];
  v_total integer;
begin
  if not coalesce(studio_private.project_staff(), false) or p_project is null then return null; end if;
  if not exists (select 1 from public.studio_projects where id = p_project) then return null; end if;
  if char_length(v_request) not between 1 and 1200 or char_length(v_reason) not between 1 and 1000
    or char_length(v_title) not between 1 and 160
    or char_length(v_body) not between 1 and 6000
    or translate(v_body, E'\n\t', '  ') ~ '[[:cntrl:]]'
    or v_source not in ('email', 'client', 'manual')
    or (p_id is not null and p_id::text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    or char_length(coalesce(v_source_ref, '')) > 200
    or char_length(coalesce(v_sender, '')) > 254
    or (v_sender is not null and v_sender !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$')
    or char_length(coalesce(v_basis, '')) > 300
    or (p_suggested_fee_pence is not null and p_suggested_fee_pence not between 0 and 100000000) then
    return null;
  end if;

  if cardinality(coalesce(p_covers, '{}'::text[])) > 24 or octet_length(coalesce(p_covers, '{}'::text[])::text) > 3000
    or exists (select 1 from unnest(coalesce(p_covers, '{}'::text[])) v
      where char_length(btrim(v)) not between 1 and 160 or v ~ '[[:cntrl:]]')
    or cardinality(coalesce(p_exclusions, '{}'::text[])) > 24 or octet_length(coalesce(p_exclusions, '{}'::text[])::text) > 3000
    or exists (select 1 from unnest(coalesce(p_exclusions, '{}'::text[])) v
      where char_length(btrim(v)) not between 1 and 160 or v ~ '[[:cntrl:]]') then
    return null;
  end if;
  v_covers := array(select btrim(v) from unnest(coalesce(p_covers, '{}'::text[])) v);
  v_exclusions := array(select btrim(v) from unnest(coalesce(p_exclusions, '{}'::text[])) v);

  if p_fee_pence is null or p_fee_pence not between 1 and 100000000
    or p_bill_lines is null or jsonb_typeof(p_bill_lines) <> 'array'
    or jsonb_array_length(p_bill_lines) not between 1 and 12
    or exists (
      select 1 from jsonb_array_elements(p_bill_lines) e
      where jsonb_typeof(e) <> 'object'
        or jsonb_typeof(e->'description') <> 'string'
        or char_length(btrim(e->>'description')) not between 1 and 200
        or (e->>'description') ~ '[[:cntrl:]]'
        or jsonb_typeof(e->'amount_pence') <> 'number'
        or (e->>'amount_pence') !~ '^[0-9]{1,9}$'
        or (e->>'amount_pence')::int not between 1 and 100000000
    ) then
    return null;
  end if;
  select coalesce(sum((e->>'amount_pence')::int), 0) into v_total from jsonb_array_elements(p_bill_lines) e;
  if v_total <> p_fee_pence then return null; end if;

  if p_id is not null then
    update public.studio_out_of_scope_proposals
      set request_text = v_request, reason = v_reason, covers = v_covers, exclusions = v_exclusions,
          contract_title = v_title, contract_body = v_body, bill_lines = p_bill_lines,
          fee_pence = p_fee_pence, updated_at = now()
      where id = p_id and project_id = p_project and status = 'draft'
      returning id into v_id;
    if v_id is null then return null; end if;
    return jsonb_build_object('id', v_id, 'status', 'saved');
  end if;

  if v_source = 'email' and v_sender is null then return null; end if;
  if v_source in ('email', 'client') and v_source_ref is null then return null; end if;

  insert into public.studio_out_of_scope_proposals
    (project_id, source, source_ref, sender_email, request_text, reason, covers, exclusions,
     contract_title, contract_body, bill_lines, suggested_fee_pence, fee_pence, fee_basis, created_by)
    values (p_project, v_source, v_source_ref, v_sender, v_request, v_reason, v_covers, v_exclusions,
      v_title, v_body, p_bill_lines, p_suggested_fee_pence, p_fee_pence, v_basis, (select auth.uid()))
    on conflict (source, source_ref) where source_ref is not null do nothing
    returning id into v_id;
  if v_id is null then
    select id into v_id from public.studio_out_of_scope_proposals
      where source = v_source and source_ref = v_source_ref and project_id = p_project;
    return jsonb_build_object('id', v_id, 'status', 'exists');
  end if;
  return jsonb_build_object('id', v_id, 'status', 'created');
end;
$$;

-- One-click owner approval: raises the invoice, records the scope decision,
-- queues the agreement email and publishes the agreement to the client view.
-- Returns null when the caller is not an active owner, the draft was already
-- decided, or the row does not exist.
create function public.studio_project_out_of_scope_approve(p_proposal uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_proposal public.studio_out_of_scope_proposals%rowtype;
  v_project public.studio_projects%rowtype;
  v_contract public.studio_contract_revisions%rowtype;
  v_lines jsonb;
  v_total integer;
  v_issued date;
  v_due date;
  v_reference text;
  v_customer text;
  v_money text;
  v_subject text;
  v_body text;
  v_email jsonb;
  v_email_status text := 'not_sent';
  v_invoice uuid;
  v_request uuid;
begin
  if not coalesce(studio_private.project_staff(true), false) or p_proposal is null then return null; end if;
  select * into v_proposal from public.studio_out_of_scope_proposals where id = p_proposal for update;
  if not found or v_proposal.status <> 'draft' or v_proposal.fee_pence is null then return null; end if;
  select * into v_project from public.studio_projects where id = v_proposal.project_id;
  if not found then return null; end if;
  select * into v_contract from public.studio_contract_revisions c
    where c.project_id = v_proposal.project_id and c.status = 'agreed' order by c.version desc limit 1;

  v_total := 0;
  if jsonb_typeof(v_proposal.bill_lines) = 'array' and jsonb_array_length(v_proposal.bill_lines) between 1 and 12
    and not exists (
      select 1 from jsonb_array_elements(v_proposal.bill_lines) e
      where jsonb_typeof(e) <> 'object'
        or jsonb_typeof(e->'description') <> 'string' or char_length(btrim(e->>'description')) not between 1 and 200
        or jsonb_typeof(e->'amount_pence') <> 'number' or (e->>'amount_pence') !~ '^[0-9]{1,9}$'
    ) then
    select coalesce(sum((e->>'amount_pence')::int), 0) into v_total from jsonb_array_elements(v_proposal.bill_lines) e;
  end if;
  if v_total = v_proposal.fee_pence then
    v_lines := v_proposal.bill_lines;
  else
    v_lines := jsonb_build_array(jsonb_build_object(
      'description', left('Additional fee - ' || v_proposal.contract_title, 200),
      'amount_pence', v_proposal.fee_pence));
  end if;

  v_issued := (now() at time zone 'Europe/London')::date;
  v_due := v_issued + 7;
  v_reference := 'VAR-' || lpad(nextval('public.studio_scope_invoice_ref_seq')::text, 5, '0');
  v_customer := left(coalesce(nullif(btrim(v_project.client_name), ''), 'Client'), 160);
  v_money := '£' || to_char(v_proposal.fee_pence::numeric / 100, 'FM999,990.00');

  insert into public.studio_scope_requests
    (project_id, contract_revision_id, request_text, disposition, reason, further_payment_pence, status, created_by)
    values (v_proposal.project_id, case when v_contract.id is null then null else v_contract.id end,
      v_proposal.request_text, 'out_of_scope', v_proposal.reason, v_proposal.fee_pence, 'payment_requested', (select auth.uid()))
    returning id into v_request;

  insert into public.studio_income
    (project_id, customer, reference, kind, amount_pence, issued_on, due_on, notes, created_by)
    values (v_proposal.project_id, v_customer, v_reference, 'invoice', v_proposal.fee_pence, v_issued, v_due,
      left('Additional fee for an out-of-scope request: ' || v_proposal.reason, 500), (select auth.uid()))
    returning id into v_invoice;

  if v_contract.id is not null then
    update public.studio_scope_requests set contract_revision_id = v_contract.id where id = v_request;
  end if;

  v_subject := left('Additional works agreement and invoice - ' || v_project.title, 160);
  v_body := 'Hello ' || v_customer || E',\n\nWe have reviewed your request for ' || v_project.title || E':\n"'
    || btrim(v_proposal.request_text) || E'"\n\nThis request is outside the agreed scope. ' || btrim(v_proposal.reason)
    || E'\n\nWe have prepared a separate agreement for the extra work: ' || btrim(v_proposal.contract_title)
    || E'\n\n' || left(btrim(v_proposal.contract_body), 4300)
    || E'\n\n(The full agreement is shown on your project page.)'
    || E'\n\nThe additional fee is ' || v_money || '. Invoice ' || v_reference || ' is due by '
    || to_char(v_due, 'FMDD FMMonth YYYY')
    || '. Work on this extra request will start only after you accept the separate agreement in writing and the additional fee is paid, or we agree other payment terms in writing.'
    || E'\n\nYou can see the agreement and the invoice on your project page:'
    || E'\nhttps://own-studio-desk.vercel.app/client/projects/' || v_proposal.project_id::text
    || E'\n\nOwn. Interior Design';

  v_email := studio_private.queue_project_client_email(
    v_proposal.project_id, v_subject, v_body, 'out-of-scope:' || v_proposal.id::text, v_contract.client_email);
  v_email_status := case v_email->>'status'
    when 'queued' then 'queued' when 'already_queued' then 'queued'
    when 'no_owner' then 'no_owner' else 'missing_email' end;

  update public.studio_scope_requests
    set invoice_id = v_invoice, email_status = v_email_status,
        outbox_id = nullif(v_email->>'outbox_id', '')::uuid
    where id = v_request;

  update public.studio_out_of_scope_proposals
    set status = 'approved', bill_lines = v_lines, scope_request_id = v_request, invoice_id = v_invoice,
        outbox_id = nullif(v_email->>'outbox_id', '')::uuid, email_status = v_email_status,
        approved_by = (select auth.uid()), approved_at = now(), updated_at = now()
    where id = v_proposal.id;

  insert into public.studio_project_activity (project_id, actor, text)
    values (v_proposal.project_id, 'Studio Desk',
      left('Out-of-scope agreement approved: ' || btrim(v_proposal.contract_title) || ' (invoice ' || v_reference || ')', 400));

  return jsonb_build_object('id', v_proposal.id, 'invoice_id', v_invoice, 'invoice_reference', v_reference,
    'due_on', v_due, 'scope_request_id', v_request, 'email_status', v_email_status);
end;
$$;

-- Approved separate agreements for the signed-in client project member.
create function public.studio_client_out_of_scope_contracts(p_project uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare payload jsonb;
begin
  if not coalesce(studio_private.client_project_member(p_project), false) then return null; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'contract_title', p.contract_title, 'contract_body', p.contract_body,
    'covers', p.covers, 'exclusions', p.exclusions, 'fee_pence', p.fee_pence,
    'invoice_reference', i.reference, 'invoice_due_on', i.due_on, 'approved_at', p.approved_at
  ) order by p.approved_at desc), '[]'::jsonb) into payload
  from public.studio_out_of_scope_proposals p
  left join public.studio_income i on i.id = p.invoice_id
  where p.project_id = p_project and p.status = 'approved';
  return payload;
end;
$$;

-- Recreate the owner security event recorder with a safe numeric guard: a
-- non-integer or out-of-range count (for example 1e20) is dropped instead of
-- raising a cast error after the owner action has already succeeded.
create or replace function public.studio_owner_record_security_event(
  p_user uuid,
  p_event text,
  p_detail jsonb default '{}'::jsonb
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_detail jsonb;
  v_reason text;
begin
  if v_uid is null or coalesce(auth.jwt() ->> 'aal', '') <> 'aal2'
    or not coalesce(public.studio_auth_session_active(), false) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.studio_members m
    where m.user_id = v_uid and m.enabled and m.role = 'owner'
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_user is null or p_event is null then return false; end if;
  if p_event not in (
    'account_added', 'account_parked', 'account_unparked', 'account_deleted',
    'access_email_queued', 'urgent_alert_queued', 'client_access_granted',
    'client_access_revoked', 'session_revoked'
  ) then return false; end if;
  if not exists (select 1 from auth.users u where u.id = p_user) then return false; end if;

  v_reason := nullif(left(btrim(regexp_replace(coalesce(p_detail->>'reason', ''), '[[:cntrl:]]', '', 'g')), 80), '');
  v_detail := jsonb_strip_nulls(jsonb_build_object(
    'target', p_user::text,
    'role', case when p_detail->>'role' in ('owner', 'staff') then p_detail->>'role' end,
    'kind', case when p_detail->>'kind' in ('access', 'urgent', 'client', 'member') then p_detail->>'kind' end,
    'reason', v_reason,
    'count', case when jsonb_typeof(p_detail->'count') = 'number'
      and (p_detail->>'count') ~ '^[0-9]{1,6}$'
      then least(greatest((p_detail->>'count')::int, 0), 100000) end
  ));

  insert into public.studio_security_events (user_id, actor_id, event, detail)
  values (p_user, v_uid, p_event, v_detail);
  return true;
end;
$$;

revoke all on function public.studio_project_out_of_scope_save(
  uuid,uuid,text,text,text[],text[],text,text,jsonb,integer,integer,text,text,text,text) from public, anon, authenticated;
revoke all on function public.studio_project_out_of_scope_approve(uuid) from public, anon, authenticated;
revoke all on function public.studio_client_out_of_scope_contracts(uuid) from public, anon, authenticated;
grant execute on function public.studio_project_out_of_scope_save(
  uuid,uuid,text,text,text[],text[],text,text,jsonb,integer,integer,text,text,text,text) to authenticated;
grant execute on function public.studio_project_out_of_scope_approve(uuid) to authenticated;
grant execute on function public.studio_client_out_of_scope_contracts(uuid) to authenticated;
revoke all on function public.studio_owner_record_security_event(uuid, text, jsonb) from public, anon;
grant execute on function public.studio_owner_record_security_event(uuid, text, jsonb) to authenticated;
