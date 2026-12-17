-- F06 owner approvals, F07 daily brief snapshots, F08 client timeline.

create table public.studio_approval_confirmation (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null default auth.uid() references auth.users(id),
  subject_ref text not null,
  subject_version integer not null check (subject_version > 0),
  decision text not null check (decision in ('approve', 'edit', 'request_changes', 'delegate', 'snooze')),
  payload_hash text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index studio_approval_confirmation_subject_idx on public.studio_approval_confirmation (subject_ref, subject_version);

create table public.studio_approval_preference (
  user_id uuid not null references auth.users(id) on delete cascade,
  source_key text not null,
  wake_at timestamptz not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, source_key)
);

create table public.studio_approval_record (
  id uuid primary key default gen_random_uuid(),
  confirmation_id uuid not null unique references public.studio_approval_confirmation(id) on delete restrict,
  actor_id uuid not null default auth.uid() references auth.users(id),
  subject_ref text not null,
  subject_version integer not null check (subject_version > 0),
  decision text not null check (decision in ('approve', 'edit', 'request_changes', 'delegate', 'snooze')),
  payload_hash text not null,
  receipt_id text not null unique,
  result jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table public.studio_brief_snapshot (
  id uuid primary key default gen_random_uuid(),
  local_day date not null,
  audience_id uuid not null references auth.users(id),
  generated_at timestamptz not null default now(),
  as_of timestamptz not null,
  source_status jsonb not null default '{}'::jsonb,
  card_refs jsonb not null default '[]'::jsonb,
  revision integer not null default 1 check (revision > 0),
  summary text,
  created_at timestamptz not null default now(),
  unique (local_day, audience_id, revision)
);

create table public.studio_timeline_event (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references public.studio_projects(id) on delete cascade,
  client_id uuid references public.studio_clients(id) on delete set null,
  enquiry_id uuid,
  kind text not null,
  source_ref text not null,
  source_id uuid not null,
  occurred_at timestamptz not null,
  title text not null,
  summary text,
  evidence jsonb not null default '{}'::jsonb,
  visibility text not null default 'staff' check (visibility in ('client', 'staff', 'owner')),
  revision integer not null default 1 check (revision > 0),
  created_at timestamptz not null default now(),
  unique (source_ref, source_id)
);

create index studio_timeline_event_project_idx on public.studio_timeline_event (project_id, occurred_at desc, id desc);
create index studio_timeline_event_client_idx on public.studio_timeline_event (client_id, occurred_at desc, id desc);

create view public.studio_approval_index with (security_invoker = true) as
select 'task:' || t.id::text as source_key, 'task'::text as kind, t.id as source_id,
  1 as version, t.due_at, t.owner_only, t.status as state, t.created_at
from public.studio_tasks t
where t.status = 'review'
union all
select 'document:' || d.id::text, 'document', d.id, d.version, null::timestamptz, false, d.status, d.created_at
from public.studio_documents d
where d.status in ('pending', 'submitted')
union all
select 'email_template:' || e.id::text, 'email_template', e.id, e.version, null::timestamptz, false, e.status, e.created_at
from public.studio_email_templates e
where e.status in ('pending', 'submitted')
union all
select 'variation:' || v.id::text, 'variation', v.id, 1, null::timestamptz, false, v.status, v.requested_at
from public.studio_client_variations v
where v.status in ('requested', 'review', 'quoted')
union all
select 'sourcing:' || s.id::text, 'sourcing', s.id, s.terms_revision, null::timestamptz, false, s.status, s.created_at
from public.studio_sourcing_items s
where s.status in ('proposed', 'shortlisted');

alter table public.studio_approval_confirmation enable row level security;
alter table public.studio_approval_preference enable row level security;
alter table public.studio_approval_record enable row level security;
alter table public.studio_brief_snapshot enable row level security;
alter table public.studio_timeline_event enable row level security;

revoke all on public.studio_approval_confirmation, public.studio_approval_preference,
  public.studio_approval_record, public.studio_brief_snapshot, public.studio_timeline_event,
  public.studio_approval_index from public, anon, authenticated;

grant select, insert, update on public.studio_approval_confirmation, public.studio_approval_preference to authenticated;
grant select, insert on public.studio_approval_record to authenticated;
grant select, insert, update on public.studio_brief_snapshot to authenticated;
grant select, insert, update on public.studio_timeline_event to authenticated;
grant select on public.studio_approval_index to authenticated;
grant all on public.studio_approval_confirmation, public.studio_approval_preference,
  public.studio_approval_record, public.studio_brief_snapshot, public.studio_timeline_event to service_role;
grant all on public.studio_approval_index to service_role;

create policy studio_approval_confirmation_select on public.studio_approval_confirmation
  for select to authenticated using (actor_id = (select auth.uid()) or (select studio_private.rollout_owner()));
create policy studio_approval_confirmation_insert on public.studio_approval_confirmation
  for insert to authenticated with check (
    actor_id = (select auth.uid()) and (
      (select studio_private.rollout_owner())
      or ((select studio_private.rollout_staff()) and decision in ('edit', 'request_changes', 'delegate'))
    )
  );
create policy studio_approval_confirmation_update on public.studio_approval_confirmation
  for update to authenticated using (actor_id = (select auth.uid()) and (select studio_private.rollout_staff()))
  with check (
    actor_id = (select auth.uid()) and (
      (select studio_private.rollout_owner())
      or ((select studio_private.rollout_staff()) and decision in ('edit', 'request_changes', 'delegate'))
    )
  );

create policy studio_approval_preference_all on public.studio_approval_preference
  for all to authenticated using (user_id = (select auth.uid()) and (select studio_private.rollout_staff()))
  with check (user_id = (select auth.uid()) and (select studio_private.rollout_staff()));

create policy studio_approval_record_select on public.studio_approval_record
  for select to authenticated using ((select studio_private.rollout_owner()) or actor_id = (select auth.uid()));
create policy studio_approval_record_insert on public.studio_approval_record
  for insert to authenticated with check (
    actor_id = (select auth.uid()) and (
      (select studio_private.rollout_owner())
      or ((select studio_private.rollout_staff()) and decision <> 'approve')
    )
  );

create policy studio_brief_snapshot_owner_select on public.studio_brief_snapshot
  for select to authenticated using ((select studio_private.rollout_owner()) and audience_id = (select auth.uid()));
create policy studio_brief_snapshot_owner_insert on public.studio_brief_snapshot
  for insert to authenticated with check ((select studio_private.rollout_owner()) and audience_id = (select auth.uid()));
create policy studio_brief_snapshot_owner_update on public.studio_brief_snapshot
  for update to authenticated using ((select studio_private.rollout_owner()) and audience_id = (select auth.uid()))
  with check ((select studio_private.rollout_owner()) and audience_id = (select auth.uid()));

create policy studio_timeline_event_select on public.studio_timeline_event
  for select to authenticated using (
    (select studio_private.rollout_staff())
    and (visibility <> 'owner' or (select studio_private.rollout_owner()))
  );
create policy studio_timeline_event_insert on public.studio_timeline_event
  for insert to authenticated with check (
    (select studio_private.rollout_staff())
    and (visibility <> 'owner' or (select studio_private.rollout_owner()))
  );
create policy studio_timeline_event_update on public.studio_timeline_event
  for update to authenticated using (
    (select studio_private.rollout_staff())
    and (visibility <> 'owner' or (select studio_private.rollout_owner()))
  ) with check (
    (select studio_private.rollout_staff())
    and (visibility <> 'owner' or (select studio_private.rollout_owner()))
  );

create trigger studio_approval_preference_touch before update on public.studio_approval_preference
  for each row execute function studio_private.rollout_touch();
