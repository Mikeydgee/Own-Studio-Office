-- A historical allocation uses the same receipt identity as dated new cash.
-- Do not infer IDs from older descriptive evidence or migrate them silently.
create or replace function public.studio_income_reconcile_payment(
  income uuid, prior_version integer, amount integer, paid date, receipt_evidence text
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  identity text := lower(btrim(receipt_evidence));
  previous public.studio_income_movements%rowtype;
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  if income is null or prior_version is null or prior_version < 1
    or amount is null or amount not between 1 and 100000000
    or paid is null or not isfinite(paid) or paid > (now() at time zone 'Europe/London')::date
    or char_length(coalesce(identity, '')) not between 1 and 160 or receipt_evidence ~ '[[:cntrl:]]' then return false; end if;

  perform pg_advisory_xact_lock(1050630816);
  select * into previous from public.studio_income_movements where receipt_key = identity;
  if found then
    return previous.income_id = income and previous.amount_pence = amount
      and previous.effective_on = paid and previous.kind = 'reconciled_payment';
  end if;

  update public.studio_income
  set undated_pence = undated_pence - amount, version = version + 1, updated_at = now()
  where id = income and version = prior_version and voided_at is null and status <> 'void'
    and kind <> 'credit_note' and undated_pence >= amount and paid >= issued_on;
  if not found then return false; end if;

  insert into public.studio_income_movements (income_id, kind, amount_pence, effective_on, evidence, receipt_key)
  values (income, 'reconciled_payment', amount, paid, btrim(receipt_evidence), identity);
  return true;
end;
$$;
