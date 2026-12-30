-- F13 time and private cost, F14 scope baseline/signals, F15 margin snapshots, F16 variation impact.

create table public.studio_time_entry (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null default auth.uid() references auth.users(id),
  project_id uuid references public.studio_projects(id) on delete cascade,
  task_id uuid references public.studio_tasks(id) on delete set null,
  stage text,
  activity text,
  started_at timestamptz,
  ended_at timestamptz,
  minutes integer check (minutes is null or minutes between 0 and 1440),
  state text not null default 'running' check (state in ('running', 'submitted', 'confirmed', 'superseded', 'void')),
  version integer not null default 1 check (version > 0),
  reverses_id uuid references public.studio_time_entry(id) on delete set null,
  correction_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint studio_time_confirmed_minutes check (
    state <> 'confirmed' or (minutes is not null and minutes > 0 and started_at is not null and ended_at is not null)
  )
);

create unique index studio_time_entry_running_idx on public.studio_time_entry (member_id) where state = 'running';
create index studio_time_entry_project_idx on public.studio_time_entry (project_id, started_at desc);

create table public.studio_private_cost (
  entry_id uuid primary key references public.studio_time_entry(id) on delete restrict,
  rate_version text not null,
  rate_pence integer not null check (rate_pence > 0),
  cost_pence integer not null check (cost_pence >= 0),
  calculated_at timestamptz not null default now(),
  calculated_by uuid default auth.uid() references auth.users(id)
);

create table public.studio_effort_plan (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  stage text not null,
  role text not null,
  remaining_minutes integer check (remaining_minutes is null or remaining_minutes >= 0),
  base_minutes integer check (base_minutes is null or base_minutes >= 0),
  unapproved_minutes integer check (unapproved_minutes is null or unapproved_minutes >= 0),
  as_of timestamptz,
  updated_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, stage, role)
);

create table public.studio_scope_baseline (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  version integer not null check (version > 0),
  quote_ref text,
  terms jsonb not null default '{}'::jsonb,
  allowances jsonb not null default '{}'::jsonb,
  rooms jsonb not null default '[]'::jsonb,
  deliverables jsonb not null default '[]'::jsonb,
  exclusions jsonb not null default '[]'::jsonb,
  addenda jsonb not null default '[]'::jsonb,
  locked_at timestamptz,
  locked_by uuid references auth.users(id),
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, version)
);

create table public.studio_scope_signal (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references public.studio_projects(id) on delete cascade,
  source_ref text not null,
  baseline_version integer not null,
  clause_refs jsonb not null default '[]'::jsonb,
  proposed_delta jsonb not null default '{}'::jsonb,
  disposition text not null default 'unclear' check (disposition in ('in_scope', 'possible_extra', 'unclear', 'dismissed', 'scope_change', 'non_chargeable')),
  estimated_impact_pence integer,
  confirmed_by uuid references auth.users(id),
  confirmed_at timestamptz,
  hold_work boolean not null default false,
  revision integer not null default 1 check (revision > 0),
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (source_ref, baseline_version)
);

create table public.studio_margin_snapshot (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  as_of timestamptz not null,
  source_hash text not null,
  revenue_pence integer,
  labour_pence integer,
  remaining_pence integer,
  other_pence integer,
  contribution_pence integer,
  margin_bps integer,
  missing_refs jsonb not null default '[]'::jsonb,
  floor_bps integer,
  downside jsonb,
  state text not null check (state in ('ok', 'alert', 'unknown', 'stale')),
  alert_key text,
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, as_of, source_hash)
);

create table public.studio_variation_impact (
  id uuid primary key default gen_random_uuid(),
  variation_id uuid not null references public.studio_client_variations(id) on delete cascade,
  review_revision integer not null,
  baseline_version integer,
  quote_version integer,
  project_id uuid references public.studio_projects(id) on delete cascade,
  minutes_delta integer not null default 0,
  cost_delta_pence integer not null default 0,
  price_delta_pence integer not null default 0,
  programme_days integer not null default 0,
  reason text,
  no_charge boolean not null default false,
  accepted_receipt text,
  applied_at timestamptz,
  applied_by uuid references auth.users(id),
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (variation_id, review_revision)
);

create or replace function studio_private.rollout_guard_scope_signal()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  old_hold boolean;
  old_confirmed uuid;
begin
  old_hold := case when tg_op = 'UPDATE' then old.hold_work else false end;
  old_confirmed := case when tg_op = 'UPDATE' then old.confirmed_by else null end;
  if current_user not in ('service_role', 'postgres')
    and (new.hold_work is distinct from old_hold and new.hold_work)
    and not coalesce(studio_private.project_staff(true), false) then
    raise exception 'owner confirmation required to hold work';
  end if;
  if current_user not in ('service_role', 'postgres')
    and new.confirmed_by is not null and new.confirmed_by is distinct from old_confirmed
    and not coalesce(studio_private.project_staff(true), false) then
    raise exception 'owner confirmation required';
  end if;
  return new;
end;
$$;

alter table public.studio_time_entry enable row level security;
alter table public.studio_private_cost enable row level security;
alter table public.studio_effort_plan enable row level security;
alter table public.studio_scope_baseline enable row level security;
alter table public.studio_scope_signal enable row level security;
alter table public.studio_margin_snapshot enable row level security;
alter table public.studio_variation_impact enable row level security;

revoke all on public.studio_time_entry, public.studio_private_cost, public.studio_effort_plan,
  public.studio_scope_baseline, public.studio_scope_signal, public.studio_margin_snapshot,
  public.studio_variation_impact from public, anon, authenticated;

grant select, insert, update on public.studio_time_entry to authenticated;
grant select, insert, update on public.studio_private_cost to authenticated;
grant select, insert, update on public.studio_effort_plan, public.studio_margin_snapshot to authenticated;
grant select on public.studio_scope_baseline, public.studio_variation_impact to authenticated;
grant insert, update on public.studio_scope_baseline, public.studio_variation_impact to authenticated;
grant select, insert, update on public.studio_scope_signal to authenticated;
grant all on public.studio_time_entry, public.studio_private_cost, public.studio_effort_plan,
  public.studio_scope_baseline, public.studio_scope_signal, public.studio_margin_snapshot,
  public.studio_variation_impact to service_role;

create policy studio_time_entry_select on public.studio_time_entry
  for select to authenticated using (member_id = (select auth.uid()) or (select studio_private.rollout_owner()));
create policy studio_time_entry_insert on public.studio_time_entry
  for insert to authenticated with check (
    (member_id = (select auth.uid()) and (select studio_private.rollout_staff()))
    or (select studio_private.rollout_owner())
  );
create policy studio_time_entry_update on public.studio_time_entry
  for update to authenticated using (member_id = (select auth.uid()) or (select studio_private.rollout_owner()))
  with check (
    (member_id = (select auth.uid()) and (select studio_private.rollout_staff()))
    or (select studio_private.rollout_owner())
  );

create policy studio_private_cost_owner_select on public.studio_private_cost
  for select to authenticated using ((select studio_private.rollout_owner()));
create policy studio_private_cost_owner_insert on public.studio_private_cost
  for insert to authenticated with check ((select studio_private.rollout_owner()));
create policy studio_private_cost_owner_update on public.studio_private_cost
  for update to authenticated using ((select studio_private.rollout_owner()))
  with check ((select studio_private.rollout_owner()));

do $$
declare t text;
begin
  foreach t in array array['studio_effort_plan', 'studio_margin_snapshot'] loop
    execute format('create policy %I on public.%I for select to authenticated using ((select studio_private.rollout_owner()))', t || '_owner_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select studio_private.rollout_owner()))', t || '_owner_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select studio_private.rollout_owner())) with check ((select studio_private.rollout_owner()))', t || '_owner_update', t);
  end loop;
  foreach t in array array['studio_scope_baseline', 'studio_variation_impact'] loop
    execute format('create policy %I on public.%I for select to authenticated using ((select studio_private.rollout_staff()))', t || '_staff_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select studio_private.rollout_owner()))', t || '_owner_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select studio_private.rollout_owner())) with check ((select studio_private.rollout_owner()))', t || '_owner_update', t);
  end loop;
  foreach t in array array['studio_scope_signal'] loop
    execute format('create policy %I on public.%I for select to authenticated using ((select studio_private.rollout_staff()))', t || '_staff_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select studio_private.rollout_staff()))', t || '_staff_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select studio_private.rollout_staff())) with check ((select studio_private.rollout_staff()))', t || '_staff_update', t);
  end loop;
end $$;

create trigger studio_scope_signal_guard before insert or update on public.studio_scope_signal
  for each row execute function studio_private.rollout_guard_scope_signal();

do $$
declare t text;
begin
  foreach t in array array['studio_time_entry', 'studio_effort_plan', 'studio_scope_baseline', 'studio_scope_signal', 'studio_margin_snapshot', 'studio_variation_impact'] loop
    execute format('create trigger %I before update on public.%I for each row execute function studio_private.rollout_touch()', t || '_touch', t);
  end loop;
end $$;
