-- Studio finance: staff submit a commitment or invoice; owners see the whole
-- ledger and record invoice and payment dates. All money stays in pence.
-- Voiding keeps the row so the audit trail is never lost.

create table public.studio_expenses (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references public.studio_projects(id) on delete set null,
  sourcing_item_id uuid references public.studio_sourcing_items(id) on delete set null,
  decision_id uuid references public.studio_project_decisions(id) on delete set null,
  supplier text not null check (char_length(btrim(supplier)) between 1 and 160),
  reference text not null check (char_length(btrim(reference)) between 1 and 120),
  category text not null check (category in ('materials', 'delivery', 'subcontractor', 'travel', 'software', 'office', 'other')),
  document_date date not null check (isfinite(document_date) and document_date <= (now() at time zone 'Europe/London')::date),
  amount_pence integer not null check (amount_pence between 1 and 100000000),
  vat_pence integer not null default 0 check (vat_pence between 0 and amount_pence),
  status text not null default 'committed' check (status in ('committed', 'invoiced', 'paid')),
  paid_on date check (paid_on is null or (isfinite(paid_on) and paid_on <= (now() at time zone 'Europe/London')::date)),
  receipt_url text check (receipt_url is null or (char_length(receipt_url) <= 2048 and receipt_url ~ '^https://[^[:space:]]+$')),
  notes text check (notes is null or char_length(notes) <= 1000),
  submitted_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1 check (version > 0),
  voided_at timestamptz,
  voided_by uuid references auth.users(id) on delete set null,
  void_reason text check (void_reason is null or char_length(btrim(void_reason)) between 1 and 500),
  check (
    (status = 'committed' and paid_on is null)
    or (status = 'invoiced' and paid_on is null)
    or (status = 'paid' and paid_on is not null and paid_on >= document_date)
  ),
  check (
    (voided_at is null and voided_by is null and void_reason is null)
    or (voided_at is not null and voided_by is not null and void_reason is not null)
  )
);

create index studio_expenses_ledger on public.studio_expenses (document_date desc, created_at desc)
  where voided_at is null;
create index studio_expenses_project on public.studio_expenses (project_id, document_date desc)
  where voided_at is null;
create index studio_expenses_submitted on public.studio_expenses (submitted_by, created_at desc);
create index studio_expenses_status on public.studio_expenses (status, document_date desc)
  where voided_at is null;

alter table public.studio_expenses enable row level security;
revoke all on public.studio_expenses from public, anon, authenticated;
grant select on public.studio_expenses to authenticated;
grant all on public.studio_expenses to service_role;

-- Owners see the whole ledger. Staff see only the rows they submitted, so a
-- receipt can be acknowledged without exposing the studio's finances.
create policy studio_expenses_read on public.studio_expenses for select to authenticated
using (
  (select studio_private.project_staff())
  and ((select studio_private.project_staff(true)) or submitted_by = (select auth.uid()))
);

create function public.studio_submit_expense(
  p_project uuid,
  p_sourcing uuid,
  p_decision uuid,
  p_supplier text,
  p_reference text,
  p_category text,
  p_document_date date,
  p_amount integer,
  p_vat integer,
  p_status text,
  p_receipt_url text,
  p_notes text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  created uuid;
begin
  if not coalesce(studio_private.project_staff(), false) then return null; end if;
  if p_supplier is null or char_length(btrim(p_supplier)) not between 1 and 160 then return null; end if;
  if p_reference is null or char_length(btrim(p_reference)) not between 1 and 120 then return null; end if;
  if p_category is null or p_category not in ('materials', 'delivery', 'subcontractor', 'travel', 'software', 'office', 'other') then
    return null;
  end if;
  if p_document_date is null or not isfinite(p_document_date)
    or p_document_date > (now() at time zone 'Europe/London')::date then return null; end if;
  if p_amount is null or p_amount not between 1 and 100000000 then return null; end if;
  if p_vat is null or p_vat not between 0 and p_amount then return null; end if;
  if p_status is null or p_status not in ('committed', 'invoiced') then return null; end if;
  if p_receipt_url is not null and (
    char_length(btrim(p_receipt_url)) > 2048 or btrim(p_receipt_url) !~ '^https://[^[:space:]]+$'
  ) then return null; end if;
  if p_notes is not null and char_length(btrim(p_notes)) > 1000 then return null; end if;

  if p_project is null then
    if p_sourcing is not null or p_decision is not null then return null; end if;
  elsif not exists (select 1 from public.studio_projects p where p.id = p_project) then
    return null;
  end if;

  if p_sourcing is not null and not exists (
    select 1 from public.studio_sourcing_items i
    where i.id = p_sourcing and i.project_id = p_project and i.status in ('approved', 'ordered')
  ) then return null; end if;

  if p_decision is not null and not exists (
    select 1 from public.studio_project_decisions d
    where d.id = p_decision and d.project_id = p_project and d.status = 'approved'
  ) then return null; end if;

  insert into public.studio_expenses (
    project_id, sourcing_item_id, decision_id, supplier, reference, category,
    document_date, amount_pence, vat_pence, status, receipt_url, notes, submitted_by
  ) values (
    p_project, p_sourcing, p_decision, btrim(p_supplier), btrim(p_reference), p_category,
    p_document_date, p_amount, p_vat, p_status, nullif(btrim(p_receipt_url), ''),
    nullif(btrim(p_notes), ''), (select auth.uid())
  ) returning id into created;
  return created;
end;
$$;

create function public.studio_expense_mark_invoiced(
  expense uuid,
  prior_version integer,
  invoice_date date
) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  if expense is null or prior_version is null or prior_version < 1 then return false; end if;
  if invoice_date is null or not isfinite(invoice_date)
    or invoice_date > (now() at time zone 'Europe/London')::date then return false; end if;

  update public.studio_expenses
  set status = 'invoiced', document_date = invoice_date, version = version + 1, updated_at = now()
  where id = expense and version = prior_version and voided_at is null
    and status = 'committed' and invoice_date >= document_date;
  return found;
end;
$$;

create function public.studio_expense_mark_paid(
  expense uuid,
  prior_version integer,
  paid date
) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  if expense is null or prior_version is null or prior_version < 1 then return false; end if;
  if paid is null or not isfinite(paid) or paid > (now() at time zone 'Europe/London')::date then return false; end if;

  update public.studio_expenses
  set status = 'paid', paid_on = paid, version = version + 1, updated_at = now()
  where id = expense and version = prior_version and voided_at is null
    and status in ('committed', 'invoiced') and paid >= document_date;
  return found;
end;
$$;

create function public.studio_expense_void(
  expense uuid,
  prior_version integer,
  reason text
) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  if expense is null or prior_version is null or prior_version < 1 then return false; end if;
  if reason is null or char_length(btrim(reason)) not between 1 and 500 then return false; end if;

  update public.studio_expenses
  set voided_at = now(), voided_by = (select auth.uid()), void_reason = btrim(reason),
      version = version + 1, updated_at = now()
  where id = expense and version = prior_version and voided_at is null;
  return found;
end;
$$;

revoke all on function public.studio_submit_expense(uuid, uuid, uuid, text, text, text, date, integer, integer, text, text, text),
  public.studio_expense_mark_invoiced(uuid, integer, date),
  public.studio_expense_mark_paid(uuid, integer, date),
  public.studio_expense_void(uuid, integer, text)
  from public, anon, authenticated;
grant execute on function public.studio_submit_expense(uuid, uuid, uuid, text, text, text, date, integer, integer, text, text, text),
  public.studio_expense_mark_invoiced(uuid, integer, date),
  public.studio_expense_mark_paid(uuid, integer, date),
  public.studio_expense_void(uuid, integer, text)
  to authenticated, service_role;
