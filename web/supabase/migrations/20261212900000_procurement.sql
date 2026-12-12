-- Procurement and delivery scheduling.
-- Staff manage the schedule and order steps. Owners control share links and
-- can void a mistaken row. Void columns are not in the staff update grant.

alter table public.studio_sourcing_items
  add column quantity integer not null default 1 check (quantity between 1 and 9999),
  add column finish text check (finish is null or char_length(btrim(finish)) between 1 and 200),
  add column needed_on date check (needed_on is null or isfinite(needed_on)),
  add column expected_on date check (expected_on is null or isfinite(expected_on)),
  add column delivery_confirmed_on date check (
    delivery_confirmed_on is null
    or (isfinite(delivery_confirmed_on) and delivery_confirmed_on <= (now() at time zone 'Europe/London')::date)
  ),
  add column committed_on date check (
    committed_on is null
    or (isfinite(committed_on) and committed_on <= (now() at time zone 'Europe/London')::date)
  ),
  add column decision_id uuid,
  add column voided_at timestamptz,
  add column voided_by uuid references auth.users(id) on delete set null,
  add column void_reason text check (void_reason is null or char_length(btrim(void_reason)) between 1 and 500);

-- A sourcing item may link only to a decision on the same project.
alter table public.studio_project_decisions
  add constraint studio_decision_project_id unique (project_id, id);

alter table public.studio_sourcing_items
  add constraint studio_sourcing_decision foreign key (project_id, decision_id)
    references public.studio_project_decisions(project_id, id);

alter table public.studio_sourcing_items drop constraint studio_sourcing_items_status_check;
alter table public.studio_sourcing_items add constraint studio_sourcing_items_status_check
  check (status in ('proposed', 'sample_ordered', 'approved', 'declined', 'ordered', 'delivered', 'installed'));

-- Existing ordered rows predate the commitment date. Keep the record usable.
update public.studio_sourcing_items
set committed_on = (updated_at at time zone 'Europe/London')::date
where status in ('ordered', 'delivered', 'installed') and committed_on is null;

alter table public.studio_sourcing_items
  add constraint studio_sourcing_commitment_check
    check (status not in ('ordered', 'delivered', 'installed') or committed_on is not null),
  add constraint studio_sourcing_expected_check
    check (expected_on is null or committed_on is null or expected_on >= committed_on),
  add constraint studio_sourcing_delivery_check
    check (delivery_confirmed_on is null or committed_on is null or delivery_confirmed_on >= committed_on),
  add constraint studio_sourcing_void_check
    check ((voided_at is null and voided_by is null and void_reason is null)
      or (voided_at is not null and voided_by is not null and void_reason is not null));

create index studio_sourcing_needed on public.studio_sourcing_items (needed_on) where voided_at is null;
create index studio_sourcing_supplier on public.studio_sourcing_items (supplier) where voided_at is null;
create index studio_sourcing_decision on public.studio_sourcing_items (decision_id) where decision_id is not null;

grant insert (quantity, finish, needed_on, expected_on, delivery_confirmed_on, committed_on, decision_id)
  on public.studio_sourcing_items to authenticated;
grant update (quantity, finish, needed_on, expected_on, delivery_confirmed_on, committed_on, decision_id)
  on public.studio_sourcing_items to authenticated;

create function public.studio_void_sourcing_item(item uuid, reason text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  if item is null or reason is null or char_length(btrim(reason)) not between 1 and 500 then return false; end if;
  update public.studio_sourcing_items
  set voided_at = now(), voided_by = (select auth.uid()), void_reason = btrim(reason), updated_at = now()
  where id = item and voided_at is null;
  return found;
end;
$$;
revoke all on function public.studio_void_sourcing_item(uuid, text) from public, anon, authenticated;
grant execute on function public.studio_void_sourcing_item(uuid, text) to authenticated, service_role;

-- The client board must not show a voided row.
create or replace function public.studio_sourcing_board(link_hash text)
returns table(project_title text, items jsonb)
language sql stable security definer set search_path = '' as $$
  select p.title,
    coalesce(jsonb_agg(jsonb_build_object(
      'id', i.id,
      'room', i.room,
      'title', i.title,
      'url', i.url,
      'image_url', i.image_url,
      'supplier', i.supplier,
      'price_pence', i.price_pence,
      'lead_time', i.lead_time,
      'quantity', i.quantity,
      'finish', i.finish,
      'status', i.status,
      'client_note', i.client_note,
      'decided_at', i.decided_at,
      'decided_by_name', i.decided_by_name
    ) order by i.room, i.created_at) filter (where i.id is not null), '[]'::jsonb)
  from public.studio_sourcing_links l
  join public.studio_projects p on p.id = l.project_id
  left join public.studio_sourcing_items i on i.project_id = l.project_id and i.voided_at is null
  where l.token_hash = link_hash and l.expires_at > now()
  group by p.title;
$$;
revoke all on function public.studio_sourcing_board(text) from public, anon, authenticated;
grant execute on function public.studio_sourcing_board(text) to service_role;

-- A client may approve a sample as well as a proposed item. A voided row is closed.
create or replace function public.studio_sourcing_decide(
  link_hash text, item uuid, decision text, client_name text, client_message text
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  target_project uuid;
begin
  if link_hash is null or item is null or decision not in ('approved', 'declined') then return false; end if;
  if char_length(btrim(coalesce(client_name, ''))) not between 1 and 120 then return false; end if;
  if client_message is not null and char_length(client_message) > 500 then return false; end if;

  select l.project_id into target_project from public.studio_sourcing_links l
  where l.token_hash = link_hash and l.expires_at > now();
  if target_project is null then return false; end if;

  update public.studio_sourcing_items
  set status = decision, decided_at = now(), decided_by_name = btrim(client_name),
      client_note = nullif(btrim(client_message), ''), updated_at = now()
  where id = item and project_id = target_project and status in ('proposed', 'sample_ordered')
    and voided_at is null;
  return found;
end;
$$;
revoke all on function public.studio_sourcing_decide(text, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.studio_sourcing_decide(text, uuid, text, text, text) to service_role;
