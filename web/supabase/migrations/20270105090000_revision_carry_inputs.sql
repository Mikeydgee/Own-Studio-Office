-- Revision comparison snapshots, annotation carry-forward and wider design inputs.
-- Existing design input rows and four-argument RPC calls stay valid.

alter table public.studio_project_design_inputs
  add column building_use text check (
    building_use is null or building_use in ('dwelling', 'offices', 'shop', 'restaurant', 'hotel', 'assembly', 'industrial', 'storage', 'other')
  ),
  add column work_type text check (
    work_type is null or work_type in ('new-build', 'extension', 'alteration', 'fit-out', 'conversion', 'repair')
  ),
  add column storey_count integer check (storey_count is null or storey_count between 1 and 200),
  add column building_height_m numeric(6,2) check (building_height_m is null or building_height_m between 0.1 and 2000);

drop function public.studio_set_design_inputs(uuid, text, text, boolean);

create function public.studio_set_design_inputs(
  target uuid,
  nation text,
  building text,
  atypical boolean,
  building_use text default null,
  work_type text default null,
  storey_count integer default null,
  building_height numeric default null
)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if studio_private.project_staff(true) is distinct from true or target is null
    or nation not in ('england-other', 'england-london', 'scotland', 'wales', 'northern-ireland')
    or building not in ('new-home', 'existing', 'commercial')
    or atypical is null
    or (building_use is not null and building_use not in ('dwelling', 'offices', 'shop', 'restaurant', 'hotel', 'assembly', 'industrial', 'storage', 'other'))
    or (work_type is not null and work_type not in ('new-build', 'extension', 'alteration', 'fit-out', 'conversion', 'repair'))
    or (storey_count is not null and (storey_count < 1 or storey_count > 200))
    or (building_height is not null and (building_height < 0.1 or building_height > 2000 or building_height::text = 'NaN'))
  then
    return false;
  end if;
  insert into public.studio_project_design_inputs(
    project_id, jurisdiction, building_type, unusual_geometry,
    building_use, work_type, storey_count, building_height_m, recorded_by
  )
  select p.id, nation, building, atypical,
    building_use, work_type, storey_count, building_height, (select auth.uid())
  from public.studio_projects p
  where p.id = target
  on conflict (project_id) do update set
    jurisdiction = excluded.jurisdiction,
    building_type = excluded.building_type,
    unusual_geometry = excluded.unusual_geometry,
    building_use = excluded.building_use,
    work_type = excluded.work_type,
    storey_count = excluded.storey_count,
    building_height_m = excluded.building_height_m,
    recorded_by = excluded.recorded_by,
    recorded_at = now();
  return found;
end
$$;

revoke all on function public.studio_set_design_inputs(uuid, text, text, boolean, text, text, integer, numeric)
  from public, anon, authenticated;
grant execute on function public.studio_set_design_inputs(uuid, text, text, boolean, text, text, integer, numeric)
  to authenticated, service_role;

-- Numeric readings extracted by a drawing check, retained for revision comparison.
alter table public.studio_drawing_checks
  add column numeric_values jsonb not null default '[]'::jsonb check (
    jsonb_typeof(numeric_values) = 'array' and jsonb_array_length(numeric_values) <= 100
  );

-- Carried marks point back to the original. The old drawing and its marks stay unchanged.
alter table public.studio_drawing_annotations
  add column carried_from_annotation_id uuid references public.studio_drawing_annotations(id) on delete set null,
  add column carry_state text not null default 'original' check (carry_state in ('original', 'carried'));

create index studio_drawing_annotations_carried_from
  on public.studio_drawing_annotations (carried_from_annotation_id);

create table public.studio_annotation_carries (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  from_drawing_file_id uuid not null references public.studio_drawing_files(id) on delete cascade,
  to_drawing_file_id uuid not null references public.studio_drawing_files(id) on delete cascade,
  old_annotation_id uuid not null references public.studio_drawing_annotations(id) on delete cascade,
  new_annotation_id uuid references public.studio_drawing_annotations(id) on delete set null,
  state text not null check (state in ('carried', 'stale')),
  score numeric(5,4) not null default 0 check (score between 0 and 1),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (old_annotation_id, to_drawing_file_id),
  check (from_drawing_file_id <> to_drawing_file_id)
);

create index studio_annotation_carries_target
  on public.studio_annotation_carries (project_id, to_drawing_file_id, state);
create index studio_annotation_carries_source
  on public.studio_annotation_carries (from_drawing_file_id);

alter table public.studio_annotation_carries enable row level security;
revoke all on public.studio_annotation_carries from public, anon, authenticated;
grant select, insert, delete on public.studio_annotation_carries to authenticated;
grant all on public.studio_annotation_carries to service_role;

create policy studio_annotation_carries_staff_read on public.studio_annotation_carries
  for select to authenticated using ((select studio_private.project_staff()));

create policy studio_annotation_carries_owner_insert on public.studio_annotation_carries
  for insert to authenticated with check ((select studio_private.project_staff(true)));

create policy studio_annotation_carries_owner_delete on public.studio_annotation_carries
  for delete to authenticated using ((select studio_private.project_staff(true)));
