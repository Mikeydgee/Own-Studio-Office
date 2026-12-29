-- Add or replace a receipt link on an expense. The studio owner can edit any
-- non-voided row; the member who submitted a row can add or fix its receipt
-- link. Amounts, status, payment and void actions stay owner-only.

create function public.studio_expense_set_receipt(
  p_expense uuid,
  p_prior_version integer,
  p_receipt_url text
) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(), false) then return false; end if;
  if p_expense is null or p_prior_version is null or p_prior_version < 1 then return false; end if;
  if p_receipt_url is null or char_length(btrim(p_receipt_url)) > 2048
    or btrim(p_receipt_url) !~ '^https://[^[:space:]]+$' then return false; end if;

  update public.studio_expenses
  set receipt_url = btrim(p_receipt_url), version = version + 1, updated_at = now()
  where id = p_expense and version = p_prior_version and voided_at is null
    and (
      coalesce(studio_private.project_staff(true), false)
      or submitted_by = (select auth.uid())
    );
  return found;
end;
$$;

revoke all on function public.studio_expense_set_receipt(uuid, integer, text)
  from public, anon, authenticated;
grant execute on function public.studio_expense_set_receipt(uuid, integer, text)
  to authenticated, service_role;
