-- Automatic follow-ups. A project finish makes one check-in and an enquiry
-- makes one reply or quiet nudge. Source columns make every automatic entry
-- traceable and prevent a second copy. Closed entries stay closed.

alter table public.studio_followups
  add column source text not null default 'manual',
  add column source_id uuid;

alter table public.studio_followups
  add constraint studio_followups_source_check check (
    (source = 'manual' and source_id is null)
    or (source in ('project', 'enquiry') and source_id is not null)
  );

-- One automatic entry per source and reason. Manual entries have no source id
-- and stay outside this rule.
create unique index studio_followups_auto_once
  on public.studio_followups (source, source_id, reason)
  where source_id is not null;

-- The project record had no finish date. Record it when final sign-off is
-- recorded, and fill it in for projects that are already complete.
alter table public.studio_projects add column completed_on date;

update public.studio_projects p
set completed_on = coalesce(
  (
    select max((a.created_at at time zone 'Europe/London')::date)
    from public.studio_project_activity a
    where a.project_id = p.id and a.text = 'Recorded final sign-off.'
  ),
  (p.updated_at at time zone 'Europe/London')::date
)
where p.status = 'completed' and p.completed_on is null;

create index studio_projects_completed_idx on public.studio_projects (completed_on)
  where status = 'completed';

create or replace function studio_private.project_signoff(project uuid, action text, note text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(action = 'record'), false) then return false; end if;
  if action = 'request' then
    update public.studio_projects set signoff_status = 'pending', signoff_note = null
    where id = project and signoff_status is null and open_snags = 0 and (progress >= 60 or current_stage >= 4);
  elsif action = 'record' and nullif(btrim(note), '') is not null and char_length(note) <= 800 then
    update public.studio_projects set signoff_status = 'signed', signoff_note = btrim(note),
      status = 'completed', progress = 100, current_stage = 6,
      completed_on = (now() at time zone 'Europe/London')::date
    where id = project and signoff_status = 'pending' and open_snags = 0;
  else
    return false;
  end if;
  return found;
end;
$$;

-- The pipeline stored a status but not the date it moved, so the quiet-nudge
-- rule had nothing to count from. Existing rows start at now(), which delays a
-- nudge instead of sending a burst of old ones.
alter table public.studio_enquiries
  add column status_changed_at timestamptz not null default now();

create index studio_enquiries_movement_idx
  on public.studio_enquiries (status, status_changed_at)
  where status in ('brief_sent', 'quoted');

create or replace function studio_private.record_enquiry_status_change()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status is distinct from old.status then
    new.status_changed_at := now();
  end if;
  return new;
end;
$$;

revoke all on function studio_private.record_enquiry_status_change()
  from public, anon, authenticated;

drop trigger if exists studio_enquiries_status_change on public.studio_enquiries;
create trigger studio_enquiries_status_change before update on public.studio_enquiries
  for each row execute function studio_private.record_enquiry_status_change();
