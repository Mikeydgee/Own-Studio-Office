-- An owner can record one whole-quote invoice OR an evidenced, fixed schedule
-- of dated milestone invoices. Recording a schedule creates no invoices.
create table public.studio_milestone_invoice_plans (
  quote_id uuid primary key references public.studio_quote_documents(id) on delete restrict,
  project_id uuid not null references public.studio_projects(id) on delete restrict,
  quote_version integer not null,
  accepted_on date not null,
  acceptance_evidence text not null check (char_length(btrim(acceptance_evidence)) between 1 and 160),
  agreed_items jsonb not null check (jsonb_typeof(agreed_items) = 'array'),
  recorded_by uuid default auth.uid() references auth.users(id) on delete set null,
  recorded_at timestamptz not null default now()
);

create table public.studio_milestone_invoice_items (
  quote_id uuid not null references public.studio_milestone_invoice_plans(quote_id) on delete restrict,
  sequence integer not null check (sequence between 1 and 6),
  label text not null check (char_length(btrim(label)) between 1 and 100),
  amount_pence integer not null check (amount_pence between 1 and 100000000),
  due_on date not null check (isfinite(due_on)),
  primary key (quote_id, sequence)
);

alter table public.studio_milestone_invoice_plans enable row level security;
alter table public.studio_milestone_invoice_items enable row level security;
revoke all on public.studio_milestone_invoice_plans, public.studio_milestone_invoice_items from public, anon, authenticated;
grant select on public.studio_milestone_invoice_plans, public.studio_milestone_invoice_items to authenticated, service_role;
create policy studio_milestone_plans_owner on public.studio_milestone_invoice_plans for select to authenticated
  using ((select studio_private.project_staff(true)));
create policy studio_milestone_items_owner on public.studio_milestone_invoice_items for select to authenticated
  using ((select studio_private.project_staff(true)));

alter table public.studio_income
  add column accepted_milestone_sequence integer,
  add constraint studio_income_milestone_quote_required check (
    accepted_milestone_sequence is null or accepted_quote_id is not null),
  add constraint studio_income_milestone_item foreign key (accepted_quote_id,accepted_milestone_sequence)
    references public.studio_milestone_invoice_items(quote_id,sequence) on delete restrict;
drop index public.studio_income_one_accepted_quote;
create unique index studio_income_one_whole_quote on public.studio_income(accepted_quote_id)
  where accepted_quote_id is not null and accepted_milestone_sequence is null;
create unique index studio_income_one_milestone on public.studio_income(accepted_quote_id,accepted_milestone_sequence)
  where accepted_milestone_sequence is not null;

create function studio_private.guard_quote_milestone_invoice()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.accepted_quote_id is null then return new; end if;
  perform 1 from public.studio_quote_documents q where q.id = new.accepted_quote_id for update;
  if new.accepted_milestone_sequence is null then
    if exists (select 1 from public.studio_milestone_invoice_plans p where p.quote_id = new.accepted_quote_id) then
      raise exception 'Quote already has an invoice schedule' using errcode = '23514';
    end if;
  elsif not exists (
    select 1 from public.studio_milestone_invoice_plans p
    join public.studio_milestone_invoice_items m on m.quote_id = p.quote_id
    where p.quote_id = new.accepted_quote_id and m.sequence = new.accepted_milestone_sequence
      and p.project_id = new.project_id and p.quote_version = new.accepted_quote_version
      and p.accepted_on = new.accepted_on and p.acceptance_evidence = new.acceptance_evidence
      and m.amount_pence = new.amount_pence and m.due_on = new.due_on
      and new.issued_on between p.accepted_on and m.due_on
  ) or exists (
    select 1 from public.studio_income i where i.accepted_quote_id = new.accepted_quote_id and i.accepted_milestone_sequence is null
  ) then
    raise exception 'No matching agreed milestone' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function studio_private.guard_quote_milestone_invoice() from public, anon, authenticated;
create trigger studio_income_quote_mode before insert on public.studio_income
  for each row execute function studio_private.guard_quote_milestone_invoice();

create function public.studio_record_quote_milestones(
  p_project uuid,p_quote uuid,p_accepted date,p_evidence text,p_items jsonb
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  source public.studio_quote_documents%rowtype;
  prior public.studio_milestone_invoice_plans%rowtype;
  item jsonb;
  normalized jsonb := '[]'::jsonb;
  due date;
  previous_due date := p_accepted;
  item_amount integer;
  sum_pence bigint := 0;
begin
  if not coalesce(studio_private.project_staff(true),false) then return null; end if;
  if p_project is null or p_quote is null or p_accepted is null or not isfinite(p_accepted)
    or p_accepted > (now() at time zone 'Europe/London')::date
    or char_length(btrim(coalesce(p_evidence,''))) not between 1 and 160
    or p_evidence ~ '[[:cntrl:]]' or p_items is null or jsonb_typeof(p_items) <> 'array' then return null; end if;
  if jsonb_array_length(p_items) not between 2 and 6 then return null; end if;
  select q.* into source from public.studio_quote_documents q
    join public.studio_projects p on p.source_enquiry_id=q.enquiry_id
    where q.id=p_quote and p.id=p_project and q.status='sent' and q.sent_at is not null
      and p_accepted between greatest(q.sent_on,(q.sent_at at time zone 'Europe/London')::date) and q.valid_until
    for update of q;
  if not found then return null; end if;

  for item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(item) <> 'object' or jsonb_typeof(item->'label') is distinct from 'string'
      or char_length(btrim(coalesce(item->>'label',''))) not between 1 and 100 or (item->>'label') ~ '[[:cntrl:]]'
      or jsonb_typeof(item->'amount_pence') is distinct from 'number'
      or coalesce(item->>'amount_pence','') !~ '^[1-9][0-9]{0,8}$'
      or coalesce(item->>'due_on','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return null; end if;
    item_amount := (item->>'amount_pence')::integer;
    due := (item->>'due_on')::date;
    if item_amount > 100000000 or not isfinite(due) or due < previous_due then return null; end if;
    sum_pence := sum_pence + item_amount;
    previous_due := due;
    normalized := normalized || jsonb_build_array(jsonb_build_object(
      'label',btrim(item->>'label'),'amount_pence',item_amount,'due_on',due));
  end loop;
  if sum_pence <> source.total_pence then return null; end if;

  select * into prior from public.studio_milestone_invoice_plans where quote_id=p_quote;
  if found then
    if prior.project_id=p_project and prior.accepted_on=p_accepted and prior.acceptance_evidence=btrim(p_evidence)
      and prior.agreed_items=normalized then return p_quote; end if;
    return null;
  end if;
  if exists (select 1 from public.studio_income i where i.accepted_quote_id=p_quote) then return null; end if;

  insert into public.studio_milestone_invoice_plans(quote_id,project_id,quote_version,accepted_on,acceptance_evidence,agreed_items)
    values(p_quote,p_project,source.version,p_accepted,btrim(p_evidence),normalized);
  insert into public.studio_milestone_invoice_items(quote_id,sequence,label,amount_pence,due_on)
    select p_quote, ordinal::integer, value->>'label', (value->>'amount_pence')::integer, (value->>'due_on')::date
    from jsonb_array_elements(normalized) with ordinality line(value,ordinal);
  return p_quote;
exception when data_exception or unique_violation then return null;
end;
$$;

create function public.studio_record_milestone_invoice(
  p_project uuid,p_quote uuid,p_sequence integer,p_reference text,p_issued date
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  plan public.studio_milestone_invoice_plans%rowtype;
  item public.studio_milestone_invoice_items%rowtype;
  prior public.studio_income%rowtype;
  customer_name text;
  recorded uuid;
begin
  if not coalesce(studio_private.project_staff(true),false) then return null; end if;
  if p_issued is null or not isfinite(p_issued) or p_issued > (now() at time zone 'Europe/London')::date
    or char_length(btrim(coalesce(p_reference,''))) not between 1 and 40 or p_reference ~ '[[:cntrl:]]' then return null; end if;
  select q.client_name into customer_name from public.studio_quote_documents q where q.id=p_quote for update;
  if not found then return null; end if;
  select * into plan from public.studio_milestone_invoice_plans p where p.quote_id=p_quote and p.project_id=p_project;
  if not found or p_issued < plan.accepted_on then return null; end if;
  select * into item from public.studio_milestone_invoice_items m where m.quote_id=p_quote and m.sequence=p_sequence;
  if not found or p_issued > item.due_on then return null; end if;
  select * into prior from public.studio_income i where i.accepted_quote_id=p_quote and i.accepted_milestone_sequence=p_sequence;
  if found then
    if prior.voided_at is null and prior.reference=btrim(p_reference) and prior.issued_on=p_issued then return prior.id; end if;
    return null;
  end if;
  insert into public.studio_income(project_id,customer,reference,amount_pence,issued_on,due_on,
    accepted_quote_id,accepted_quote_version,accepted_on,acceptance_evidence,accepted_milestone_sequence)
  values(p_project,customer_name,btrim(p_reference),item.amount_pence,p_issued,item.due_on,
    p_quote,plan.quote_version,plan.accepted_on,plan.acceptance_evidence,p_sequence) returning id into recorded;
  return recorded;
exception when unique_violation or check_violation then return null;
end;
$$;

revoke all on function public.studio_record_quote_milestones(uuid,uuid,date,text,jsonb),
  public.studio_record_milestone_invoice(uuid,uuid,integer,text,date) from public,anon,authenticated;
grant execute on function public.studio_record_quote_milestones(uuid,uuid,date,text,jsonb),
  public.studio_record_milestone_invoice(uuid,uuid,integer,text,date) to authenticated;

create or replace function public.studio_invoice_accepted_quote(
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

  if exists (select 1 from public.studio_milestone_invoice_plans p where p.quote_id = p_quote) then return null; end if;
  select * into prior from public.studio_income where accepted_quote_id = p_quote and accepted_milestone_sequence is null;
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
