-- Studio income: the owner records what customers owe and what has been paid,
-- so the Desk can answer who owes us and what each project earned. Money stays
-- in pence. Voiding keeps the row so the audit trail is never lost.

create table public.studio_income (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references public.studio_projects(id) on delete set null,
  customer text not null check (char_length(btrim(customer)) between 1 and 160),
  reference text check (reference is null or char_length(btrim(reference)) between 1 and 40),
  kind text not null default 'invoice' check (kind in ('invoice', 'receipt', 'credit_note')),
  status text not null default 'due' check (status in ('due', 'part_paid', 'paid', 'void')),
  amount_pence integer not null check (amount_pence between 0 and 100000000),
  paid_pence integer not null default 0 check (paid_pence between 0 and amount_pence),
  issued_on date not null check (isfinite(issued_on) and issued_on <= (now() at time zone 'Europe/London')::date),
  due_on date check (due_on is null or (isfinite(due_on) and due_on >= issued_on)),
  paid_on date check (paid_on is null or (isfinite(paid_on) and paid_on >= issued_on and paid_on <= (now() at time zone 'Europe/London')::date)),
  notes text check (notes is null or char_length(notes) <= 500),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1 check (version > 0),
  voided_at timestamptz,
  voided_by uuid references auth.users(id) on delete set null,
  void_reason text check (void_reason is null or char_length(btrim(void_reason)) between 1 and 500),
  check (
    (status = 'due' and paid_pence = 0 and paid_on is null)
    or (status = 'part_paid' and paid_pence > 0 and paid_pence < amount_pence)
    or (status = 'paid' and paid_pence = amount_pence and paid_on is not null)
    or status = 'void'
  ),
  check (
    (voided_at is null and voided_by is null and void_reason is null)
    or (voided_at is not null and voided_by is not null and void_reason is not null)
  )
);

create index studio_income_status on public.studio_income (status, due_on)
  where voided_at is null;
create index studio_income_project on public.studio_income (project_id, issued_on desc)
  where voided_at is null;
create index studio_income_issued on public.studio_income (issued_on desc, created_at desc);

alter table public.studio_income enable row level security;
revoke all on public.studio_income from public, anon, authenticated;
grant select on public.studio_income to authenticated;
grant all on public.studio_income to service_role;

-- Money in is owner-only. Staff keep their expense view without seeing income.
create policy studio_income_read on public.studio_income for select to authenticated
using ((select studio_private.project_staff(true)));

create function public.studio_submit_income(
  p_project uuid,
  p_customer text,
  p_reference text,
  p_kind text,
  p_amount integer,
  p_issued date,
  p_due date,
  p_notes text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  created uuid;
begin
  if not coalesce(studio_private.project_staff(true), false) then return null; end if;
  if p_customer is null or char_length(btrim(p_customer)) not between 1 and 160 then return null; end if;
  if p_reference is not null and char_length(btrim(p_reference)) not between 1 and 40 then return null; end if;
  if p_kind is null or p_kind not in ('invoice', 'receipt', 'credit_note') then return null; end if;
  if p_amount is null or p_amount not between 1 and 100000000 then return null; end if;
  if p_issued is null or not isfinite(p_issued)
    or p_issued > (now() at time zone 'Europe/London')::date then return null; end if;
  if p_due is not null and (not isfinite(p_due) or p_due < p_issued) then return null; end if;
  if p_notes is not null and char_length(btrim(p_notes)) > 500 then return null; end if;
  if p_project is not null and not exists (
    select 1 from public.studio_projects p where p.id = p_project
  ) then return null; end if;

  insert into public.studio_income (
    project_id, customer, reference, kind, amount_pence, issued_on, due_on, notes, created_by
  ) values (
    p_project, btrim(p_customer), nullif(btrim(p_reference), ''), p_kind,
    p_amount, p_issued, p_due, nullif(btrim(p_notes), ''), (select auth.uid())
  ) returning id into created;
  return created;
end;
$$;

-- A payment can be part of the amount. The row becomes paid when the total
-- reaches the amount, otherwise it stays part paid until the rest arrives.
create function public.studio_income_record_payment(
  income uuid,
  prior_version integer,
  amount integer,
  paid date
) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  if income is null or prior_version is null or prior_version < 1 then return false; end if;
  if amount is null or amount not between 1 and 100000000 then return false; end if;
  if paid is null or not isfinite(paid) or paid > (now() at time zone 'Europe/London')::date then return false; end if;

  update public.studio_income
  set paid_pence = paid_pence + amount,
      status = case when paid_pence + amount = amount_pence then 'paid' else 'part_paid' end,
      paid_on = paid,
      version = version + 1,
      updated_at = now()
  where id = income and version = prior_version and voided_at is null
    and status in ('due', 'part_paid')
    and paid_pence + amount <= amount_pence
    and paid >= issued_on;
  return found;
end;
$$;

create function public.studio_income_void(
  income uuid,
  prior_version integer,
  reason text
) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  if income is null or prior_version is null or prior_version < 1 then return false; end if;
  if reason is null or char_length(btrim(reason)) not between 1 and 500 then return false; end if;

  update public.studio_income
  set status = 'void', voided_at = now(), voided_by = (select auth.uid()),
      void_reason = btrim(reason), version = version + 1, updated_at = now()
  where id = income and version = prior_version and voided_at is null;
  return found;
end;
$$;

revoke all on function public.studio_submit_income(uuid, text, text, text, integer, date, date, text),
  public.studio_income_record_payment(uuid, integer, integer, date),
  public.studio_income_void(uuid, integer, text)
  from public, anon, authenticated;
grant execute on function public.studio_submit_income(uuid, text, text, text, integer, date, date, text),
  public.studio_income_record_payment(uuid, integer, integer, date),
  public.studio_income_void(uuid, integer, text)
  to authenticated, service_role;
