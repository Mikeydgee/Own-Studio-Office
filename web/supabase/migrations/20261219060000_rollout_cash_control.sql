-- F21 cash forecast, F22 collections, F23 weekly commercial report, F24 monthly reconciliation.

create table public.studio_cash_anchor (
  id uuid primary key default gen_random_uuid(),
  as_of date not null,
  balance_pence bigint not null,
  reserve_pence bigint not null check (reserve_pence >= 0),
  reconciled_by uuid default auth.uid() references auth.users(id),
  reconciled_at timestamptz not null default now(),
  revision integer not null default 1 check (revision > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (as_of)
);

create table public.studio_cash_schedule (
  id uuid primary key default gen_random_uuid(),
  source_key text not null,
  version integer not null default 1 check (version > 0),
  due_on date,
  direction text not null check (direction in ('in', 'out')),
  remaining_pence bigint not null check (remaining_pence >= 0),
  scenario text not null default 'base' check (scenario in ('base', 'delayed_receipt', 'pipeline')),
  kind text,
  description text,
  project_id uuid references public.studio_projects(id) on delete set null,
  evidence_ref text,
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (source_key, version, scenario)
);

create table public.studio_forecast_run (
  id uuid primary key default gen_random_uuid(),
  anchor_id uuid not null references public.studio_cash_anchor(id) on delete cascade,
  as_of date not null,
  inputs_hash text not null,
  series jsonb not null default '[]'::jsonb,
  exceptions jsonb not null default '[]'::jsonb,
  state text not null check (state in ('complete', 'incomplete')),
  alert_keys text[] not null default '{}'::text[],
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  unique (anchor_id, as_of, inputs_hash)
);

create table public.studio_collection_case (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null unique references public.studio_income(id) on delete cascade,
  status text not null default 'open' check (status in ('open', 'hold', 'settled', 'disputed', 'payment_plan', 'closed')),
  next_review date,
  hold_reason text,
  promised_on date,
  owner_id uuid default auth.uid() references auth.users(id),
  balance_version integer not null default 1 check (balance_version > 0),
  revision integer not null default 1 check (revision > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.studio_collection_step (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.studio_collection_case(id) on delete cascade,
  checkpoint integer not null check (checkpoint in (-3, 1, 7, 14)),
  balance_version integer not null,
  draft_ref text,
  outcome text not null default 'draft' check (outcome in ('draft', 'queued', 'sent', 'suppressed', 'failed')),
  sent_at timestamptz,
  recipient text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (case_id, checkpoint, balance_version)
);

create unique index studio_collection_step_sent_idx
  on public.studio_collection_step (case_id, checkpoint) where outcome = 'sent';

create table public.studio_weekly_metric (
  id uuid primary key default gen_random_uuid(),
  week_start date not null,
  key text not null,
  cohort text not null default 'all',
  numerator numeric,
  denominator numeric,
  completeness text not null check (completeness in ('complete', 'partial', 'missing')),
  source_hash text,
  value_pence bigint,
  period_start date,
  period_end date,
  definition text,
  source_refs jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (week_start, key, cohort)
);

create table public.studio_recommendation (
  id uuid primary key default gen_random_uuid(),
  metric_ref uuid not null references public.studio_weekly_metric(id) on delete cascade,
  reason_code text not null,
  title text,
  action_text text,
  status text not null default 'open' check (status in ('open', 'task_created', 'dismissed', 'scheduled', 'done')),
  task_ref uuid references public.studio_tasks(id) on delete set null,
  review_on date,
  evidence jsonb not null default '{}'::jsonb,
  uncertainty text,
  owner_id uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (metric_ref, reason_code)
);

create table public.studio_reconciliation_run (
  id uuid primary key default gen_random_uuid(),
  period date not null,
  as_of date not null,
  source_hash text not null,
  state text not null check (state in ('complete', 'provisional', 'failed')),
  totals jsonb not null default '{}'::jsonb,
  export jsonb not null default '{}'::jsonb,
  generated_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  unique (period, as_of, source_hash)
);

create table public.studio_finance_exception (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.studio_reconciliation_run(id) on delete cascade,
  rule text not null,
  source_refs jsonb not null default '[]'::jsonb,
  variance_pence bigint,
  state text not null default 'open' check (state in ('open', 'deferred', 'resolved', 'dismissed')),
  reviewer uuid references auth.users(id),
  expires_at date,
  resolution_note text,
  material_hash text not null,
  first_seen_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz,
  unique (run_id, rule, material_hash)
);

alter table public.studio_cash_anchor enable row level security;
alter table public.studio_cash_schedule enable row level security;
alter table public.studio_forecast_run enable row level security;
alter table public.studio_collection_case enable row level security;
alter table public.studio_collection_step enable row level security;
alter table public.studio_weekly_metric enable row level security;
alter table public.studio_recommendation enable row level security;
alter table public.studio_reconciliation_run enable row level security;
alter table public.studio_finance_exception enable row level security;

revoke all on public.studio_cash_anchor, public.studio_cash_schedule, public.studio_forecast_run,
  public.studio_collection_case, public.studio_collection_step, public.studio_weekly_metric,
  public.studio_recommendation, public.studio_reconciliation_run, public.studio_finance_exception
  from public, anon, authenticated;

grant select, insert, update on public.studio_cash_anchor, public.studio_cash_schedule,
  public.studio_forecast_run, public.studio_collection_case, public.studio_collection_step,
  public.studio_weekly_metric, public.studio_recommendation, public.studio_reconciliation_run,
  public.studio_finance_exception to authenticated;
grant all on public.studio_cash_anchor, public.studio_cash_schedule, public.studio_forecast_run,
  public.studio_collection_case, public.studio_collection_step, public.studio_weekly_metric,
  public.studio_recommendation, public.studio_reconciliation_run, public.studio_finance_exception
  to service_role;

do $$
declare t text;
begin
  foreach t in array array['studio_cash_anchor', 'studio_cash_schedule', 'studio_forecast_run',
    'studio_collection_case', 'studio_collection_step', 'studio_weekly_metric',
    'studio_recommendation', 'studio_reconciliation_run', 'studio_finance_exception'] loop
    execute format('create policy %I on public.%I for select to authenticated using ((select studio_private.rollout_owner()))', t || '_owner_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select studio_private.rollout_owner()))', t || '_owner_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select studio_private.rollout_owner())) with check ((select studio_private.rollout_owner()))', t || '_owner_update', t);
  end loop;
end $$;

do $$
declare t text;
begin
  foreach t in array array['studio_cash_anchor', 'studio_cash_schedule', 'studio_collection_case',
    'studio_collection_step', 'studio_weekly_metric', 'studio_recommendation', 'studio_finance_exception'] loop
    execute format('create trigger %I before update on public.%I for each row execute function studio_private.rollout_touch()', t || '_touch', t);
  end loop;
end $$;
