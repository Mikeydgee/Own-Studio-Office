-- Source-linked procurement. Relationships supplement, never rewrite, the
-- approval snapshot, supplier order fields, or accounting records.
create table public.studio_sourcing_substitutions (
  project_id uuid not null references public.studio_projects(id) on delete restrict,
  original_item uuid primary key references public.studio_sourcing_items(id) on delete restrict,
  replacement_item uuid not null unique references public.studio_sourcing_items(id) on delete restrict,
  replacement_revision integer not null,
  reason text not null check (char_length(btrim(reason)) between 1 and 500),
  recorded_by uuid default auth.uid() references auth.users(id) on delete set null,
  recorded_at timestamptz not null default now(),
  check (original_item <> replacement_item)
);
alter table public.studio_sourcing_substitutions enable row level security;
revoke all on public.studio_sourcing_substitutions from public, anon, authenticated;
grant select on public.studio_sourcing_substitutions to authenticated, service_role;
create policy studio_sourcing_substitutions_read on public.studio_sourcing_substitutions for select to authenticated
  using ((select studio_private.project_staff(true)));

create function public.studio_record_sourcing_substitution(
  p_project uuid, p_original uuid, p_replacement uuid, p_reason text
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  current_revision integer;
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  if p_original is null or p_replacement is null or p_original = p_replacement
    or char_length(btrim(coalesce(p_reason, ''))) not between 1 and 500 then return false; end if;
  perform 1 from public.studio_sourcing_items i where i.id in (p_original, p_replacement) order by i.id for update;

  if exists (
    select 1 from public.studio_sourcing_substitutions s where s.project_id = p_project
      and s.original_item = p_original and s.replacement_item = p_replacement and s.reason = btrim(p_reason)
  ) then return true; end if;
  if not exists (
    select 1 from public.studio_sourcing_items i where i.id = p_original and i.project_id = p_project
      and i.voided_at is not null and i.delivery_confirmed_on is null
  ) then return false; end if;
  if exists (
    select 1 from public.studio_sourcing_substitutions s where s.original_item = p_replacement
  ) then return false; end if;

  select d.revision into current_revision
    from public.studio_sourcing_items i join public.studio_sourcing_decisions d
      on d.item_id = i.id and d.revision = i.decision_revision and d.outcome = 'approved'
    where i.id = p_replacement and i.project_id = p_project and i.voided_at is null
      and i.terms_revision = d.revision;
  if not found then return false; end if;

  insert into public.studio_sourcing_substitutions (project_id, original_item, replacement_item, replacement_revision, reason)
    values (p_project, p_original, p_replacement, current_revision, btrim(p_reason));
  return true;
exception when unique_violation then return false;
end;
$$;

create function public.studio_commercial_supplier_trace(p_project uuid)
returns table(item_id uuid, title text, supplier text, decision_revision integer, approved_at timestamptz,
  order_ref text, order_on date, delivery_on date, ordered_pence bigint, invoiced_pence bigint,
  paid_pence bigint, remaining_pence bigint, invoices jsonb, replaces uuid, replaced_by uuid,
  voided boolean, state text)
language sql stable security definer set search_path = '' as $$
  select i.id, i.title, i.supplier, d.revision, d.decided_at, i.order_ref, i.committed_on, i.delivery_confirmed_on,
    costs.ordered, coalesce(exp.invoiced, 0), coalesce(exp.paid, 0),
    case when i.voided_at is not null or next.replacement_item is not null or costs.ordered is null then 0
      else greatest(0, costs.ordered - coalesce(exp.invoiced, 0)) end,
    coalesce(exp.invoices, '[]'::jsonb), previous.original_item, next.replacement_item, i.voided_at is not null, i.status
  from public.studio_sourcing_items i
  left join public.studio_sourcing_decisions d on d.item_id = i.id and d.revision = i.decision_revision and
    d.revision = i.terms_revision and d.outcome = 'approved'
  left join public.studio_sourcing_substitutions next on next.original_item = i.id and next.project_id = i.project_id
  left join public.studio_sourcing_substitutions previous on previous.replacement_item = i.id and previous.project_id = i.project_id
  cross join lateral (
    select case when i.committed_on is not null and d.shown_terms->>'price_pence' ~ '^[0-9]{1,9}$'
        and d.shown_terms->>'quantity' ~ '^[0-9]{1,6}$'
      then (d.shown_terms->>'price_pence')::bigint * (d.shown_terms->>'quantity')::bigint end as ordered
  ) costs
  left join lateral (
    select sum(e.amount_pence)::bigint as invoiced,
      sum(e.amount_pence) filter (where e.status = 'paid')::bigint as paid,
      jsonb_agg(jsonb_build_object('id', e.id, 'reference', e.reference, 'amount_pence', e.amount_pence,
        'status', e.status, 'document_date', e.document_date) order by e.document_date, e.id) as invoices
    from public.studio_expenses e where e.sourcing_item_id = i.id and e.project_id = i.project_id
      and e.status in ('invoiced','paid') and e.voided_at is null
  ) exp on true
  where i.project_id = p_project and coalesce(studio_private.project_staff(true), false)
  order by i.committed_on desc nulls last, i.id
$$;

-- Receipt view reports provider-signed delivery state separately from the
-- original acceptance and booking/calendar history. No address/body/token.
create function public.studio_booking_mail_receipts(p_bookings uuid[])
returns table(booking_id uuid, outbox_id uuid, mail_kind text, status text, provider_accepted boolean,
  sent_at timestamptz, delivery_status text, delivery_event_at timestamptz, approved_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select b.id, o.id,
    case when t.source_event = 'booking-mail:' || b.id || ':confirmed' then 'confirmed'
      when t.source_event = 'booking-mail:' || b.id || ':cancelled' then 'cancelled'
      when t.source_event like 'booking-reschedule-accepted:' || b.id || ':%' then 'reschedule_accepted'
      else 'reschedule_declined' end,
    o.status, o.provider_id is not null, o.sent_at, o.delivery_status, o.delivery_event_at, o.approved_at
  from public.studio_bookings b
  join public.studio_tasks t on t.source_event in ('booking-mail:' || b.id || ':confirmed','booking-mail:' || b.id || ':cancelled')
    or t.source_event like 'booking-reschedule-accepted:' || b.id || ':%'
    or t.source_event like 'booking-reschedule-declined:' || b.id || ':%'
  join public.studio_outbox o on o.task_id = t.id
  where b.id = any(p_bookings) and cardinality(p_bookings) between 1 and 25 and coalesce(studio_private.project_staff(true), false)
  order by o.approved_at desc, o.id
$$;

revoke all on function public.studio_record_sourcing_substitution(uuid,uuid,uuid,text),
  public.studio_commercial_supplier_trace(uuid), public.studio_booking_mail_receipts(uuid[])
  from public, anon, authenticated;
grant execute on function public.studio_record_sourcing_substitution(uuid,uuid,uuid,text),
  public.studio_commercial_supplier_trace(uuid), public.studio_booking_mail_receipts(uuid[])
  to authenticated;
