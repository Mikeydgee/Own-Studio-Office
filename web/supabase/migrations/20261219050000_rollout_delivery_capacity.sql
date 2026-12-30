-- F17 supplier offers, F18 capacity, F19 procurement watch, F20 client updates.

create table public.studio_supplier_offer (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  supplier_ref text not null,
  supplier_name text,
  document_hash text not null,
  revision integer not null default 1 check (revision > 0),
  currency text not null default 'GBP' check (char_length(currency) = 3),
  expires_on date,
  vat_included boolean,
  delivery_pence integer check (delivery_pence is null or delivery_pence >= 0),
  shared_delivery_basis text,
  lead_days integer check (lead_days is null or lead_days >= 0),
  calendar_basis text check (calendar_basis in ('calendar', 'working')),
  status text not null default 'draft' check (status in ('draft', 'verified', 'expired', 'superseded')),
  verified_by uuid references auth.users(id),
  verified_at timestamptz,
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, supplier_ref, document_hash, revision)
);

create table public.studio_offer_line (
  id uuid primary key default gen_random_uuid(),
  offer_id uuid not null references public.studio_supplier_offer(id) on delete cascade,
  requirement_id uuid,
  sku text,
  description text,
  finish text,
  dimensions text,
  quantity numeric(12, 4) not null check (quantity > 0),
  unit text,
  unit_basis text not null default 'unit' check (unit_basis in ('unit', 'pack')),
  pack_size numeric(12, 4) check (pack_size is null or pack_size > 0),
  unit_price_pence integer not null check (unit_price_pence >= 0),
  discount_bps integer not null default 0 check (discount_bps between 0 and 10000),
  vat_bps integer check (vat_bps is null or vat_bps between 0 and 10000),
  vat_known boolean not null default false,
  vat_included boolean,
  delivery_alloc_pence integer not null default 0 check (delivery_alloc_pence >= 0),
  exchange_rate_bps integer check (exchange_rate_bps is null or exchange_rate_bps > 0),
  lead_days integer check (lead_days is null or lead_days >= 0),
  calendar_basis text check (calendar_basis in ('calendar', 'working')),
  evidence jsonb not null default '{}'::jsonb,
  verified_by uuid references auth.users(id),
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  unique (offer_id, requirement_id, sku)
);

create table public.studio_capacity_rule (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references auth.users(id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6),
  effective_from date not null,
  effective_to date,
  start_minute smallint not null check (start_minute between 0 and 1440),
  end_minute smallint not null check (end_minute between 0 and 1440),
  skills text[] not null default '{}'::text[],
  reserve_bps integer not null default 0 check (reserve_bps between 0 and 10000),
  weekly_minutes integer check (weekly_minutes is null or weekly_minutes >= 0),
  working_days smallint[] not null default '{1,2,3,4,5}'::smallint[],
  leave_minutes integer not null default 0 check (leave_minutes >= 0),
  travel_minutes integer not null default 0 check (travel_minutes >= 0),
  admin_minutes integer not null default 0 check (admin_minutes >= 0),
  contingency_minutes integer not null default 0 check (contingency_minutes >= 0),
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (member_id, weekday, effective_from),
  constraint studio_capacity_rule_minutes check (end_minute > start_minute),
  constraint studio_capacity_rule_dates check (effective_to is null or effective_to >= effective_from)
);

create table public.studio_capacity_block (
  id uuid primary key default gen_random_uuid(),
  origin text not null check (origin in ('calendar', 'leave', 'travel', 'admin', 'booking', 'manual')),
  external_id text,
  member_id uuid not null references auth.users(id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  project_ref uuid,
  title text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint studio_capacity_block_range check (ends_at > starts_at)
);

create unique index studio_capacity_block_source_idx
  on public.studio_capacity_block (origin, coalesce(external_id, ''), member_id, starts_at);
create index studio_capacity_block_member_idx on public.studio_capacity_block (member_id, starts_at);

create table public.studio_allocation (
  id uuid primary key default gen_random_uuid(),
  scenario_id uuid not null,
  effort_ref uuid not null,
  member_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  starts_at timestamptz,
  ends_at timestamptz,
  minutes integer not null check (minutes >= 0),
  project_id uuid references public.studio_projects(id) on delete cascade,
  stage text,
  state text not null default 'planned' check (state in ('planned', 'confirmed', 'tentative', 'expired')),
  expires_at timestamptz,
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (scenario_id, effort_ref, member_id, day)
);

create table public.studio_procurement_watch (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.studio_sourcing_items(id) on delete cascade,
  terms_revision integer not null,
  risk_kind text not null check (risk_kind in ('missing_quote', 'order_cutoff', 'dispatch_unconfirmed', 'arrival_late', 'unknown_lead')),
  trigger_on date,
  evidence_ref text,
  last_contact timestamptz,
  state text not null default 'open' check (state in ('open', 'resolved', 'dismissed')),
  state_key text,
  affected_work jsonb not null default '{}'::jsonb,
  cost_exposure_pence integer,
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index studio_procurement_watch_open_idx
  on public.studio_procurement_watch (item_id, terms_revision, risk_kind) where state = 'open';

create table public.studio_update_pack (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  period_end date not null,
  evidence_hash text not null,
  version integer not null default 1 check (version > 0),
  state text not null default 'draft' check (state in ('draft', 'review', 'approved', 'published', 'superseded')),
  audience_hash text,
  email_preview text,
  portal_preview text,
  evidence jsonb not null default '{}'::jsonb,
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, period_end, version)
);

create table public.studio_update_delivery (
  id uuid primary key default gen_random_uuid(),
  pack_id uuid not null references public.studio_update_pack(id) on delete cascade,
  channel text not null check (channel in ('email', 'portal')),
  audience_hash text,
  receipt_ref text,
  status text not null default 'queued' check (status in ('queued', 'sent', 'delivered', 'failed', 'skipped')),
  attempted_at timestamptz,
  delivered_at timestamptz,
  failure_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (pack_id, channel)
);

create or replace function studio_private.rollout_guard_update_pack()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if current_user not in ('service_role', 'postgres')
    and (new.state in ('approved', 'published') or new.approved_by is not null)
    and not coalesce(studio_private.project_staff(true), false) then
    raise exception 'owner approval required for client update';
  end if;
  return new;
end;
$$;

alter table public.studio_supplier_offer enable row level security;
alter table public.studio_offer_line enable row level security;
alter table public.studio_capacity_rule enable row level security;
alter table public.studio_capacity_block enable row level security;
alter table public.studio_allocation enable row level security;
alter table public.studio_procurement_watch enable row level security;
alter table public.studio_update_pack enable row level security;
alter table public.studio_update_delivery enable row level security;

revoke all on public.studio_supplier_offer, public.studio_offer_line, public.studio_capacity_rule,
  public.studio_capacity_block, public.studio_allocation, public.studio_procurement_watch,
  public.studio_update_pack, public.studio_update_delivery from public, anon, authenticated;

grant select, insert, update on public.studio_supplier_offer, public.studio_offer_line,
  public.studio_procurement_watch, public.studio_update_pack to authenticated;
grant select on public.studio_capacity_rule, public.studio_capacity_block, public.studio_allocation to authenticated;
grant insert, update on public.studio_capacity_rule, public.studio_capacity_block, public.studio_allocation to authenticated;
grant select, insert, update on public.studio_update_delivery to authenticated;
grant all on public.studio_supplier_offer, public.studio_offer_line, public.studio_capacity_rule,
  public.studio_capacity_block, public.studio_allocation, public.studio_procurement_watch,
  public.studio_update_pack, public.studio_update_delivery to service_role;

do $$
declare t text;
begin
  foreach t in array array['studio_supplier_offer', 'studio_offer_line', 'studio_procurement_watch', 'studio_update_pack'] loop
    execute format('create policy %I on public.%I for select to authenticated using ((select studio_private.rollout_staff()))', t || '_staff_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select studio_private.rollout_staff()))', t || '_staff_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select studio_private.rollout_staff())) with check ((select studio_private.rollout_staff()))', t || '_staff_update', t);
  end loop;
  foreach t in array array['studio_capacity_rule', 'studio_capacity_block', 'studio_allocation'] loop
    execute format('create policy %I on public.%I for select to authenticated using ((select studio_private.rollout_staff()))', t || '_staff_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select studio_private.rollout_owner()))', t || '_owner_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select studio_private.rollout_owner())) with check ((select studio_private.rollout_owner()))', t || '_owner_update', t);
  end loop;
  foreach t in array array['studio_update_delivery'] loop
    execute format('create policy %I on public.%I for select to authenticated using ((select studio_private.rollout_owner()))', t || '_owner_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select studio_private.rollout_owner()))', t || '_owner_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select studio_private.rollout_owner())) with check ((select studio_private.rollout_owner()))', t || '_owner_update', t);
  end loop;
end $$;

create trigger studio_update_pack_guard before insert or update on public.studio_update_pack
  for each row execute function studio_private.rollout_guard_update_pack();

do $$
declare t text;
begin
  foreach t in array array['studio_supplier_offer', 'studio_capacity_rule', 'studio_capacity_block', 'studio_allocation', 'studio_procurement_watch', 'studio_update_pack', 'studio_update_delivery'] loop
    execute format('create trigger %I before update on public.%I for each row execute function studio_private.rollout_touch()', t || '_touch', t);
  end loop;
end $$;
