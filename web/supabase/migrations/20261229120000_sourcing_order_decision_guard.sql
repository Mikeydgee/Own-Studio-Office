-- An item linked to a client decision can only move to ordered, delivered or
-- installed once that decision is approved. A declined or withdrawn decision
-- blocks ordering until the item is reviewed and relinked. Existing rows are
-- left as they are.

create function studio_private.sourcing_decision_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  decision_status text;
begin
  if new.status not in ('ordered', 'delivered', 'installed') or new.decision_id is null then
    return new;
  end if;
  select d.status into decision_status
  from public.studio_project_decisions d
  where d.id = new.decision_id and d.project_id = new.project_id;
  if decision_status is null then
    raise exception 'The linked decision could not be found.' using errcode = '23514';
  end if;
  if decision_status <> 'approved' then
    raise exception 'Record an approving outcome for the linked decision before ordering this item.' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function studio_private.sourcing_decision_guard() from public, anon, authenticated;

drop trigger if exists studio_sourcing_decision_guard on public.studio_sourcing_items;
create trigger studio_sourcing_decision_guard
before insert or update of status, decision_id, project_id on public.studio_sourcing_items
for each row execute function studio_private.sourcing_decision_guard();
