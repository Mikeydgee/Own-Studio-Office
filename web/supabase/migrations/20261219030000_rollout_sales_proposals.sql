-- F09 qualification, F10 pricing, F11 consultation brief, F12 proposal basis.

create table public.studio_qualification (
  id uuid primary key default gen_random_uuid(),
  enquiry_id uuid not null,
  source_version text not null,
  policy_id text not null,
  policy_version integer,
  facts jsonb not null default '[]'::jsonb,
  evidence_refs jsonb not null default '[]'::jsonb,
  missing_keys text[] not null default '{}'::text[],
  fit text not null check (fit in ('match', 'clarification', 'conflict', 'manual')),
  recommendation text,
  override_reason text,
  revision integer not null default 1 check (revision > 0),
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (enquiry_id, source_version, policy_id)
);

create table public.studio_service_policy (
  id uuid primary key default gen_random_uuid(),
  service text not null check (char_length(service) between 2 and 80),
  revision integer not null check (revision > 0),
  effective_from date not null,
  effective_to date,
  rules jsonb not null default '{}'::jsonb,
  vat_bps integer not null default 2000 check (vat_bps between 0 and 10000),
  tax_treatment text not null default 'standard' check (tax_treatment in ('standard', 'exempt', 'zero', 'unknown')),
  minimum_fee_pence integer check (minimum_fee_pence is null or minimum_fee_pence >= 0),
  minimum_groups text[] not null default '{}'::text[],
  approved_by uuid not null default auth.uid() references auth.users(id),
  approved_at timestamptz not null default now(),
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (service, revision),
  constraint studio_service_policy_dates check (effective_to is null or effective_to >= effective_from)
);

create table public.studio_rate_line (
  id uuid primary key default gen_random_uuid(),
  policy_id uuid not null references public.studio_service_policy(id) on delete cascade,
  code text not null,
  label text not null,
  unit text,
  method text not null check (method in ('fixed', 'quantity', 'minutes')),
  price_pence integer check (price_pence is null or price_pence >= 0),
  hourly_rate_pence integer check (hourly_rate_pence is null or hourly_rate_pence >= 0),
  vat_bps integer check (vat_bps is null or vat_bps between 0 and 10000),
  minimum_group text,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (policy_id, code)
);

create table public.studio_consultation (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid references public.studio_bookings(id) on delete set null,
  project_id uuid references public.studio_projects(id) on delete set null,
  enquiry_id uuid,
  source_hash text not null,
  consent_ref text not null,
  permission_ref text,
  asset_ref text,
  state text not null default 'draft' check (state in ('draft', 'processing', 'review', 'approved', 'failed', 'cancelled')),
  recorded_at timestamptz,
  approved_by uuid references auth.users(id),
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (source_hash, consent_ref)
);

create table public.studio_brief_revision (
  id uuid primary key default gen_random_uuid(),
  consultation_id uuid not null references public.studio_consultation(id) on delete cascade,
  project_id uuid references public.studio_projects(id) on delete set null,
  version integer not null check (version > 0),
  rooms jsonb not null default '[]'::jsonb,
  facts jsonb not null default '{}'::jsonb,
  gaps jsonb not null default '[]'::jsonb,
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (consultation_id, version)
);

create table public.studio_proposal_basis (
  id uuid primary key default gen_random_uuid(),
  quote_id uuid references public.studio_quote_documents(id) on delete set null,
  quote_version integer not null default 1 check (quote_version > 0),
  enquiry_id uuid,
  project_id uuid references public.studio_projects(id) on delete set null,
  brief_revision_id uuid references public.studio_brief_revision(id) on delete set null,
  policy_id uuid references public.studio_service_policy(id) on delete set null,
  line_trace jsonb not null default '[]'::jsonb,
  terms_hash text,
  pdf_hash text,
  total_pence integer check (total_pence is null or total_pence >= 0),
  state text not null default 'draft' check (state in ('draft', 'queued', 'accepted', 'delivered', 'declined', 'superseded')),
  supersedes_id uuid references public.studio_proposal_basis(id) on delete set null,
  mobilisation_checklist jsonb not null default '[]'::jsonb,
  acceptance_evidence text,
  accepted_at timestamptz,
  revision integer not null default 1 check (revision > 0),
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (quote_id, quote_version)
);

create or replace function studio_private.rollout_guard_proposal_state()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  old_state text;
begin
  old_state := case when tg_op = 'UPDATE' then old.state else null end;
  if current_user not in ('service_role', 'postgres')
    and (new.state in ('accepted', 'delivered', 'declined') or old_state in ('accepted', 'delivered', 'declined'))
    and not coalesce(studio_private.project_staff(true), false) then
    raise exception 'owner approval required for proposal state';
  end if;
  return new;
end;
$$;

alter table public.studio_qualification enable row level security;
alter table public.studio_service_policy enable row level security;
alter table public.studio_rate_line enable row level security;
alter table public.studio_consultation enable row level security;
alter table public.studio_brief_revision enable row level security;
alter table public.studio_proposal_basis enable row level security;

revoke all on public.studio_qualification, public.studio_service_policy, public.studio_rate_line,
  public.studio_consultation, public.studio_brief_revision, public.studio_proposal_basis
  from public, anon, authenticated;

grant select, insert, update on public.studio_qualification, public.studio_consultation,
  public.studio_brief_revision, public.studio_proposal_basis to authenticated;
grant select on public.studio_service_policy, public.studio_rate_line to authenticated;
grant insert, update on public.studio_service_policy, public.studio_rate_line to authenticated;
grant all on public.studio_qualification, public.studio_service_policy, public.studio_rate_line,
  public.studio_consultation, public.studio_brief_revision, public.studio_proposal_basis to service_role;

do $$
declare t text;
begin
  foreach t in array array['studio_qualification', 'studio_consultation', 'studio_brief_revision', 'studio_proposal_basis'] loop
    execute format('create policy %I on public.%I for select to authenticated using ((select studio_private.rollout_staff()))', t || '_staff_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select studio_private.rollout_staff()))', t || '_staff_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select studio_private.rollout_staff())) with check ((select studio_private.rollout_staff()))', t || '_staff_update', t);
  end loop;
  foreach t in array array['studio_service_policy', 'studio_rate_line'] loop
    execute format('create policy %I on public.%I for select to authenticated using ((select studio_private.rollout_staff()))', t || '_staff_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select studio_private.rollout_owner()))', t || '_owner_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select studio_private.rollout_owner())) with check ((select studio_private.rollout_owner()))', t || '_owner_update', t);
  end loop;
end $$;

create trigger studio_proposal_basis_guard before insert or update on public.studio_proposal_basis
  for each row execute function studio_private.rollout_guard_proposal_state();

do $$
declare t text;
begin
  foreach t in array array['studio_qualification', 'studio_service_policy', 'studio_consultation', 'studio_brief_revision', 'studio_proposal_basis'] loop
    execute format('create trigger %I before update on public.%I for each row execute function studio_private.rollout_touch()', t || '_touch', t);
  end loop;
end $$;
