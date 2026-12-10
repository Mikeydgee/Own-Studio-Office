alter table public.studio_drawing_issues add constraint studio_drawing_issue_project_id unique (project_id, id);

create table public.studio_project_decisions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  drawing_issue_id uuid,
  title text not null check (char_length(btrim(title)) between 1 and 160),
  detail text not null check (char_length(btrim(detail)) between 1 and 2000),
  kind text not null check (kind in ('design', 'scope_change')),
  needed_by date check (isfinite(needed_by)),
  blocks_work boolean not null default false,
  cost_impact_pence integer check (cost_impact_pence between -999999999 and 999999999),
  programme_days integer check (programme_days between -9999 and 9999),
  status text not null default 'open' check (status in ('open', 'approved', 'declined', 'withdrawn')),
  outcome_evidence text,
  outcome_on date check (isfinite(outcome_on) and outcome_on <= (now() at time zone 'Europe/London')::date),
  resolved_at timestamptz,
  resolved_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  version integer not null default 1,
  constraint studio_decision_project_drawing foreign key (project_id, drawing_issue_id)
    references public.studio_drawing_issues(project_id, id),
  check (
    (status = 'open' and outcome_evidence is null and outcome_on is null and resolved_at is null and resolved_by is null)
    or (status <> 'open' and coalesce(char_length(btrim(outcome_evidence)), 0) between 1 and 1000
      and outcome_on is not null and resolved_at is not null)
  )
);

create index studio_project_decisions_recent on public.studio_project_decisions
  (project_id, resolved_at desc nulls first, blocks_work desc, needed_by, created_at desc, id desc);
create index studio_project_decisions_open on public.studio_project_decisions
  (blocks_work desc, needed_by, created_at desc, id desc) where status = 'open';
create index studio_project_decisions_drawing on public.studio_project_decisions (project_id, drawing_issue_id);

alter table public.studio_project_decisions enable row level security;
revoke all on public.studio_project_decisions from public, anon, authenticated;
grant select on public.studio_project_decisions to authenticated;
grant insert (id, project_id, drawing_issue_id, title, detail, kind, needed_by, blocks_work, cost_impact_pence, programme_days)
  on public.studio_project_decisions to authenticated;
grant update (drawing_issue_id, title, detail, kind, needed_by, blocks_work, cost_impact_pence, programme_days)
  on public.studio_project_decisions to authenticated;
grant all on public.studio_project_decisions to service_role;

create policy studio_project_decisions_read on public.studio_project_decisions for select to authenticated
using ((select studio_private.project_staff()));
create policy studio_project_decisions_open on public.studio_project_decisions for insert to authenticated
with check ((select studio_private.project_staff()) and created_by = (select auth.uid()));
create policy studio_project_decisions_edit on public.studio_project_decisions for update to authenticated
using ((select studio_private.project_staff()) and status = 'open')
with check ((select studio_private.project_staff()) and status = 'open');

create function studio_private.log_project_decision()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  event_text text;
begin
  if new.drawing_issue_id is not null and (
    tg_op = 'INSERT' or new.drawing_issue_id is distinct from old.drawing_issue_id or
    (new.status = 'approved' and old.status = 'open')
  ) and not exists (
    select 1 from public.studio_drawing_issues d
    where d.id = new.drawing_issue_id and d.project_id = new.project_id and d.voided_at is null
  ) then
    raise exception 'Select a current drawing issue from this project.' using errcode = '23514';
  end if;

  if tg_op = 'INSERT' then
    event_text := 'Opened a project decision.';
  else
    new.version := old.version + 1;
    event_text := case new.status
      when 'approved' then 'Recorded approval for a project decision.'
      when 'declined' then 'Recorded that a project decision was declined.'
      when 'withdrawn' then 'Withdrew a project decision.'
      else 'Updated an open project decision.'
    end;
  end if;
  insert into public.studio_project_activity(project_id, actor, text) values (
    new.project_id, case when exists (
      select 1 from public.studio_members m where m.user_id = (select auth.uid()) and m.role = 'owner'
    ) then 'Studio owner' else 'Studio team' end, event_text
  );
  return new;
end;
$$;
revoke all on function studio_private.log_project_decision() from public, anon, authenticated;
create trigger studio_project_decisions_activity before insert or update of drawing_issue_id, title,
  detail, kind, needed_by, blocks_work, cost_impact_pence, programme_days, status on public.studio_project_decisions
  for each row execute function studio_private.log_project_decision();

create function studio_private.resolve_project_decision(project uuid, decision uuid, prior_version integer, outcome text, decision_date date, evidence text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  if outcome is null or outcome not in ('approved', 'declined', 'withdrawn') or
      coalesce(char_length(btrim(evidence)), 0) not between 1 and 1000 or
      decision_date is null or not isfinite(decision_date) or decision_date > (now() at time zone 'Europe/London')::date then
    return false;
  end if;
  update public.studio_project_decisions set status = outcome, outcome_evidence = btrim(evidence),
    outcome_on = decision_date, resolved_by = (select auth.uid()), resolved_at = now()
  where project_id = project and id = decision and version = prior_version and status = 'open';
  return found;
end;
$$;

create function public.studio_resolve_project_decision(project uuid, decision uuid, prior_version integer, outcome text, decision_date date, evidence text)
returns boolean language sql security invoker set search_path = '' as $$
  select studio_private.resolve_project_decision(project, decision, prior_version, outcome, decision_date, evidence)
$$;

revoke all on function studio_private.resolve_project_decision(uuid, uuid, integer, text, date, text),
  public.studio_resolve_project_decision(uuid, uuid, integer, text, date, text) from public, anon, authenticated;
grant execute on function studio_private.resolve_project_decision(uuid, uuid, integer, text, date, text),
  public.studio_resolve_project_decision(uuid, uuid, integer, text, date, text) to authenticated;
