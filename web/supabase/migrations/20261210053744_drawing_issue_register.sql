create table public.studio_drawing_issues (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  drawing_ref text not null check (drawing_ref = btrim(drawing_ref) and char_length(drawing_ref) between 1 and 120),
  revision text not null check (revision = btrim(revision) and char_length(revision) between 1 and 32),
  issued_on date not null check (isfinite(issued_on) and issued_on <= (now() at time zone 'Europe/London')::date),
  email_subject text check (char_length(email_subject) <= 180),
  recorded_by uuid default auth.uid() references auth.users(id) on delete set null,
  recorded_at timestamptz not null default now(),
  voided_by uuid references auth.users(id) on delete set null,
  voided_at timestamptz
);

create unique index studio_drawing_issue_active_revision on public.studio_drawing_issues
  (project_id, lower(drawing_ref), lower(revision)) where voided_at is null;
create index studio_drawing_issue_recent on public.studio_drawing_issues (project_id, issued_on desc, recorded_at desc, id desc);

alter table public.studio_drawing_issues enable row level security;
revoke all on public.studio_drawing_issues from public, anon, authenticated;
grant select on public.studio_drawing_issues to authenticated;
grant insert (project_id, drawing_ref, revision, issued_on, email_subject) on public.studio_drawing_issues to authenticated;
grant all on public.studio_drawing_issues to service_role;

create policy studio_drawing_issue_read on public.studio_drawing_issues for select to authenticated
using ((select studio_private.project_staff()));
create policy studio_drawing_issue_record on public.studio_drawing_issues for insert to authenticated
with check ((select studio_private.project_staff()) and recorded_by = (select auth.uid()));

create function studio_private.void_drawing_issue(project uuid, issue uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  update public.studio_drawing_issues set voided_at = now(), voided_by = (select auth.uid())
  where id = issue and project_id = project and voided_at is null;
  return found;
end;
$$;

create function public.studio_void_drawing_issue(project uuid, issue uuid)
returns boolean language sql security invoker set search_path = '' as $$
  select studio_private.void_drawing_issue(project, issue)
$$;

revoke all on function studio_private.void_drawing_issue(uuid, uuid), public.studio_void_drawing_issue(uuid, uuid)
  from public, anon, authenticated;
grant execute on function studio_private.void_drawing_issue(uuid, uuid), public.studio_void_drawing_issue(uuid, uuid)
  to authenticated;
