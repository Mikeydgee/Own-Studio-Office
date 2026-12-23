-- GR-08: carry first-party source, UTM and referrer host from the enquiry feed
-- into the Growth lead. Known sources map to a channel; unsourced stays website.
-- The source note keeps the old website format when no source is present.

alter table public.studio_enquiry_feed
  add column if not exists source text check (source is null or char_length(source) <= 80),
  add column if not exists utm_source text check (utm_source is null or char_length(utm_source) <= 80),
  add column if not exists utm_medium text check (utm_medium is null or char_length(utm_medium) <= 80),
  add column if not exists utm_campaign text check (utm_campaign is null or char_length(utm_campaign) <= 120),
  add column if not exists utm_content text check (utm_content is null or char_length(utm_content) <= 120),
  add column if not exists utm_term text check (utm_term is null or char_length(utm_term) <= 120),
  add column if not exists referrer text check (referrer is null or char_length(referrer) <= 200);

create or replace function public.studio_ingest_enquiry_leads(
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
      coalesce(x.notify, false) as notify,
      nullif(btrim(left(x.source, 80)), '') as source,
      nullif(btrim(left(x.utm_source, 80)), '') as utm_source,
      nullif(btrim(left(x.utm_medium, 80)), '') as utm_medium,
      nullif(btrim(left(x.utm_campaign, 120)), '') as utm_campaign,
      nullif(btrim(left(x.utm_content, 120)), '') as utm_content,
      nullif(btrim(left(x.utm_term, 120)), '') as utm_term,
      nullif(btrim(left(x.referrer, 200)), '') as referrer,
      nullif(btrim(left(x.channel, 40)), '') as supplied_channel
    from jsonb_to_recordset(p_rows) x(
      id uuid, name text, enquiry_type text, reference text, received_on text, notify boolean,
      source text, utm_source text, utm_medium text, utm_campaign text, utm_content text,
      utm_term text, referrer text, channel text
    )
    where x.id is not null
    order by x.id, x.notify desc nulls last
  ), resolved as (
    select i.*,
      case
        when i.supplied_channel is not null
          then left(regexp_replace(lower(i.supplied_channel), '[^a-z0-9]+', '-', 'g'), 40)
        when lower(concat_ws(' ', i.utm_source, i.source, i.utm_medium, i.referrer)) ~ 'google|adwords|gclid' then 'google'
        when lower(concat_ws(' ', i.utm_source, i.source, i.utm_medium, i.referrer)) ~ 'instagram|(^|[^a-z])ig([^a-z]|$)' then 'instagram'
        when lower(concat_ws(' ', i.utm_source, i.source, i.utm_medium, i.referrer)) ~ 'facebook|meta\.com|(^|[^a-z])meta([^a-z]|$)' then 'facebook'
        when lower(concat_ws(' ', i.utm_source, i.source, i.utm_medium, i.referrer)) ~ 'pinterest' then 'pinterest'
        when lower(concat_ws(' ', i.utm_source, i.source, i.utm_medium, i.referrer)) ~ 'houzz' then 'houzz'
        when lower(concat_ws(' ', i.utm_source, i.source, i.utm_medium, i.referrer)) ~ 'bing|microsoft' then 'bing'
        when lower(concat_ws(' ', i.utm_source, i.source, i.utm_medium, i.referrer)) ~ 'linkedin' then 'linkedin'
        when lower(concat_ws(' ', i.utm_source, i.source, i.utm_medium, i.referrer)) ~ 'tiktok' then 'tiktok'
        when lower(concat_ws(' ', i.utm_source, i.source, i.utm_medium, i.referrer)) ~ 'newsletter' then 'newsletter'
        when lower(concat_ws(' ', i.utm_source, i.source, i.utm_medium, i.referrer)) ~ 'email' then 'email'
        when nullif(regexp_replace(lower(coalesce(i.utm_source, i.source, '')), '[^a-z0-9]+', '-', 'g'), '') is not null
          then left(trim(both '-' from regexp_replace(lower(coalesce(i.utm_source, i.source, '')), '[^a-z0-9]+', '-', 'g')), 40)
        when i.referrer is not null then 'referral'
        else 'website'
      end as channel
    from input i
  ), new_leads as (
    insert into public.studio_opportunities
      (name, channel, stage, contact_name, source_note, next_step, next_on, source_enquiry_id)
    select btrim(left(concat_ws(' · ', r.name, r.enquiry_type), 120)),
      r.channel, 'new', r.name,
      btrim(left(concat_ws(' · ',
        case when r.channel = 'website' then 'Website enquiry'
          else concat_ws(' ', r.channel, r.utm_campaign) end,
        r.reference, r.received_on), 200)),
      left(concat('Reply to the ', coalesce(lower(r.enquiry_type) || ' ', ''), 'enquiry'), 300),
      p_due_on, r.id
    from resolved r
    where not exists (select 1 from public.studio_enquiry_lead_skips s where s.enquiry_id = r.id)
    on conflict (source_enquiry_id) do nothing
    returning source_enquiry_id
  ), notices as (
    insert into public.studio_notifications (event_key, kind, payload)
    select 'enquiry:' || r.id, 'new_enquiry',
      jsonb_build_object('name', r.name, 'reference', r.reference)
    from new_leads n join resolved r on r.id = n.source_enquiry_id
    where r.notify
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
