-- Drawing files, evidence-backed checks, findings and annotations.
-- Files stay in the private studio-files bucket. Staff can read checks and
-- findings and add marks; only the owner can sign off or override a finding.

create table public.studio_drawing_files (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  drawing_issue_id uuid not null,
  revision text not null check (revision = btrim(revision) and char_length(revision) between 1 and 32),
  file_path text not null unique check (
    file_path ~ '^drawings/[0-9a-f-]{36}/[0-9a-f-]{36}\.(pdf|jpg|jpeg|png|webp)$'
  ),
  name text not null check (name = btrim(name) and char_length(name) between 1 and 180),
  media_type text not null check (media_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  bytes integer not null check (bytes between 1 and 26214400),
  check_status text not null default 'unchecked'
    check (check_status in ('unchecked', 'queued', 'running', 'complete', 'failed', 'signed-off')),
  uploaded_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (project_id, drawing_issue_id) references public.studio_drawing_issues(project_id, id)
);
create index studio_drawing_files_project on public.studio_drawing_files (project_id, created_at desc);
create index studio_drawing_files_issue on public.studio_drawing_files (drawing_issue_id);

create table public.studio_drawing_checks (
  id uuid primary key default gen_random_uuid(),
  drawing_file_id uuid not null references public.studio_drawing_files(id) on delete cascade,
  status text not null default 'queued'
    check (status in ('queued', 'running', 'complete', 'failed', 'signed-off')),
  findings jsonb not null default '[]'::jsonb
    check (jsonb_typeof(findings) = 'array' and jsonb_array_length(findings) <= 50),
  summary text check (summary is null or char_length(summary) <= 2000),
  model text check (model is null or char_length(model) <= 200),
  error text check (error is null or char_length(error) <= 500),
  override_reason text check (override_reason is null or char_length(override_reason) <= 1000),
  override_by uuid references auth.users(id) on delete set null,
  override_at timestamptz,
  signed_off_by uuid references auth.users(id) on delete set null,
  signed_off_at timestamptz,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  check (status <> 'signed-off' or (signed_off_by is not null and signed_off_at is not null))
);
create index studio_drawing_checks_file on public.studio_drawing_checks (drawing_file_id, created_at desc, id desc);

create table public.studio_drawing_findings (
  id uuid primary key default gen_random_uuid(),
  check_id uuid not null references public.studio_drawing_checks(id) on delete cascade,
  drawing_file_id uuid not null references public.studio_drawing_files(id) on delete cascade,
  category text not null check (category in ('regulation', 'quality')),
  severity text not null check (severity in ('low', 'medium', 'high')),
  topic text not null check (topic = btrim(topic) and char_length(topic) between 1 and 80),
  finding text not null check (finding = btrim(finding) and char_length(finding) between 1 and 600),
  why_it_matters text not null check (why_it_matters = btrim(why_it_matters) and char_length(why_it_matters) between 1 and 600),
  suggested_action text not null check (suggested_action = btrim(suggested_action) and char_length(suggested_action) between 1 and 600),
  source_label text not null check (source_label = btrim(source_label) and char_length(source_label) between 1 and 200),
  source_url text check (source_url is null or (source_url ~ '^https://' and char_length(source_url) <= 500)),
  confidence text not null check (confidence in ('high', 'medium', 'low')),
  status text not null default 'open' check (status in ('open', 'resolved')),
  resolution_note text check (resolution_note is null or char_length(resolution_note) <= 500),
  resolved_by uuid references auth.users(id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
create index studio_drawing_findings_check on public.studio_drawing_findings (check_id, severity, status);
create index studio_drawing_findings_file on public.studio_drawing_findings (drawing_file_id, status);

create table public.studio_drawing_annotations (
  id uuid primary key default gen_random_uuid(),
  drawing_file_id uuid not null references public.studio_drawing_files(id) on delete cascade,
  x integer not null check (x between 0 and 1000),
  y integer not null check (y between 0 and 1000),
  kind text not null check (kind in ('issue', 'question', 'check', 'note')),
  text text not null check (text = btrim(text) and char_length(text) between 1 and 1000),
  status text not null default 'open' check (status in ('open', 'resolved')),
  author_id uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index studio_drawing_annotations_file on public.studio_drawing_annotations (drawing_file_id, created_at, id);

alter table public.studio_drawing_files enable row level security;
alter table public.studio_drawing_checks enable row level security;
alter table public.studio_drawing_findings enable row level security;
alter table public.studio_drawing_annotations enable row level security;

revoke all on public.studio_drawing_files, public.studio_drawing_checks, public.studio_drawing_findings,
  public.studio_drawing_annotations from public, anon, authenticated;
grant select, insert, update, delete on public.studio_drawing_files, public.studio_drawing_checks,
  public.studio_drawing_findings, public.studio_drawing_annotations to authenticated;
grant all on public.studio_drawing_files, public.studio_drawing_checks, public.studio_drawing_findings,
  public.studio_drawing_annotations to service_role;

create policy studio_drawing_files_staff_read on public.studio_drawing_files
  for select to authenticated using ((select studio_private.project_staff()));
create policy studio_drawing_files_owner_write on public.studio_drawing_files
  for insert to authenticated with check (
    (select studio_private.project_staff(true)) and uploaded_by = (select auth.uid())
  );
create policy studio_drawing_files_owner_update on public.studio_drawing_files
  for update to authenticated
  using ((select studio_private.project_staff(true)))
  with check ((select studio_private.project_staff(true)));
create policy studio_drawing_files_owner_delete on public.studio_drawing_files
  for delete to authenticated using ((select studio_private.project_staff(true)));

create policy studio_drawing_checks_staff_read on public.studio_drawing_checks
  for select to authenticated using ((select studio_private.project_staff()));
create policy studio_drawing_checks_owner_insert on public.studio_drawing_checks
  for insert to authenticated with check (
    (select studio_private.project_staff(true)) and created_by = (select auth.uid())
  );
create policy studio_drawing_checks_owner_update on public.studio_drawing_checks
  for update to authenticated
  using ((select studio_private.project_staff(true)))
  with check ((select studio_private.project_staff(true)));
create policy studio_drawing_checks_owner_delete on public.studio_drawing_checks
  for delete to authenticated using ((select studio_private.project_staff(true)));

create policy studio_drawing_findings_staff_read on public.studio_drawing_findings
  for select to authenticated using ((select studio_private.project_staff()));
create policy studio_drawing_findings_owner_insert on public.studio_drawing_findings
  for insert to authenticated with check ((select studio_private.project_staff(true)));
create policy studio_drawing_findings_owner_update on public.studio_drawing_findings
  for update to authenticated
  using ((select studio_private.project_staff(true)))
  with check ((select studio_private.project_staff(true)));
create policy studio_drawing_findings_owner_delete on public.studio_drawing_findings
  for delete to authenticated using ((select studio_private.project_staff(true)));

create policy studio_drawing_annotations_staff_read on public.studio_drawing_annotations
  for select to authenticated using ((select studio_private.project_staff()));
create policy studio_drawing_annotations_staff_insert on public.studio_drawing_annotations
  for insert to authenticated with check (
    (select studio_private.project_staff()) and author_id = (select auth.uid())
  );
create policy studio_drawing_annotations_owner_update on public.studio_drawing_annotations
  for update to authenticated
  using ((select studio_private.project_staff(true)))
  with check ((select studio_private.project_staff(true)));
create policy studio_drawing_annotations_owner_delete on public.studio_drawing_annotations
  for delete to authenticated using ((select studio_private.project_staff(true)));

-- Owner sign-off. A high open finding needs a recorded reason (override).
create function public.studio_drawing_sign_off(p_check uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  target public.studio_drawing_checks%rowtype;
  clean_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  high_open boolean;
begin
  if studio_private.project_staff(true) is distinct from true or p_check is null then
    return null;
  end if;
  select * into target from public.studio_drawing_checks c
    where c.id = p_check and c.status = 'complete' for update;
  if not found then return null; end if;
  if clean_reason is not null and char_length(clean_reason) < 5 then return null; end if;
  select exists (
    select 1 from public.studio_drawing_findings f
    where f.check_id = target.id and f.severity = 'high' and f.status = 'open'
  ) into high_open;
  if high_open and clean_reason is null then return null; end if;
  update public.studio_drawing_checks c
    set status = 'signed-off',
        signed_off_by = (select auth.uid()),
        signed_off_at = now(),
        override_reason = case when clean_reason is not null then left(clean_reason, 1000) else c.override_reason end,
        override_by = case when clean_reason is not null then (select auth.uid()) else c.override_by end,
        override_at = case when clean_reason is not null then now() else c.override_at end
    where c.id = target.id;
  update public.studio_drawing_files f set check_status = 'signed-off', updated_at = now()
    where f.id = target.drawing_file_id;
  return jsonb_build_object('id', target.id, 'status', 'signed-off', 'override', clean_reason is not null);
end
$$;

create function public.studio_drawing_resolve_finding(p_finding uuid, p_note text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  clean_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if studio_private.project_staff(true) is distinct from true or p_finding is null
    or clean_note is null or char_length(clean_note) > 500 then
    return false;
  end if;
  update public.studio_drawing_findings f
    set status = 'resolved', resolution_note = clean_note,
        resolved_by = (select auth.uid()), resolved_at = now()
    where f.id = p_finding and f.status = 'open';
  return found;
end
$$;

revoke all on function public.studio_drawing_sign_off(uuid, text), public.studio_drawing_resolve_finding(uuid, text)
  from public, anon, authenticated;
grant execute on function public.studio_drawing_sign_off(uuid, text), public.studio_drawing_resolve_finding(uuid, text)
  to authenticated, service_role;
