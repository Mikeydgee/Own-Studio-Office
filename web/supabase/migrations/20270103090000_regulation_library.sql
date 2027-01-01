-- Versioned regulation sources for the drawing review library.
-- England domestic residential sources are seeded approved for the first release.

create table public.studio_regulation_sources (
  id uuid primary key default gen_random_uuid(),
  nation text not null check (nation in ('england', 'wales', 'scotland', 'northern-ireland')),
  building_scope text not null check (building_scope in ('domestic', 'commercial', 'all')),
  use_scope text not null check (use_scope in ('residential', 'commercial', 'all')),
  topic text not null check (topic = btrim(topic) and char_length(topic) between 1 and 80),
  part text not null check (part = btrim(part) and char_length(part) between 1 and 40),
  title text not null check (title = btrim(title) and char_length(title) between 1 and 180),
  version_label text not null check (version_label = btrim(version_label) and char_length(version_label) between 1 and 160),
  effective_date date,
  status text not null default 'current' check (status in ('current', 'superseded', 'withdrawn')),
  official_url text not null check (
    official_url ~ '^https://(www\.)?gov\.uk/'
    or official_url ~ '^https://assets\.publishing\.service\.gov\.uk/'
  ),
  summary text not null check (summary = btrim(summary) and char_length(summary) between 1 and 800),
  last_checked date not null,
  approval_state text not null default 'pending' check (approval_state in ('approved', 'pending', 'archived')),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (nation, building_scope, use_scope, part, version_label)
);

create index studio_regulation_sources_match
  on public.studio_regulation_sources (nation, building_scope, use_scope, approval_state, status);
create index studio_regulation_sources_topic
  on public.studio_regulation_sources (topic);

alter table public.studio_regulation_sources enable row level security;
revoke all on public.studio_regulation_sources from public, anon, authenticated;
grant select, insert, update, delete on public.studio_regulation_sources to authenticated;
grant all on public.studio_regulation_sources to service_role;

create policy studio_regulation_sources_staff_read on public.studio_regulation_sources
  for select to authenticated using (
    (select studio_private.project_staff()) and approval_state = 'approved'
  );

create policy studio_regulation_sources_owner_read on public.studio_regulation_sources
  for select to authenticated using ((select studio_private.project_staff(true)));

create policy studio_regulation_sources_owner_insert on public.studio_regulation_sources
  for insert to authenticated with check ((select studio_private.project_staff(true)));

create policy studio_regulation_sources_owner_update on public.studio_regulation_sources
  for update to authenticated
  using ((select studio_private.project_staff(true)))
  with check ((select studio_private.project_staff(true)));

create policy studio_regulation_sources_owner_delete on public.studio_regulation_sources
  for delete to authenticated using ((select studio_private.project_staff(true)));

create function public.studio_regulation_sources_touch()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.updated_at = now();
  new.updated_by = coalesce((select auth.uid()), new.updated_by);
  return new;
end
$$;
revoke all on function public.studio_regulation_sources_touch() from public, anon, authenticated;
create trigger studio_regulation_sources_touch before update on public.studio_regulation_sources
for each row execute function public.studio_regulation_sources_touch();

insert into public.studio_regulation_sources
  (nation, building_scope, use_scope, topic, part, title, version_label, effective_date, status,
   official_url, summary, last_checked, approval_state)
values
  ('england', 'domestic', 'residential', 'structure', 'A',
   'Structure: Approved Document A', '2004 edition incorporating 2004, 2010 and 2013 amendments',
   '2013-07-01', 'current', 'https://www.gov.uk/government/publications/structure-approved-document-a',
   'Guidance on structural safety for building work. Use for checking whether proposed alterations need structural design and building control input. Decision support only.',
   '2027-01-01', 'approved'),
  ('england', 'domestic', 'residential', 'fire', 'B',
   'Fire safety: Approved Document B, Volume 1 dwellings', '2019 edition incorporating 2020, 2022, 2025 and 2026 amendments',
   '2026-09-30', 'current', 'https://www.gov.uk/government/publications/fire-safety-approved-document-b',
   'Fire safety guidance for dwellings, including means of escape, doors and escape windows. Escape windows need at least 0.33 m2 clear opening, 450 mm minimum width and height, and a sill no more than 1100 mm above floor level.',
   '2027-01-01', 'approved'),
  ('england', 'domestic', 'residential', 'sound', 'E',
   'Resistance to sound: Approved Document E', '2003 edition incorporating 2004, 2010, 2013 and 2015 amendments',
   '2015-07-01', 'current', 'https://www.gov.uk/government/publications/resistance-to-sound-approved-document-e',
   'Sound insulation guidance for separating walls and floors in dwellings and rooms for residential purposes. Check details and testing requirements for the work type.',
   '2027-01-01', 'approved'),
  ('england', 'domestic', 'residential', 'ventilation', 'F',
   'Ventilation: Approved Document F, Volume 1 dwellings', '2021 edition, Volume 1 dwellings',
   '2021-06-15', 'current', 'https://www.gov.uk/government/publications/ventilation-approved-document-f',
   'Ventilation guidance for dwellings. Purge ventilation openings normally need at least 1/20 of room floor area (5%) for hinged or pivot windows opening at least 30 degrees and external doors; openings of 15 to 30 degrees need 1/10 (10%).',
   '2027-01-01', 'approved'),
  ('england', 'domestic', 'residential', 'sanitation', 'G',
   'Sanitation, hot water safety and water efficiency: Approved Document G', '2015 edition incorporating 2016 and 2024 amendments',
   '2024-10-01', 'current', 'https://www.gov.uk/government/publications/sanitation-hot-water-safety-and-water-efficiency-approved-document-g',
   'Guidance on sanitation, hot water safety and water efficiency. Check sanitary provision and hot water safety for the proposed work.',
   '2027-01-01', 'approved'),
  ('england', 'domestic', 'residential', 'drainage', 'H',
   'Drainage and waste disposal: Approved Document H', '2015 edition',
   '2015-04-01', 'current', 'https://www.gov.uk/government/publications/drainage-and-waste-disposal-approved-document-h',
   'Drainage and waste disposal guidance for dwellings. Check drainage routes, foul water and surface water where the work changes sanitary fittings or external areas.',
   '2027-01-01', 'approved'),
  ('england', 'domestic', 'residential', 'combustion', 'J',
   'Combustion appliances and fuel storage systems: Approved Document J', '2010 edition incorporating 2010, 2013 and 2022 amendments',
   '2022-10-01', 'current', 'https://www.gov.uk/government/publications/combustion-appliances-and-fuel-storage-systems-approved-document-j',
   'Guidance on combustion appliances, flues and fuel storage. Check ventilation and protection where solid fuel, gas or oil appliances are proposed.',
   '2027-01-01', 'approved'),
  ('england', 'domestic', 'residential', 'falls', 'K',
   'Protection from falling, collision and impact: Approved Document K', '2013 edition',
   '2013-04-06', 'current', 'https://www.gov.uk/government/publications/protection-from-falling-collision-and-impact-approved-document-k',
   'Guidance on stairs, ramps, guarding and protection from impact. Private stairs normally have a rise of 150 to 220 mm, going of 220 to 300 mm and headroom of at least 2000 mm. Guarding is normally 900 mm internally and 1100 mm at external balconies and roof edges.',
   '2027-01-01', 'approved'),
  ('england', 'domestic', 'residential', 'energy', 'L',
   'Conservation of fuel and power: Approved Document L, Volume 1 dwellings', '2021 edition incorporating 2023 amendments, Volume 1 dwellings',
   '2023-06-15', 'current', 'https://www.gov.uk/government/publications/conservation-of-fuel-and-power-approved-document-l',
   'Energy efficiency guidance for dwellings. Check fabric, services and evidence requirements for the work type.',
   '2027-01-01', 'approved'),
  ('england', 'domestic', 'residential', 'access', 'M',
   'Access to and use of buildings: Approved Document M, Volume 1 dwellings', '2015 edition incorporating 2016 amendments, Volume 1 dwellings',
   '2016-03-01', 'current', 'https://www.gov.uk/government/publications/access-to-and-use-of-buildings-approved-document-m',
   'Access guidance for dwellings. The principal entrance door normally needs at least 775 mm clear opening width. This is not a universal minimum for every internal door.',
   '2027-01-01', 'approved'),
  ('england', 'domestic', 'residential', 'overheating', 'O',
   'Overheating: Approved Document O', '2021 edition',
   '2022-06-15', 'current', 'https://www.gov.uk/government/publications/overheating-approved-document-o',
   'Overheating guidance for new residential buildings. Check glazing, shading and ventilation strategy against the applicable planning stage.',
   '2027-01-01', 'approved'),
  ('england', 'domestic', 'residential', 'electrical', 'P',
   'Electrical safety: Approved Document P', '2013 edition',
   '2013-04-06', 'current', 'https://www.gov.uk/government/publications/electrical-safety-approved-document-p',
   'Electrical safety guidance for dwellings. Check design, installation and certification of electrical work by a competent person.',
   '2027-01-01', 'approved'),
  ('england', 'domestic', 'residential', 'security', 'Q',
   'Security in dwellings: Approved Document Q', '2015 edition',
   '2015-10-01', 'current', 'https://www.gov.uk/government/publications/security-in-dwellings-approved-document-q',
   'Security guidance for doors, windows and rooflights in new dwellings. Check the applicable scope and security standards.',
   '2027-01-01', 'approved');
