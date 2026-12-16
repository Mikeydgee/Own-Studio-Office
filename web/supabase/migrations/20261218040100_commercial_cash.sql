-- Owner-recorded commercial provenance. No payment provider is called here.
alter table public.studio_income
  add column accepted_quote_id uuid references public.studio_quote_documents(id) on delete restrict,
  add column accepted_quote_version integer,
  add column accepted_on date,
  add column acceptance_evidence text,
  add constraint studio_income_quote_evidence check (
    (accepted_quote_id is null and accepted_quote_version is null and accepted_on is null and acceptance_evidence is null)
    or (accepted_quote_id is not null and accepted_quote_version is not null and accepted_on is not null
      and char_length(btrim(coalesce(acceptance_evidence, ''))) between 1 and 160
      and project_id is not null and kind = 'invoice')
  );
create unique index studio_income_one_accepted_quote on public.studio_income(accepted_quote_id)
  where accepted_quote_id is not null;
create unique index studio_income_quote_invoice_reference on public.studio_income(lower(btrim(reference)))
  where accepted_quote_id is not null;

alter table public.studio_income_movements drop constraint studio_income_movements_kind_check;
alter table public.studio_income_movements add constraint studio_income_movements_kind_check
  check (kind in ('payment', 'reconciled_payment', 'credit', 'refund'));
alter table public.studio_income_movements
  add column receipt_key text check (receipt_key is null or char_length(receipt_key) between 1 and 160),
  add column reverses_id uuid references public.studio_income_movements(id) on delete restrict,
  add constraint studio_income_refund_evidence
    check ((kind = 'refund') = (reverses_id is not null) and (kind <> 'refund' or receipt_key is not null));
create unique index studio_income_receipt_key on public.studio_income_movements(receipt_key) where receipt_key is not null;
create index studio_income_refund_original on public.studio_income_movements(reverses_id) where reverses_id is not null;

create function public.studio_invoice_accepted_quote(
  p_project uuid, p_quote uuid, p_accepted date, p_evidence text, p_reference text, p_due date
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  source public.studio_quote_documents%rowtype;
  prior public.studio_income%rowtype;
  inserted uuid;
  issue_day date := (now() at time zone 'Europe/London')::date;
begin
  if not coalesce(studio_private.project_staff(true), false) then return null; end if;
  if p_project is null or p_quote is null or p_accepted is null or not isfinite(p_accepted)
    or p_accepted > issue_day
    or (p_due is not null and not isfinite(p_due))
    or char_length(btrim(coalesce(p_evidence, ''))) not between 1 and 160
    or char_length(btrim(coalesce(p_reference, ''))) not between 1 and 40
    or p_evidence ~ '[[:cntrl:]]' or p_reference ~ '[[:cntrl:]]' then return null; end if;

  select q.* into source from public.studio_quote_documents q
    join public.studio_projects p on p.source_enquiry_id = q.enquiry_id
    where q.id = p_quote and p.id = p_project and q.status = 'sent' and q.sent_at is not null
      and q.total_pence > 0 and p_accepted between greatest(q.sent_on, (q.sent_at at time zone 'Europe/London')::date) and q.valid_until
    for update of q;
  if not found then return null; end if;

  select * into prior from public.studio_income where accepted_quote_id = p_quote;
  if found then
    if prior.voided_at is null and prior.project_id = p_project and prior.accepted_on = p_accepted
      and prior.acceptance_evidence = btrim(p_evidence) and prior.reference = btrim(p_reference)
      and prior.due_on is not distinct from p_due then return prior.id; end if;
    return null;
  end if;

  if p_due is not null and p_due < issue_day then return null; end if;
  insert into public.studio_income
    (project_id, customer, reference, amount_pence, issued_on, due_on,
     accepted_quote_id, accepted_quote_version, accepted_on, acceptance_evidence)
  values (p_project, source.client_name, btrim(p_reference), source.total_pence, issue_day, p_due,
    source.id, source.version, p_accepted, btrim(p_evidence))
  returning id into inserted;
  return inserted;
exception when unique_violation then return null;
end;
$$;

create function public.studio_record_invoice_cash(
  p_invoice uuid, p_version integer, p_amount integer, p_effective date, p_evidence text, p_original uuid default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  invoice public.studio_income%rowtype;
  prior public.studio_income_movements%rowtype;
  original public.studio_income_movements%rowtype;
  refund_total bigint;
  net integer;
  identity text := lower(btrim(p_evidence));
  movement uuid;
  event_kind text := case when p_original is null then 'payment' else 'refund' end;
begin
  if not coalesce(studio_private.project_staff(true), false) then return null; end if;
  if p_invoice is null or p_version is null or p_version < 1 or p_amount is null or p_amount not between 1 and 100000000
    or p_effective is null or not isfinite(p_effective) or p_effective > (now() at time zone 'Europe/London')::date
    or char_length(coalesce(identity, '')) not between 1 and 160 or p_evidence ~ '[[:cntrl:]]' then return null; end if;

  -- A stable receipt reference is global in this single-studio ledger. Take
  -- this lock before the invoice lock, including when a replay names another invoice.
  perform pg_advisory_xact_lock(1050630816);
  select * into prior from public.studio_income_movements where receipt_key = identity;
  if found then
    if prior.income_id = p_invoice and prior.amount_pence = p_amount and prior.effective_on = p_effective
      and prior.kind = event_kind and prior.reverses_id is not distinct from p_original then return prior.id; end if;
    return null;
  end if;

  select * into invoice from public.studio_income
    where id = p_invoice and version = p_version and voided_at is null and kind in ('invoice', 'receipt')
      and p_effective >= issued_on for update;
  if not found then return null; end if;
  if p_original is null then
    net := invoice.paid_pence + p_amount;
    if net > invoice.amount_pence then return null; end if;
  else
    select * into original from public.studio_income_movements
      where id = p_original and income_id = p_invoice and kind in ('payment', 'reconciled_payment');
    if not found or p_effective < original.effective_on then return null; end if;
    select coalesce(sum(amount_pence),0) into refund_total from public.studio_income_movements
      where reverses_id = original.id;
    if refund_total + p_amount > original.amount_pence then return null; end if;
    net := invoice.paid_pence - p_amount;
    if net < invoice.credit_pence + invoice.undated_pence then return null; end if;
  end if;

  update public.studio_income set
    paid_pence = net,
    paid_on = case when net = 0 then null when p_original is null then greatest(paid_on, p_effective) else paid_on end,
    status = case when net = 0 then 'due' when net = amount_pence then 'paid' else 'part_paid' end,
    version = version + 1, updated_at = now()
    where id = p_invoice;
  insert into public.studio_income_movements(income_id, kind, amount_pence, effective_on, evidence, receipt_key, reverses_id)
    values (p_invoice, event_kind, p_amount, p_effective, btrim(p_evidence), identity, p_original)
    returning id into movement;
  return movement;
end;
$$;

create or replace function public.studio_income_void(
  income uuid, prior_version integer, reason text
) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  if income is null or prior_version is null or prior_version < 1
    or char_length(btrim(coalesce(reason, ''))) not between 1 and 500 then return false; end if;
  update public.studio_income i set
    status = 'void', voided_at = now(), voided_by = (select auth.uid()),
    void_reason = btrim(reason), version = i.version + 1, updated_at = now()
  where i.id = income and i.version = prior_version and i.voided_at is null and i.paid_pence = 0
    and not exists (select 1 from public.studio_income_movements m where m.income_id = i.id);
  return found;
end;
$$;

-- Lane C defines studio_private.client_project_member(uuid). Only invoices
-- explicitly tied to an accepted quote enter the client view; private drafts,
-- movements, notes and evidence never do.
create function public.studio_client_invoice_summary(p_project uuid)
returns table(invoice_id uuid, reference text, issued_on date, due_on date, total_pence integer,
  settled_pence integer, outstanding_pence integer, status text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.client_project_member(p_project), false) then
    raise exception 'invoice projection unavailable' using errcode = '42501';
  end if;
  return query select i.id, i.reference, i.issued_on, i.due_on, i.amount_pence, i.paid_pence,
    i.amount_pence - i.paid_pence, i.status
    from public.studio_income i where i.project_id = p_project and i.accepted_quote_id is not null
      and i.kind = 'invoice' and i.voided_at is null and i.status <> 'void'
    order by i.issued_on desc, i.id;
end;
$$;

revoke all on function public.studio_invoice_accepted_quote(uuid, uuid, date, text, text, date),
  public.studio_record_invoice_cash(uuid, integer, integer, date, text, uuid),
  public.studio_client_invoice_summary(uuid) from public, anon, authenticated;
grant execute on function public.studio_invoice_accepted_quote(uuid, uuid, date, text, text, date),
  public.studio_record_invoice_cash(uuid, integer, integer, date, text, uuid),
  public.studio_client_invoice_summary(uuid) to authenticated;
