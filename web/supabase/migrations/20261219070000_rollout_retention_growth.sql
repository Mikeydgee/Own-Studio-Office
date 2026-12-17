-- F25 asset rights and derivatives, F26 aftercare, F27 campaigns, F28 attribution.

create table public.studio_asset_right (
  id uuid primary key default gen_random_uuid(),
  asset_id uuid,
  asset_hash text not null,
  project_id uuid references public.studio_projects(id) on delete set null,
  purpose text not null,
  channel text not null,
  grantor_ref text,
  licence_ref text,
  evidence_ref text not null,
  allowed_from date,
  allowed_until date,
  revoked_at timestamptz,
  revoked_by uuid references auth.users(id),
  state text not null default 'available' check (state in ('available', 'withdrawn', 'expired', 'conflict')),
  version integer not null default 1 check (version > 0),
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (asset_hash, purpose, channel, version)
);

create table public.studio_derivative (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid references public.studio_asset_right(id) on delete set null,
  asset_hash text not null,
  project_id uuid references public.studio_projects(id) on delete set null,
  rights_version text,
  metadata_stripped boolean not null default false,
  review_state text not null default 'draft' check (review_state in ('draft', 'review', 'approved', 'rejected', 'revoked')),
  review_note text,
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index studio_derivative_asset_idx
  on public.studio_derivative (coalesce(project_id, '00000000-0000-0000-0000-000000000000'::uuid), asset_hash);

create table public.studio_aftercare_cycle (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  handover_revision integer,
  anchor_on date not null,
  reason text not null check (reason in ('handover', 'legacy_completion', 'revision', 'resumed')),
  state text not null default 'active' check (state in ('active', 'paused', 'suppressed', 'complete')),
  next_check date,
  suspension_reason text,
  contact_checked_at timestamptz,
  last_client_reply_at timestamptz,
  checkpoints jsonb not null default '[]'::jsonb,
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, handover_revision, anchor_on)
);

create unique index studio_aftercare_cycle_active_idx
  on public.studio_aftercare_cycle (project_id) where state = 'active';

create table public.studio_referral_link (
  id uuid primary key default gen_random_uuid(),
  origin_project uuid not null references public.studio_projects(id) on delete cascade,
  enquiry_id uuid,
  permission_ref text not null,
  contact_permission boolean not null default false,
  policy_allowed boolean not null default false,
  details jsonb not null default '{}'::jsonb,
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index studio_referral_link_lead_idx
  on public.studio_referral_link (origin_project, coalesce(enquiry_id, '00000000-0000-0000-0000-000000000000'::uuid));

create table public.studio_content_pack (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  source_hash text not null,
  version integer not null default 1 check (version > 0),
  state text not null default 'draft' check (state in ('draft', 'review', 'approved', 'published', 'withdrawn')),
  facts jsonb not null default '{}'::jsonb,
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, source_hash, version)
);

create table public.studio_content_variant (
  id uuid primary key default gen_random_uuid(),
  pack_id uuid not null references public.studio_content_pack(id) on delete cascade,
  channel text not null,
  body text not null,
  asset_hashes text[] not null default '{}'::text[],
  approval_ref text,
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  scheduled_at timestamptz,
  publication_ref text,
  publication_url text,
  publish_key text not null,
  state text not null default 'draft' check (state in ('draft', 'approved', 'scheduled', 'published', 'exported', 'withdrawn', 'blocked')),
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (pack_id, channel, publish_key)
);

create table public.studio_campaign_touch (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid references public.studio_campaigns(id) on delete set null,
  channel text not null,
  enquiry_id uuid,
  observed_at timestamptz not null default now(),
  basis text not null check (basis in ('first_touch', 'assist', 'manual_correction', 'voluntary')),
  kind text not null check (kind in ('referral', 'social', 'search', 'direct', 'campaign', 'event', 'other')),
  source_code text,
  previous_source text,
  correction_reason text,
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now()
);

create unique index studio_campaign_touch_first_idx
  on public.studio_campaign_touch (enquiry_id) where basis = 'first_touch' and enquiry_id is not null;

create table public.studio_campaign_cost (
  id uuid primary key default gen_random_uuid(),
  period date not null,
  campaign_id uuid not null references public.studio_campaigns(id) on delete cascade,
  pence bigint not null check (pence >= 0),
  evidence_ref text,
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (period, campaign_id)
);

create or replace function studio_private.rollout_guard_derivative()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  old_state text;
begin
  old_state := case when tg_op = 'UPDATE' then old.review_state else null end;
  if current_user not in ('service_role', 'postgres')
    and not coalesce(studio_private.project_staff(true), false) then
    if new.review_state in ('approved', 'revoked') or old_state in ('approved', 'revoked') then
      raise exception 'owner approval required for derivative';
    end if;
  end if;
  return new;
end;
$$;

create or replace function studio_private.rollout_guard_content_variant()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  old_state text;
  old_scheduled timestamptz;
begin
  old_state := case when tg_op = 'UPDATE' then old.state else null end;
  old_scheduled := case when tg_op = 'UPDATE' then old.scheduled_at else null end;
  if current_user not in ('service_role', 'postgres')
    and not coalesce(studio_private.project_staff(true), false) then
    if new.state not in ('draft', 'blocked') or old_state is not null and old_state not in ('draft', 'blocked')
      or new.approved_by is not null or new.approval_ref is not null
      or new.publication_ref is not null or new.publication_url is not null
      or new.scheduled_at is distinct from old_scheduled then
      raise exception 'owner approval required for content variant';
    end if;
  end if;
  return new;
end;
$$;

alter table public.studio_asset_right enable row level security;
alter table public.studio_derivative enable row level security;
alter table public.studio_aftercare_cycle enable row level security;
alter table public.studio_referral_link enable row level security;
alter table public.studio_content_pack enable row level security;
alter table public.studio_content_variant enable row level security;
alter table public.studio_campaign_touch enable row level security;
alter table public.studio_campaign_cost enable row level security;

revoke all on public.studio_asset_right, public.studio_derivative, public.studio_aftercare_cycle,
  public.studio_referral_link, public.studio_content_pack, public.studio_content_variant,
  public.studio_campaign_touch, public.studio_campaign_cost from public, anon, authenticated;

grant select, insert, update on public.studio_asset_right, public.studio_derivative,
  public.studio_aftercare_cycle, public.studio_referral_link, public.studio_content_pack,
  public.studio_content_variant, public.studio_campaign_touch to authenticated;
grant select, insert, update on public.studio_campaign_cost to authenticated;
grant all on public.studio_asset_right, public.studio_derivative, public.studio_aftercare_cycle,
  public.studio_referral_link, public.studio_content_pack, public.studio_content_variant,
  public.studio_campaign_touch, public.studio_campaign_cost to service_role;

do $$
declare t text;
begin
  foreach t in array array['studio_aftercare_cycle', 'studio_referral_link', 'studio_content_pack',
    'studio_content_variant', 'studio_campaign_touch'] loop
    execute format('create policy %I on public.%I for select to authenticated using ((select studio_private.rollout_staff()))', t || '_staff_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select studio_private.rollout_staff()))', t || '_staff_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select studio_private.rollout_staff())) with check ((select studio_private.rollout_staff()))', t || '_staff_update', t);
  end loop;
  execute 'create policy studio_asset_right_staff_select on public.studio_asset_right for select to authenticated using ((select studio_private.rollout_staff()))';
  execute 'create policy studio_asset_right_owner_insert on public.studio_asset_right for insert to authenticated with check ((select studio_private.rollout_owner()))';
  execute 'create policy studio_asset_right_owner_update on public.studio_asset_right for update to authenticated using ((select studio_private.rollout_owner())) with check ((select studio_private.rollout_owner()))';
  execute 'create policy studio_derivative_staff_select on public.studio_derivative for select to authenticated using ((select studio_private.rollout_staff()))';
  execute 'create policy studio_derivative_staff_insert on public.studio_derivative for insert to authenticated with check ((select studio_private.rollout_staff()))';
  execute 'create policy studio_derivative_staff_update on public.studio_derivative for update to authenticated using ((select studio_private.rollout_staff())) with check ((select studio_private.rollout_staff()))';
  foreach t in array array['studio_campaign_cost'] loop
    execute format('create policy %I on public.%I for select to authenticated using ((select studio_private.rollout_owner()))', t || '_owner_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select studio_private.rollout_owner()))', t || '_owner_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select studio_private.rollout_owner())) with check ((select studio_private.rollout_owner()))', t || '_owner_update', t);
  end loop;
end $$;

create trigger studio_content_variant_guard before insert or update on public.studio_content_variant
  for each row execute function studio_private.rollout_guard_content_variant();

create trigger studio_derivative_guard before insert or update on public.studio_derivative
  for each row execute function studio_private.rollout_guard_derivative();

do $$
declare t text;
begin
  foreach t in array array['studio_asset_right', 'studio_derivative', 'studio_aftercare_cycle',
    'studio_referral_link', 'studio_content_pack', 'studio_content_variant', 'studio_campaign_cost'] loop
    execute format('create trigger %I before update on public.%I for each row execute function studio_private.rollout_touch()', t || '_touch', t);
  end loop;
end $$;
