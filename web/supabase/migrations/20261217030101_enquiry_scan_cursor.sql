-- Internal checkpoint. Separate positions avoid a source switch skipping data.
create table public.studio_enquiry_sync_state (
  source text primary key check (source in ('bridge', 'snapshot')),
  after_id uuid,
  revision bigint not null default 0,
  last_checked_at timestamptz,
  last_full_scan_at timestamptz
);
insert into public.studio_enquiry_sync_state (source) values ('bridge'), ('snapshot');
alter table public.studio_enquiry_sync_state enable row level security;
revoke all on public.studio_enquiry_sync_state from public, anon, authenticated;
grant select, update on public.studio_enquiry_sync_state to service_role;

create function public.studio_ingest_enquiry_leads(
  p_source text, p_revision bigint, p_next_id uuid, p_rows jsonb, p_due_on date
) returns integer language plpgsql security invoker set search_path = '' as $$
declare
  prior_id uuid;
  added_count integer;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 100
    or p_due_on is null or not isfinite(p_due_on) then
    raise exception 'Invalid enquiry sync batch';
  end if;

  -- Also taken by the owner's skip action. An enquiry cannot be recreated by
  -- a sweep that raced with John choosing “Not a lead.”
  perform pg_advisory_xact_lock(1050630742);
  select after_id into prior_id
    from public.studio_enquiry_sync_state
    where source = p_source and revision = p_revision;
  if not found then return null; end if;
  if p_next_id is not null and prior_id is not null and p_next_id <= prior_id then
    raise exception 'Enquiry sync cursor did not advance';
  end if;

  with input as materialized (
    select distinct on (x.id) x.id,
      coalesce(nullif(btrim(left(x.name, 120)), ''), 'Website enquiry') as name,
      nullif(btrim(left(x.enquiry_type, 120)), '') as enquiry_type,
      nullif(btrim(left(x.reference, 200)), '') as reference,
      case when x.received_on ~ '^\d{4}-\d{2}-\d{2}$' then x.received_on end as received_on,
      coalesce(x.notify, false) as notify
    from jsonb_to_recordset(p_rows) x(
      id uuid, name text, enquiry_type text, reference text, received_on text, notify boolean
    )
    where x.id is not null
    order by x.id, x.notify desc nulls last
  ), new_leads as (
    insert into public.studio_opportunities
      (name, channel, stage, contact_name, source_note, next_step, next_on, source_enquiry_id)
    select btrim(left(concat_ws(' · ', i.name, i.enquiry_type), 120)),
      'website', 'new', i.name,
      btrim(left(concat_ws(' · ', concat_ws(' ', 'Website enquiry', i.reference), i.received_on), 200)),
      left(concat('Reply to the ', coalesce(lower(i.enquiry_type) || ' ', ''), 'enquiry'), 300),
      p_due_on, i.id
    from input i
    where not exists (select 1 from public.studio_enquiry_lead_skips s where s.enquiry_id = i.id)
    on conflict (source_enquiry_id) do nothing
    returning source_enquiry_id
  ), notices as (
    insert into public.studio_notifications (event_key, kind, payload)
    select 'enquiry:' || i.id, 'new_enquiry',
      jsonb_build_object('name', i.name, 'reference', i.reference)
    from new_leads n join input i on i.id = n.source_enquiry_id
    where i.notify
    on conflict (event_key) do nothing
  )
  select count(*) into added_count from new_leads;

  update public.studio_enquiry_sync_state set
    after_id = p_next_id, revision = p_revision + 1, last_checked_at = now(),
    last_full_scan_at = case when p_next_id is null then now() else last_full_scan_at end
    where source = p_source;
  return added_count;
end;
$$;

revoke all on function public.studio_ingest_enquiry_leads(text, bigint, uuid, jsonb, date) from public, anon, authenticated;
grant execute on function public.studio_ingest_enquiry_leads(text, bigint, uuid, jsonb, date) to service_role;

create or replace function public.studio_skip_enquiry_lead(e uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) or e is null then return false; end if;
  perform pg_advisory_xact_lock(1050630742);
  insert into public.studio_enquiry_lead_skips (enquiry_id, skipped_by)
  values (e, (select auth.uid())) on conflict (enquiry_id) do nothing;
  delete from public.studio_opportunities
  where source_enquiry_id = e and stage = 'new' and value_pence is null;
  return true;
end;
$$;
