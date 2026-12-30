-- GR-05: approved project evidence for F27 marketing packs. Facts, quotes,
-- awards, before/after pairs, visual review states and approved service or
-- location terms are stored per project. Only the owner approves; staff read.

create table public.studio_project_evidence (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  kind text not null check (kind in (
    'fact', 'quote', 'award', 'before_after', 'visual_review',
    'service_term', 'location_term', 'outcome'
  )),
  evidence_key text check (evidence_key is null or char_length(btrim(evidence_key)) between 1 and 120),
  label text check (label is null or char_length(btrim(label)) <= 160),
  value text check (value is null or char_length(btrim(value)) <= 2000),
  source_ref text check (source_ref is null or char_length(btrim(source_ref)) <= 300),
  approved boolean not null default false,
  verified boolean not null default false,
  client_label text check (client_label is null or char_length(btrim(client_label)) <= 120),
  metadata jsonb not null default '{}'::jsonb check (octet_length(metadata::text) <= 4000),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index studio_project_evidence_project_idx on public.studio_project_evidence (project_id, kind);

alter table public.studio_project_evidence enable row level security;
revoke all on public.studio_project_evidence from public, anon, authenticated;
grant select, insert, update, delete on public.studio_project_evidence to authenticated;
grant all on public.studio_project_evidence to service_role;

create policy studio_project_evidence_staff_select on public.studio_project_evidence
  for select to authenticated using ((select studio_private.rollout_staff()));
create policy studio_project_evidence_owner_insert on public.studio_project_evidence
  for insert to authenticated with check ((select studio_private.rollout_owner()));
create policy studio_project_evidence_owner_update on public.studio_project_evidence
  for update to authenticated using ((select studio_private.rollout_owner()))
  with check ((select studio_private.rollout_owner()));
create policy studio_project_evidence_owner_delete on public.studio_project_evidence
  for delete to authenticated using ((select studio_private.rollout_owner()));

create trigger studio_project_evidence_touch before update on public.studio_project_evidence
  for each row execute function studio_private.rollout_touch();
