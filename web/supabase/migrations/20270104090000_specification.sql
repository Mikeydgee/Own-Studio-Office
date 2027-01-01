-- Material library and specification packs. Only the owner can change
-- materials, generate drafts and approve a pack. Staff can read.

create table public.studio_materials (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references public.studio_projects(id) on delete cascade,
  name text not null check (name = btrim(name) and char_length(name) between 1 and 160),
  supplier text check (supplier is null or char_length(supplier) <= 120),
  code text check (code is null or char_length(code) <= 120),
  finish text check (finish is null or char_length(finish) <= 160),
  fire_rating text check (fire_rating is null or char_length(fire_rating) <= 80),
  fire_source text check (fire_source is null or char_length(fire_source) <= 300),
  slip_rating text check (slip_rating is null or char_length(slip_rating) <= 80),
  slip_source text check (slip_source is null or char_length(slip_source) <= 300),
  care_notes text check (care_notes is null or char_length(care_notes) <= 2000),
  installation_notes text check (installation_notes is null or char_length(installation_notes) <= 2000),
  source_url text check (source_url is null or (char_length(source_url) <= 2048 and source_url ~ '^https://[^[:space:]]+$')),
  approval_state text not null default 'pending' check (approval_state in ('approved', 'pending', 'archived')),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (fire_rating is null or fire_source is not null),
  check (slip_rating is null or slip_source is not null)
);

create index studio_materials_project on public.studio_materials (project_id, approval_state);

alter table public.studio_materials enable row level security;
revoke all on public.studio_materials from public, anon, authenticated;
grant select, insert, update, delete on public.studio_materials to authenticated;
grant all on public.studio_materials to service_role;

create policy studio_materials_staff_read on public.studio_materials
  for select to authenticated using ((select studio_private.project_staff()));

create policy studio_materials_owner_insert on public.studio_materials
  for insert to authenticated with check ((select studio_private.project_staff(true)));

create policy studio_materials_owner_update on public.studio_materials
  for update to authenticated
  using ((select studio_private.project_staff(true)))
  with check ((select studio_private.project_staff(true)));

create policy studio_materials_owner_delete on public.studio_materials
  for delete to authenticated using ((select studio_private.project_staff(true)));

create table public.studio_spec_packs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  version integer not null check (version > 0),
  status text not null default 'draft' check (status in ('draft', 'approved', 'superseded')),
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) <= 131072),
  sources jsonb not null default '[]'::jsonb check (jsonb_typeof(sources) = 'array' and jsonb_array_length(sources) <= 200),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  superseded_at timestamptz,
  unique (project_id, version),
  check (status <> 'approved' or (approved_by is not null and approved_at is not null))
);

create unique index studio_spec_packs_one_approved
  on public.studio_spec_packs (project_id) where status = 'approved';
create index studio_spec_packs_project_version
  on public.studio_spec_packs (project_id, version desc);

alter table public.studio_spec_packs enable row level security;
revoke all on public.studio_spec_packs from public, anon, authenticated;
grant select, insert, update (payload, updated_at), delete on public.studio_spec_packs to authenticated;
grant all on public.studio_spec_packs to service_role;

create policy studio_spec_packs_staff_read on public.studio_spec_packs
  for select to authenticated using ((select studio_private.project_staff()));

create policy studio_spec_packs_owner_insert on public.studio_spec_packs
  for insert to authenticated with check (
    (select studio_private.project_staff(true))
    and status = 'draft'
    and created_by = (select auth.uid())
    and approved_by is null
    and approved_at is null
  );

create policy studio_spec_packs_owner_update on public.studio_spec_packs
  for update to authenticated
  using ((select studio_private.project_staff(true)) and status = 'draft')
  with check ((select studio_private.project_staff(true)) and status = 'draft');

create policy studio_spec_packs_owner_delete on public.studio_spec_packs
  for delete to authenticated using (
    (select studio_private.project_staff(true)) and status = 'draft'
  );

create function public.studio_spec_pack_approve(target uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  target_pack public.studio_spec_packs%rowtype;
begin
  if studio_private.project_staff(true) is distinct from true or target is null then
    return null;
  end if;
  select * into target_pack from public.studio_spec_packs p
  where p.id = target and p.status = 'draft'
  for update;
  if not found then return null; end if;
  if target_pack.payload is null
    or jsonb_typeof(target_pack.payload) <> 'object'
    or target_pack.payload->>'projectId' is distinct from target_pack.project_id::text then
    return null;
  end if;
  update public.studio_spec_packs p
    set status = 'superseded', superseded_at = now(), updated_at = now()
    where p.project_id = target_pack.project_id and p.status = 'approved';
  update public.studio_spec_packs p
    set status = 'approved', approved_by = (select auth.uid()), approved_at = now(),
        superseded_at = null, updated_at = now()
    where p.id = target and p.status = 'draft';
  if not found then return null; end if;
  return jsonb_build_object('id', target, 'status', 'approved', 'version', target_pack.version);
end
$$;

create function public.studio_spec_pack_archive(target uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if studio_private.project_staff(true) is distinct from true or target is null then
    return false;
  end if;
  update public.studio_spec_packs p
    set status = 'superseded', superseded_at = coalesce(p.superseded_at, now()), updated_at = now()
    where p.id = target and p.status in ('draft', 'approved');
  return found;
end
$$;

revoke all on function public.studio_spec_pack_approve(uuid) from public, anon, authenticated;
revoke all on function public.studio_spec_pack_archive(uuid) from public, anon, authenticated;
grant execute on function public.studio_spec_pack_approve(uuid) to authenticated, service_role;
grant execute on function public.studio_spec_pack_archive(uuid) to authenticated, service_role;
