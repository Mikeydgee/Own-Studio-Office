-- Explicit project design inputs are declarations, not regulatory advice.
create table public.studio_project_design_inputs (
  project_id uuid primary key references public.studio_projects(id) on delete cascade,
  jurisdiction text not null check (jurisdiction in ('england-other','england-london','scotland','wales','northern-ireland')),
  building_type text not null check (building_type in ('new-home','existing','commercial')),
  unusual_geometry boolean not null,
  recorded_by uuid not null references auth.users(id),
  recorded_at timestamptz not null default now()
);
alter table public.studio_project_design_inputs enable row level security;
revoke all on public.studio_project_design_inputs from public, anon, authenticated;
grant select on public.studio_project_design_inputs to authenticated;
grant all on public.studio_project_design_inputs to service_role;
create policy studio_design_inputs_staff_read on public.studio_project_design_inputs for select to authenticated
using ((select studio_private.project_staff()));

create function public.studio_set_design_inputs(target uuid, nation text, building text, atypical boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if studio_private.project_staff(true) is distinct from true or nation not in ('england-other','england-london','scotland','wales','northern-ireland')
    or building not in ('new-home','existing','commercial') or atypical is null then return false; end if;
  insert into public.studio_project_design_inputs(project_id,jurisdiction,building_type,unusual_geometry,recorded_by)
  select p.id,nation,building,atypical,(select auth.uid()) from public.studio_projects p where p.id=target
  on conflict(project_id) do update set jurisdiction=excluded.jurisdiction,building_type=excluded.building_type,
    unusual_geometry=excluded.unusual_geometry,recorded_by=excluded.recorded_by,recorded_at=now();
  return found;
end
$$;

-- Verified measurements are written only after an owner links a same-project
-- recorded survey/drawing, records what was measured and confirms it.
create table public.studio_project_measurements (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_projects(id),
  room_id uuid not null,
  measurement_key text not null check(measurement_key in ('ceiling-height','clear-height','clear-width','room-length')),
  value_mm integer not null check(value_mm between 1 and 1000000),
  revision integer not null default 1 check(revision > 0),
  source_drawing_id uuid not null references public.studio_drawing_issues(id),
  source_drawing_revision text not null,
  source_note text not null check(char_length(source_note) between 5 and 500),
  verified_by uuid not null references auth.users(id),
  verified_at timestamptz not null default now(),
  foreign key(project_id,room_id) references public.studio_project_rooms(project_id,id),
  unique(project_id,room_id,measurement_key)
);
create table public.studio_measurement_revisions (
  measurement_id uuid not null references public.studio_project_measurements(id),
  revision integer not null,
  snapshot jsonb not null check(jsonb_typeof(snapshot)='object'),
  primary key(measurement_id,revision)
);
alter table public.studio_project_measurements enable row level security;
alter table public.studio_measurement_revisions enable row level security;
revoke all on public.studio_project_measurements, public.studio_measurement_revisions from public, anon, authenticated;
grant select on public.studio_project_measurements, public.studio_measurement_revisions to authenticated;
grant all on public.studio_project_measurements, public.studio_measurement_revisions to service_role;
create policy studio_measurements_staff_read on public.studio_project_measurements for select to authenticated
using ((select studio_private.project_staff()));
create policy studio_measurement_revisions_staff_read on public.studio_measurement_revisions for select to authenticated
using ((select studio_private.project_staff()));

alter table public.studio_tasks
  add column work_goal text check (work_goal is null or char_length(work_goal) between 1 and 800),
  add column done_when text check (done_when is null or char_length(done_when) between 1 and 800),
  add column context_evidence_unavailable boolean not null default false,
  add column context_draft_dependencies jsonb not null default '[]'
    check (jsonb_typeof(context_draft_dependencies)='array' and jsonb_array_length(context_draft_dependencies) <= 24);

alter table public.studio_outbox add column context_evidence_blocked boolean not null default false;

-- A supported fact is fresh only while the same room/scope, measurement
-- revision and source drawing revision remain active.
create function studio_private.context_evidence_stale(target uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.studio_tasks t where t.id=target and t.context_evidence_unavailable) or exists (
    select 1 from public.studio_tasks t cross join lateral jsonb_array_elements(t.context_draft_dependencies) as used(item)
    where t.id=target and not exists (
      select 1 from public.studio_project_measurements m
      join public.studio_project_rooms r on r.id=m.room_id and r.active
      join public.studio_drawing_issues d on d.id=m.source_drawing_id and d.voided_at is null
      where m.id::text=used.item->>'id' and m.revision::text=used.item->>'revision'
        and m.project_id=coalesce(t.context_project_id,t.project_id)
        and (t.context_room_id is null or m.room_id=t.context_room_id)
        and d.project_id=m.project_id and d.revision=m.source_drawing_revision
    )
  )
$$;
revoke all on function studio_private.context_evidence_stale(uuid) from public, anon, authenticated;

create function public.studio_task_evidence_stale(target uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select case when studio_private.project_staff() is distinct from true then null else (
    select studio_private.context_evidence_stale(target) from public.studio_tasks t where t.id=target
      and ((not t.owner_only and t.agent<>'oscar') or studio_private.project_staff(true))
  ) end
$$;

create function public.studio_set_task_acceptance(target uuid, goal text, outcome text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare clean_goal text := nullif(btrim(goal),''); clean_outcome text := nullif(btrim(outcome),'');
begin
  if studio_private.project_staff() is distinct from true or char_length(clean_goal)>800 or char_length(clean_outcome)>800 then return false; end if;
  update public.studio_tasks t set work_goal=clean_goal,done_when=clean_outcome
  where t.id=target and t.status in ('queued','review','failed') and t.claim_token is null
    and ((not t.owner_only and t.agent<>'oscar') or studio_private.project_staff(true))
    and not exists (select 1 from public.studio_outbox o where o.task_id=t.id and o.status in ('queued','sending'));
  return found;
end
$$;

create function public.studio_record_project_measurement(target_project uuid, target_room uuid, measurement uuid,
  prior_revision integer, metric text, millimetres integer, drawing uuid, evidence text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare source_revision text; row public.studio_project_measurements; note text := nullif(btrim(evidence),'');
begin
  if studio_private.project_staff(true) is distinct from true or metric not in ('ceiling-height','clear-height','clear-width','room-length')
    or millimetres is null or millimetres not between 1 and 1000000 or note is null or char_length(note) not between 5 and 500
    or not exists(select 1 from public.studio_project_rooms r where r.id=target_room and r.project_id=target_project and r.active)
  then return null; end if;
  select d.revision into source_revision from public.studio_drawing_issues d
  where d.id=drawing and d.project_id=target_project and d.voided_at is null for share;
  if not found then return null; end if;
  if measurement is null and prior_revision=0 then
    insert into public.studio_project_measurements(project_id,room_id,measurement_key,value_mm,source_drawing_id,source_drawing_revision,source_note,verified_by)
    values(target_project,target_room,metric,millimetres,drawing,source_revision,note,(select auth.uid()))
    on conflict(project_id,room_id,measurement_key) do nothing returning * into row;
  elsif measurement is not null and prior_revision>0 then
    update public.studio_project_measurements m
    set value_mm=millimetres,source_drawing_id=drawing,source_drawing_revision=source_revision,source_note=note,
        revision=m.revision+1,verified_at=now(),verified_by=(select auth.uid())
    where m.id=measurement and m.project_id=target_project and m.room_id=target_room
      and m.measurement_key=metric and m.revision=prior_revision returning * into row;
  else return null; end if;
  if row.id is null then return null; end if;
  insert into public.studio_measurement_revisions values(row.id,row.revision,to_jsonb(row));
  if row.revision>1 then
    update public.studio_outbox o
    set status='attention', context_evidence_blocked=true, failure_reason='Measurement evidence changed after approval. Recheck the task; do not retry this message.'
    where o.status='queued' and o.task_id is not null
      and exists(select 1 from public.studio_tasks t cross join lateral jsonb_array_elements(t.context_draft_dependencies) used(item)
        where t.id=o.task_id and used.item->>'id'=row.id::text and used.item->>'revision'<>row.revision::text);
  end if;
  return row.id;
end
$$;

-- This expands no send permission: the existing owner/outbox checks still run.
create function studio_private.guard_context_mail_approval()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.task_id is not null and new.status='queued' and (new.context_evidence_blocked or studio_private.context_evidence_stale(new.task_id))
  then raise exception 'Recheck changed measurements before approving this draft' using errcode='23514';
  end if;
  return new;
end
$$;
revoke all on function studio_private.guard_context_mail_approval() from public, anon, authenticated;
create trigger studio_outbox_context_evidence before insert or update of status on public.studio_outbox
for each row execute function studio_private.guard_context_mail_approval();

-- A recheck asks only the existing in-app drafting worker to rerun. A
-- previously approved message stays separate; do not re-arm that message.
create function public.studio_request_evidence_recheck(target uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if studio_private.project_staff() is distinct from true then return false; end if;
  update public.studio_tasks t set status='queued', not_before=null, attempts=0, claimed_at=null
  where t.id=target and t.status='review' and t.claim_token is null and t.context_project_id is not null
    and ((not t.owner_only and t.agent<>'oscar') or studio_private.project_staff(true))
    and studio_private.context_evidence_stale(target)
    and not exists (select 1 from public.studio_outbox o where o.task_id=t.id);
  return found;
end
$$;
revoke all on function public.studio_request_evidence_recheck(uuid) from public, anon, authenticated;
grant execute on function public.studio_request_evidence_recheck(uuid) to authenticated;

revoke all on function public.studio_set_design_inputs(uuid,text,text,boolean), public.studio_task_evidence_stale(uuid),
  public.studio_set_task_acceptance(uuid,text,text), public.studio_record_project_measurement(uuid,uuid,uuid,integer,text,integer,uuid,text)
from public, anon, authenticated;
grant execute on function public.studio_set_design_inputs(uuid,text,text,boolean), public.studio_task_evidence_stale(uuid),
  public.studio_set_task_acceptance(uuid,text,text), public.studio_record_project_measurement(uuid,uuid,uuid,integer,text,integer,uuid,text)
to authenticated;
