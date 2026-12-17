-- F02 AI policy and runs, F03 response obligations, F04 sync checkpoints and reminder cycles.

create table public.studio_ai_policy (
  id uuid primary key default gen_random_uuid(),
  purpose text not null check (char_length(purpose) between 2 and 80),
  provider text not null check (char_length(provider) between 2 and 80),
  allowed_fields text[] not null default '{}'::text[],
  permitted_actions text[] not null default '{}'::text[],
  mode text not null check (mode in ('off', 'shadow', 'pilot', 'live')),
  retention_days integer check (retention_days is null or retention_days between 1 and 3650),
  processing_region text,
  terms_known boolean not null default false,
  approved_by uuid not null default auth.uid() references auth.users(id),
  approved_at timestamptz not null default now(),
  expires_at timestamptz,
  version integer not null check (version > 0),
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (purpose, version)
);

create table public.studio_ai_run (
  id uuid primary key default gen_random_uuid(),
  purpose text not null,
  subject_ref text not null,
  input_revision text not null,
  requested_generation integer not null default 1 check (requested_generation > 0),
  policy_version integer not null check (policy_version > 0),
  provider text not null,
  model text,
  schema_version text,
  token_counts jsonb not null default '{}'::jsonb,
  result_code text,
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  unique (purpose, subject_ref, input_revision, requested_generation)
);

create table public.studio_response_obligation (
  id uuid primary key default gen_random_uuid(),
  enquiry_id uuid not null unique,
  followup_id uuid references public.studio_followups(id) on delete set null,
  received_at timestamptz not null,
  due_at timestamptz not null,
  assignee uuid references auth.users(id) on delete set null,
  calendar_id text not null default 'london-09-17',
  calendar_version integer not null default 1 check (calendar_version > 0),
  urgent boolean not null default false,
  state text not null default 'open' check (state in ('open', 'acknowledged', 'responded', 'breached', 'excluded')),
  acknowledged_at timestamptz,
  first_response_at timestamptz,
  evidence_ref text,
  exclusion_reason text,
  revision integer not null default 1 check (revision > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint studio_response_exclusion_check check ((state = 'excluded') = (exclusion_reason is not null))
);

create index studio_response_obligation_due_idx on public.studio_response_obligation (state, due_at);
create index studio_response_obligation_assignee_idx on public.studio_response_obligation (assignee, state);

create table public.studio_sync_checkpoint (
  source text primary key check (char_length(source) between 1 and 80),
  cursor text,
  scan_epoch text,
  high_water timestamptz,
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  last_error_code text,
  pages_processed integer not null default 0 check (pages_processed >= 0),
  completeness text not null default 'unknown' check (completeness in ('complete', 'partial', 'unknown')),
  revision integer not null default 1 check (revision > 0),
  updated_by uuid default auth.uid() references auth.users(id),
  updated_at timestamptz not null default now()
);

create table public.studio_reminder_cycle (
  id uuid primary key default gen_random_uuid(),
  source_kind text not null,
  source_id uuid not null,
  reason text not null,
  evidence_version text not null,
  cycle_key text not null unique,
  state text not null default 'open' check (state in ('open', 'sent', 'closed', 'suppressed')),
  followup_id uuid references public.studio_followups(id) on delete set null,
  due_at timestamptz,
  sent_at timestamptz,
  suppressed_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index studio_reminder_cycle_due_idx on public.studio_reminder_cycle (state, due_at);
create index studio_reminder_cycle_source_idx on public.studio_reminder_cycle (source_kind, source_id);

alter table public.studio_ai_policy enable row level security;
alter table public.studio_ai_run enable row level security;
alter table public.studio_response_obligation enable row level security;
alter table public.studio_sync_checkpoint enable row level security;
alter table public.studio_reminder_cycle enable row level security;

revoke all on public.studio_ai_policy, public.studio_ai_run, public.studio_response_obligation,
  public.studio_sync_checkpoint, public.studio_reminder_cycle from public, anon, authenticated;

grant select, insert, update on public.studio_ai_policy to authenticated;
grant select on public.studio_ai_run to authenticated;
grant select, insert, update on public.studio_response_obligation, public.studio_sync_checkpoint,
  public.studio_reminder_cycle to authenticated;
grant all on public.studio_ai_policy, public.studio_ai_run, public.studio_response_obligation,
  public.studio_sync_checkpoint, public.studio_reminder_cycle to service_role;

create policy studio_ai_policy_owner_select on public.studio_ai_policy
  for select to authenticated using ((select studio_private.rollout_owner()));
create policy studio_ai_policy_owner_insert on public.studio_ai_policy
  for insert to authenticated with check ((select studio_private.rollout_owner()));
create policy studio_ai_policy_owner_update on public.studio_ai_policy
  for update to authenticated using ((select studio_private.rollout_owner()))
  with check ((select studio_private.rollout_owner()));

create policy studio_ai_run_owner_select on public.studio_ai_run
  for select to authenticated using ((select studio_private.rollout_owner()));

do $$
declare t text;
begin
  foreach t in array array['studio_response_obligation', 'studio_sync_checkpoint', 'studio_reminder_cycle'] loop
    execute format('create policy %I on public.%I for select to authenticated using ((select studio_private.rollout_staff()))', t || '_staff_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select studio_private.rollout_staff()))', t || '_staff_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select studio_private.rollout_staff())) with check ((select studio_private.rollout_staff()))', t || '_staff_update', t);
  end loop;
end $$;

do $$
declare t text;
begin
  foreach t in array array['studio_ai_policy', 'studio_response_obligation', 'studio_sync_checkpoint', 'studio_reminder_cycle'] loop
    execute format('create trigger %I before update on public.%I for each row execute function studio_private.rollout_touch()', t || '_touch', t);
  end loop;
end $$;
