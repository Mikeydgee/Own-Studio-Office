-- Preserve every existing balance. The old paid_on was overwritten on every
-- instalment; it is not evidence for dating the entire historical amount.
alter table public.studio_income
  add column credit_pence integer not null default 0 check (credit_pence between 0 and paid_pence),
  add column undated_pence integer not null default 0 check (undated_pence between 0 and paid_pence - credit_pence);

update public.studio_income set undated_pence = paid_pence
where kind <> 'credit_note' and paid_pence > 0;

create table public.studio_income_movements (
  id uuid primary key default gen_random_uuid(),
  income_id uuid not null references public.studio_income(id) on delete restrict,
  credit_id uuid references public.studio_income(id) on delete restrict,
  kind text not null check (kind in ('payment', 'reconciled_payment', 'credit')),
  amount_pence integer not null check (amount_pence between 1 and 100000000),
  effective_on date not null check (isfinite(effective_on) and effective_on <= (now() at time zone 'Europe/London')::date),
  evidence text check (evidence is null or char_length(btrim(evidence)) between 1 and 160),
  recorded_by uuid default auth.uid() references auth.users(id) on delete set null,
  recorded_at timestamptz not null default now(),
  check ((kind = 'credit') = (credit_id is not null)),
  check (kind <> 'reconciled_payment' or evidence is not null)
);

create index studio_income_movements_income_date on public.studio_income_movements(income_id, effective_on, id);
create index studio_income_movements_credit on public.studio_income_movements(credit_id) where credit_id is not null;

alter table public.studio_income_movements enable row level security;
revoke all on public.studio_income_movements from public, anon, authenticated;
grant select on public.studio_income_movements to authenticated, service_role;
create policy studio_income_movements_read on public.studio_income_movements for select to authenticated
  using ((select studio_private.project_staff(true)));

create or replace function public.studio_income_record_payment(
  income uuid, prior_version integer, amount integer, paid date
) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  if income is null or prior_version is null or prior_version < 1
    or amount is null or amount not between 1 and 100000000
    or paid is null or not isfinite(paid) or paid > (now() at time zone 'Europe/London')::date then return false; end if;

  update public.studio_income
  set paid_pence = paid_pence + amount,
      status = case when paid_pence + amount = amount_pence then 'paid' else 'part_paid' end,
      paid_on = greatest(paid_on, paid), version = version + 1, updated_at = now()
  where id = income and version = prior_version and voided_at is null
    and kind <> 'credit_note' and status in ('due', 'part_paid')
    and paid_pence + amount <= amount_pence and paid >= issued_on;
  if not found then return false; end if;

  insert into public.studio_income_movements (income_id, kind, amount_pence, effective_on)
  values (income, 'payment', amount, paid);
  return true;
end;
$$;

-- Allocate some of an existing undated balance to a dated cash receipt. This
-- does not alter cash received overall, the invoice balance, or its status.
create function public.studio_income_reconcile_payment(
  income uuid, prior_version integer, amount integer, paid date, receipt_evidence text
) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  if income is null or prior_version is null or prior_version < 1
    or amount is null or amount not between 1 and 100000000
    or paid is null or not isfinite(paid) or paid > (now() at time zone 'Europe/London')::date
    or char_length(btrim(coalesce(receipt_evidence, ''))) not between 1 and 160 then return false; end if;

  update public.studio_income
  set undated_pence = undated_pence - amount, version = version + 1, updated_at = now()
  where id = income and version = prior_version and voided_at is null and status <> 'void'
    and kind <> 'credit_note' and undated_pence >= amount and paid >= issued_on;
  if not found then return false; end if;

  insert into public.studio_income_movements (income_id, kind, amount_pence, effective_on, evidence)
  values (income, 'reconciled_payment', amount, paid, btrim(receipt_evidence));
  return true;
end;
$$;

-- Record a credit offset against the selected invoice; this is never cash.
-- Lock both documents before mutating them and reject stale/overspent notes.
create function public.studio_income_apply_credit(
  credit uuid, prior_version integer, target uuid, amount integer, applied date
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  note public.studio_income%rowtype;
  invoice public.studio_income%rowtype;
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  if credit is null or target is null or credit = target or prior_version is null or prior_version < 1
    or amount is null or amount not between 1 and 100000000
    or applied is null or not isfinite(applied) or applied > (now() at time zone 'Europe/London')::date then return false; end if;

  select * into note from public.studio_income
  where id = credit and kind = 'credit_note' and version = prior_version and voided_at is null
    and paid_pence = credit_pence
    and status in ('due', 'part_paid') and applied >= issued_on and amount_pence - paid_pence >= amount
  for update;
  if not found then return false; end if;

  select * into invoice from public.studio_income
  where id = target and kind = 'invoice' and voided_at is null
    and status in ('due', 'part_paid') and applied >= issued_on and amount_pence - paid_pence >= amount
    and project_id is not distinct from note.project_id
    and lower(btrim(customer)) = lower(btrim(note.customer))
  for update;
  if not found then return false; end if;

  update public.studio_income set
    paid_pence = paid_pence + amount, credit_pence = credit_pence + amount,
    paid_on = greatest(paid_on, applied),
    status = case when paid_pence + amount = amount_pence then 'paid' else 'part_paid' end,
    version = version + 1, updated_at = now()
  where id = target;

  update public.studio_income set
    paid_pence = paid_pence + amount, credit_pence = credit_pence + amount,
    paid_on = greatest(paid_on, applied),
    status = case when paid_pence + amount = amount_pence then 'paid' else 'part_paid' end,
    version = version + 1, updated_at = now()
  where id = credit;

  insert into public.studio_income_movements (income_id, credit_id, kind, amount_pence, effective_on)
  values (target, credit, 'credit', amount, applied);
  return true;
end;
$$;

-- Do not silently lose settled cash or an applied credit list by voiding its
-- parent. An audited settlement reversal is a separate workflow.
create or replace function public.studio_income_void(
  income uuid, prior_version integer, reason text
) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  if income is null or prior_version is null or prior_version < 1 then return false; end if;
  if reason is null or char_length(btrim(reason)) not between 1 and 500 then return false; end if;

  update public.studio_income
  set status = 'void', voided_at = now(), voided_by = (select auth.uid()),
      void_reason = btrim(reason), version = version + 1, updated_at = now()
  where id = income and version = prior_version and voided_at is null and paid_pence = 0;
  return found;
end;
$$;

revoke all on function public.studio_income_reconcile_payment(uuid, integer, integer, date, text),
  public.studio_income_apply_credit(uuid, integer, uuid, integer, date) from public, anon, authenticated;
grant execute on function public.studio_income_reconcile_payment(uuid, integer, integer, date, text),
  public.studio_income_apply_credit(uuid, integer, uuid, integer, date) to authenticated, service_role;
