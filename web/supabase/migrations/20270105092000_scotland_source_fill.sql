-- Restore four Scotland handbook sources that the devolved nation seed dropped.
-- The unique key is (nation, building_scope, use_scope, part, version_label).
-- Sanitation shares Section 3 with ventilation and access shares Section 4
-- with stairs and guarding, so those rows need their own part labels.

insert into public.studio_regulation_sources
  (nation, building_scope, use_scope, topic, part, title, version_label, effective_date, status,
   official_url, summary, last_checked, approval_state)
values
  ('scotland', 'domestic', 'residential', 'sanitation', 'Section 3 (sanitation)',
   'Scottish Building Standards technical handbook - domestic: Section 3 Environment (sanitation)', 'April 2026 edition (applies to building warrants submitted on or after 6 April 2026)',
   '2026-04-06', 'current', 'https://www.gov.scot/publications/building-standards-technical-handbook-domestic-april-2026-pdf',
   'Scottish technical handbook guidance on sanitation, water and drainage for domestic buildings. Check the domestic handbook edition for the building warrant date with the local authority verifier. Decision support only.',
   '2027-01-01', 'approved'),
  ('scotland', 'domestic', 'residential', 'access', 'Section 4 (access)',
   'Scottish Building Standards technical handbook - domestic: Section 4 Safety (access)', 'April 2026 edition (applies to building warrants submitted on or after 6 April 2026)',
   '2026-04-06', 'current', 'https://www.gov.scot/publications/building-standards-technical-handbook-domestic-april-2026-pdf',
   'Scottish technical handbook guidance on access and safety for domestic buildings. Check the domestic handbook edition for the building warrant date with the local authority verifier. Decision support only.',
   '2027-01-01', 'approved'),
  ('scotland', 'commercial', 'commercial', 'sanitation', 'Section 3 (sanitation)',
   'Scottish Building Standards technical handbook - non-domestic: Section 3 Environment (sanitation)', 'April 2026 edition (applies to building warrants submitted on or after 6 April 2026)',
   '2026-04-06', 'current', 'https://www.gov.scot/publications/building-standards-technical-handbook-non-domestic-april-2026-pdf',
   'Scottish technical handbook guidance on sanitation, water and drainage for non-domestic buildings. Check the non-domestic handbook edition for the building warrant date with the local authority verifier. Decision support only.',
   '2027-01-01', 'approved'),
  ('scotland', 'commercial', 'commercial', 'access', 'Section 4 (access)',
   'Scottish Building Standards technical handbook - non-domestic: Section 4 Safety (access)', 'April 2026 edition (applies to building warrants submitted on or after 6 April 2026)',
   '2026-04-06', 'current', 'https://www.gov.scot/publications/building-standards-technical-handbook-non-domestic-april-2026-pdf',
   'Scottish technical handbook guidance on access and safety for non-domestic buildings. Check the non-domestic handbook edition for the building warrant date with the local authority verifier. Decision support only.',
   '2027-01-01', 'approved')
on conflict (nation, building_scope, use_scope, part, version_label) do nothing;
