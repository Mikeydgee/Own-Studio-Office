-- Separate verified source receipts from historical/manual project references.
create table public.studio_project_intakes (
  enquiry_id uuid primary key,
  project_id uuid not null unique references public.studio_projects(id) on delete restrict,
  source_ref text not null check (char_length(source_ref) between 1 and 200),
  source_fingerprint text not null check (source_fingerprint ~ '^[a-f0-9]{64}$'),
  verified_by uuid references auth.users(id) on delete set null,
  verified_at timestamptz not null default now()
);
alter table public.studio_project_intakes enable row level security;
revoke all on public.studio_project_intakes from public, anon, authenticated;
grant select on public.studio_project_intakes to authenticated;
create policy studio_project_intakes_read on public.studio_project_intakes for select to authenticated
  using ((select studio_private.project_staff()));

-- Only the server which performed the authoritative enquiry lookup may attest
-- the source. The form-supplied brief/title are never mistaken for source data.
create function public.studio_create_verified_project(
  p_actor uuid, p_enquiry uuid, p_reference text, p_fingerprint text,
  p_title text, p_type text, p_brief text, p_client text, p_company text
)
returns table(project_id uuid, created boolean)
language plpgsql security definer set search_path = '' as $$
declare
  existing_ids uuid[];
  target_project uuid;
begin
  if p_enquiry is null or char_length(btrim(coalesce(p_reference, ''))) not between 1 and 200
    or p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$'
    or char_length(btrim(coalesce(p_title, ''))) not between 1 and 160
    or p_type is null or p_type not in ('Residential','Commercial','eDesign')
    or char_length(coalesce(p_brief, '')) > 8000
    or char_length(coalesce(p_client, '')) > 160 or char_length(coalesce(p_company, '')) > 160
    or not exists (select 1 from public.studio_members m where m.user_id = p_actor and m.enabled)
  then return; end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('project-intake:' || p_enquiry::text, 0));
  select i.project_id into target_project from public.studio_project_intakes i where i.enquiry_id = p_enquiry;
  if target_project is not null then return query select target_project, false; return; end if;

  -- Do not create a duplicate for a project already associated via the historical
  -- source fields, or silently resolve an ambiguous old match.
  select array(select p.id from public.studio_projects p
    where p.source_enquiry_id = p_enquiry or (p.source_enquiry_id is null and p.source_ref = btrim(p_reference))
    order by p.created_at limit 2) into existing_ids;
  if cardinality(existing_ids) > 1 then return; end if;
  if cardinality(existing_ids) = 1 then return query select existing_ids[1], false; return; end if;

  -- An enquiry may exist in the verified source feed before it has a Desk
  -- pipeline row. Establish the FK without overwriting an existing status.
  insert into public.studio_enquiries(enquiry_id) values (p_enquiry) on conflict (enquiry_id) do nothing;
  insert into public.studio_projects(title, project_type, source_brief, source_ref, source_enquiry_id, client_name, client_company)
  values (btrim(p_title), p_type, p_brief, btrim(p_reference), p_enquiry, p_client, p_company)
  returning id into target_project;
  insert into public.studio_project_intakes(enquiry_id, project_id, source_ref, source_fingerprint, verified_by)
  values (p_enquiry, target_project, btrim(p_reference), p_fingerprint, p_actor);
  return query select target_project, true;
end;
$$;
revoke all on function public.studio_create_verified_project(uuid, uuid, text, text, text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.studio_create_verified_project(uuid, uuid, text, text, text, text, text, text, text) to service_role;

-- New source references are only written via the server-verified intake path.
revoke insert (source_ref) on public.studio_projects from authenticated;
create function studio_private.keep_verified_intake()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.source_enquiry_id is distinct from old.source_enquiry_id and exists (
    select 1 from public.studio_project_intakes i where i.project_id=old.id and i.enquiry_id is distinct from new.source_enquiry_id
  ) then raise exception 'Verified project intake source cannot be replaced' using errcode='23514'; end if;
  return new;
end;
$$;
revoke all on function studio_private.keep_verified_intake() from public, anon, authenticated;
create trigger studio_keep_verified_intake before update of source_enquiry_id on public.studio_projects
  for each row execute function studio_private.keep_verified_intake();


create table public.studio_project_survey_measurements (
  id uuid primary key default gen_random_uuid(),
  position bigint generated always as identity,
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  room text not null check (char_length(btrim(room)) between 1 and 80),
  label text not null check (char_length(btrim(label)) between 1 and 120),
  value_mm numeric(10,2) not null check (value_mm > 0 and value_mm <= 10000000),
  source_type text not null check (source_type in ('site_survey','verified_drawing','specialist_report','working_note')),
  source_ref text not null check (char_length(btrim(source_ref)) between 1 and 300),
  surveyed_on date not null check (isfinite(surveyed_on)),
  required_for_release boolean not null default true,
  captured_by uuid references auth.users(id) on delete set null,
  captured_at timestamptz not null default now(),
  verified_by uuid references auth.users(id) on delete set null,
  verified_at timestamptz,
  verification_note text check (verification_note is null or char_length(btrim(verification_note)) between 1 and 400)
);
create index studio_project_survey_measurements_latest on public.studio_project_survey_measurements
  (project_id, lower(room), lower(label), position desc);

create table public.studio_survey_assumptions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 160),
  detail text not null check (char_length(btrim(detail)) between 1 and 800),
  blocks_release boolean not null default true,
  proposed_by uuid references auth.users(id) on delete set null,
  proposed_at timestamptz not null default now(),
  resolved_by uuid references auth.users(id) on delete set null,
  resolved_at timestamptz,
  resolution text check (resolution is null or char_length(btrim(resolution)) between 1 and 500)
);
create index studio_survey_assumptions_project on public.studio_survey_assumptions (project_id, proposed_at desc);
alter table public.studio_project_survey_measurements enable row level security;
alter table public.studio_survey_assumptions enable row level security;
revoke all on public.studio_project_survey_measurements, public.studio_survey_assumptions from public, anon, authenticated;
grant select on public.studio_project_survey_measurements, public.studio_survey_assumptions to authenticated;
create policy studio_project_survey_measurements_read on public.studio_project_survey_measurements for select to authenticated
  using ((select studio_private.project_staff()));
create policy studio_survey_assumptions_read on public.studio_survey_assumptions for select to authenticated
  using ((select studio_private.project_staff()));

-- Serialise edits and construction evidence capture for the same project.
create function studio_private.project_survey_lock(p_project uuid)
returns void language sql security definer set search_path = '' as $$
  select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('project-survey:' || p_project::text, 0));
$$;
revoke all on function studio_private.project_survey_lock(uuid) from public, anon, authenticated;

create function public.studio_capture_survey_measurement(
  p_project uuid, p_room text, p_label text, p_value_mm numeric, p_source_type text,
  p_source_ref text, p_surveyed_on date, p_required boolean
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare created uuid; former_required boolean;
begin
  if not coalesce(studio_private.project_staff(), false) or p_project is null
    or char_length(btrim(coalesce(p_room, ''))) not between 1 and 80
    or char_length(btrim(coalesce(p_label, ''))) not between 1 and 120
    or p_value_mm is null or not (p_value_mm > 0 and p_value_mm <= 10000000) or p_value_mm <> round(p_value_mm, 2)
    or (p_source_type in ('site_survey','verified_drawing','specialist_report','working_note')) is not true
    or char_length(btrim(coalesce(p_source_ref, ''))) not between 1 and 300
    or p_surveyed_on is null or not isfinite(p_surveyed_on)
    or p_surveyed_on > (now() at time zone 'Europe/London')::date
  then return null; end if;
  perform studio_private.project_survey_lock(p_project);
  if not exists (select 1 from public.studio_projects p where p.id=p_project and p.signoff_status is distinct from 'signed') then return null; end if;
  select m.required_for_release into former_required from public.studio_project_survey_measurements m
  where m.project_id=p_project and lower(m.room)=lower(btrim(p_room)) and lower(m.label)=lower(btrim(p_label))
  order by m.position desc limit 1;
  -- A fresh revision must not make an existing release-critical measurement optional.
  insert into public.studio_project_survey_measurements
    (project_id, room, label, value_mm, source_type, source_ref, surveyed_on, required_for_release, captured_by)
  values (p_project,btrim(p_room),btrim(p_label),p_value_mm,p_source_type,btrim(p_source_ref),p_surveyed_on,
    coalesce(former_required, false) or coalesce(p_required, true), (select auth.uid()))
  returning id into created;
  return created;
end;
$$;

create function public.studio_verify_survey_measurement(p_project uuid, p_measurement uuid, p_note text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) or p_project is null
    or char_length(btrim(coalesce(p_note, ''))) not between 1 and 400 then return false; end if;
  perform studio_private.project_survey_lock(p_project);
  update public.studio_project_survey_measurements m
  set verified_by=(select auth.uid()), verified_at=now(), verification_note=btrim(p_note)
  where m.id=p_measurement and m.project_id=p_project and m.verified_at is null and m.source_type <> 'working_note'
    and exists (select 1 from public.studio_projects p where p.id=m.project_id and p.signoff_status is distinct from 'signed')
    and not exists (select 1 from public.studio_project_survey_measurements newer where newer.project_id=m.project_id
      and lower(newer.room)=lower(m.room) and lower(newer.label)=lower(m.label) and newer.position>m.position);
  return found;
end;
$$;

create function public.studio_propose_survey_assumption(p_project uuid, p_title text, p_detail text, p_blocks boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare created uuid;
begin
  if not coalesce(studio_private.project_staff(), false) or p_project is null
    or char_length(btrim(coalesce(p_title, ''))) not between 1 and 160
    or char_length(btrim(coalesce(p_detail, ''))) not between 1 and 800 then return null; end if;
  perform studio_private.project_survey_lock(p_project);
  if not exists (select 1 from public.studio_projects p where p.id=p_project and p.signoff_status is distinct from 'signed') then return null; end if;
  insert into public.studio_survey_assumptions(project_id,title,detail,blocks_release,proposed_by)
  values (p_project,btrim(p_title),btrim(p_detail),coalesce(p_blocks,true),(select auth.uid())) returning id into created;
  return created;
end;
$$;

create function public.studio_resolve_survey_assumption(p_project uuid, p_assumption uuid, p_note text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) or p_project is null
    or char_length(btrim(coalesce(p_note, ''))) not between 1 and 500 then return false; end if;
  perform studio_private.project_survey_lock(p_project);
  update public.studio_survey_assumptions a set resolved_at=now(), resolved_by=(select auth.uid()), resolution=btrim(p_note)
  where a.id=p_assumption and a.project_id=p_project and a.resolved_at is null
    and exists (select 1 from public.studio_projects p where p.id=a.project_id and p.signoff_status is distinct from 'signed');
  return found;
end;
$$;
revoke all on function public.studio_capture_survey_measurement(uuid,text,text,numeric,text,text,date,boolean),
  public.studio_verify_survey_measurement(uuid,uuid,text), public.studio_propose_survey_assumption(uuid,text,text,boolean),
  public.studio_resolve_survey_assumption(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.studio_capture_survey_measurement(uuid,text,text,numeric,text,text,date,boolean),
  public.studio_verify_survey_measurement(uuid,uuid,text), public.studio_propose_survey_assumption(uuid,text,text,boolean),
  public.studio_resolve_survey_assumption(uuid,uuid,text) to authenticated;

create function studio_private.latest_project_survey_measurements(p_project uuid)
returns setof public.studio_project_survey_measurements language sql stable security definer set search_path = '' as $$
  select distinct on (lower(m.room), lower(m.label)) m.*
  from public.studio_project_survey_measurements m where m.project_id = p_project
  order by lower(m.room), lower(m.label), m.position desc;
$$;

create function studio_private.project_measurements_ready(p_project uuid, p_room text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select bool_and(m.verified_at is not null) from studio_private.latest_project_survey_measurements(p_project) m
    where m.required_for_release and (p_room is null or lower(m.room)=lower(btrim(p_room)))), false)
    and not exists (select 1 from public.studio_survey_assumptions a
      where a.project_id=p_project and a.blocks_release and a.resolved_at is null);
$$;

create function studio_private.project_measurements_ready(p_project uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select studio_private.project_measurements_ready(p_project, null);
$$;

create function public.studio_project_survey_status(p_project uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(), false)
    or not exists (select 1 from public.studio_projects p where p.id=p_project) then return null; end if;
  return jsonb_build_object('ready', studio_private.project_measurements_ready(p_project), 'measurements',
    coalesce((select jsonb_agg(to_jsonb(m) order by lower(m.room), lower(m.label))
      from studio_private.latest_project_survey_measurements(p_project) m), '[]'::jsonb));
end;
$$;
revoke all on function studio_private.latest_project_survey_measurements(uuid), studio_private.project_measurements_ready(uuid),
 studio_private.project_measurements_ready(uuid,text), public.studio_project_survey_status(uuid) from public, anon, authenticated;
grant execute on function public.studio_project_survey_status(uuid) to authenticated;

alter table public.studio_drawing_issues add column issue_purpose text not null default 'general'
  check (issue_purpose in ('general','concept','construction')),
  add column survey_room text check (survey_room is null or char_length(btrim(survey_room)) between 1 and 80),
  add column survey_evidence jsonb,
  add constraint studio_drawing_survey_room check ((issue_purpose='construction') = (survey_room is not null));
grant insert (issue_purpose,survey_room) on public.studio_drawing_issues to authenticated;

create function studio_private.require_construction_survey()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.issue_purpose = 'construction' then
    perform studio_private.project_survey_lock(new.project_id);
    if nullif(btrim(new.survey_room), '') is null or not studio_private.project_measurements_ready(new.project_id,new.survey_room)
      or exists (select 1 from studio_private.latest_project_survey_measurements(new.project_id) m where m.required_for_release
        and lower(m.room)=lower(btrim(new.survey_room)) and (m.verified_at at time zone 'Europe/London')::date > new.issued_on) then
      raise exception 'Construction issue requires verified survey evidence' using errcode='23514';
    end if;
    new.survey_evidence := (select jsonb_agg(jsonb_build_object('id',m.id,'room',m.room,'label',m.label,
      'value_mm',m.value_mm,'source_type',m.source_type,'source_ref',m.source_ref,'surveyed_on',m.surveyed_on,
      'verified_at',m.verified_at,'verified_by',m.verified_by,'verification_note',m.verification_note) order by m.room,m.label)
      from studio_private.latest_project_survey_measurements(new.project_id) m where m.required_for_release
        and lower(m.room)=lower(btrim(new.survey_room)));
  end if;
  return new;
end;
$$;
revoke all on function studio_private.require_construction_survey() from public, anon, authenticated;
create trigger studio_construction_survey before insert on public.studio_drawing_issues
  for each row execute function studio_private.require_construction_survey();

-- Proposed lessons enter the existing owner-only review workflow; no agent
-- prompt and no global approval memory changes are performed by this path.
alter table public.studio_documents add column learning_project_id uuid references public.studio_projects(id) on delete restrict;
create function public.studio_submit_project_learning(p_project uuid, p_title text, p_body text, p_note text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare created uuid;
begin
  if not coalesce(studio_private.project_staff(), false)
    or not exists (select 1 from public.studio_projects p where p.id=p_project)
    or char_length(btrim(coalesce(p_body,''))) not between 1 and 4000 then return null; end if;
  created := public.studio_create_document(p_title, 'process', btrim(p_body), p_note);
  if created is not null then
    update public.studio_documents d set learning_project_id=p_project where d.id=created;
  end if;
  return created;
end;
$$;
revoke all on function public.studio_submit_project_learning(uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.studio_submit_project_learning(uuid,text,text,text) to authenticated;

create table public.studio_client_feedback (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 1200),
  source text not null check (source in ('client_view','studio')),
  submitted_by uuid references auth.users(id) on delete set null,
  assigned_owner uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references auth.users(id) on delete set null,
  resolution text check (resolution is null or char_length(btrim(resolution)) between 1 and 600)
);
create index studio_feedback_project on public.studio_client_feedback (project_id, created_at desc);
alter table public.studio_client_feedback enable row level security;
revoke all on public.studio_client_feedback from public, anon, authenticated;
grant select on public.studio_client_feedback to authenticated;
create policy studio_feedback_owner_read on public.studio_client_feedback for select to authenticated
  using ((select studio_private.project_staff(true)));

create function studio_private.record_client_feedback(p_project uuid, p_body text, p_source text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare created uuid; studio_owner uuid;
begin
  if (select auth.uid()) is null or p_project is null
    or char_length(btrim(coalesce(p_body,''))) not between 1 and 1200
    or not exists (select 1 from public.studio_projects p where p.id=p_project) then return null; end if;
  select m.user_id into studio_owner from public.studio_members m where m.role='owner' and m.enabled
    order by (m.user_id=(select auth.uid())) desc, m.user_id limit 1;
  if studio_owner is null then return null; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('feedback:' || p_project::text, 0));
  select f.id into created from public.studio_client_feedback f where f.project_id=p_project
    and f.submitted_by=(select auth.uid()) and f.source=p_source and f.body=btrim(p_body) and f.resolved_at is null limit 1;
  if created is not null then return created; end if;
  insert into public.studio_client_feedback(project_id,body,source,submitted_by,assigned_owner)
  values (p_project,btrim(p_body),p_source,(select auth.uid()),studio_owner) returning id into created;
  return created;
end;
$$;
revoke all on function studio_private.record_client_feedback(uuid,text,text) from public, anon, authenticated;

create function public.studio_record_client_feedback(p_project uuid, p_body text)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true),false) then return null; end if;
  return studio_private.record_client_feedback(p_project,p_body,'studio');
end;
$$;

-- The stable named-client membership helper belongs to the viewer lane.
-- Standalone installs must refuse, never fall back to a public project link.
create function public.studio_client_submit_feedback(p_project uuid, p_body text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare permitted boolean;
begin
  if p_project is null or (select auth.uid()) is null
    or pg_catalog.to_regprocedure('studio_private.client_project_member(uuid)') is null then return null; end if;
  execute 'select studio_private.client_project_member($1)' into permitted using p_project;
  if permitted is not true then return null; end if;
  return studio_private.record_client_feedback(p_project,p_body,'client_view');
end;
$$;

create function public.studio_work_client_feedback(p_project uuid, p_feedback uuid, p_action text, p_note text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true),false) then return false; end if;
  if p_action='assign' then
    update public.studio_client_feedback f set assigned_owner=(select auth.uid())
    where f.id=p_feedback and f.project_id=p_project and f.resolved_at is null;
  elsif p_action='resolve' and char_length(btrim(coalesce(p_note,''))) between 1 and 600 then
    update public.studio_client_feedback f set resolved_at=now(), resolved_by=(select auth.uid()), resolution=btrim(p_note)
    where f.id=p_feedback and f.project_id=p_project and f.resolved_at is null and f.assigned_owner=(select auth.uid());
  else return false;
  end if;
  return found;
end;
$$;
revoke all on function public.studio_record_client_feedback(uuid,text), public.studio_client_submit_feedback(uuid,text),
  public.studio_work_client_feedback(uuid,uuid,text,text) from public, anon, authenticated;
grant execute on function public.studio_record_client_feedback(uuid,text), public.studio_client_submit_feedback(uuid,text),
  public.studio_work_client_feedback(uuid,uuid,text,text) to authenticated;
