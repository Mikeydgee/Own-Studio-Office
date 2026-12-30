-- Preserve what was actually reviewed. Historical decisions with no saved
-- terms are not converted into versioned approvals.
alter table public.studio_sourcing_items
  add column terms_revision integer not null default 1 check (terms_revision > 0),
  add column decision_revision integer check (decision_revision is null or decision_revision = terms_revision),
  add column legacy_decision jsonb;

create table public.studio_sourcing_decisions (
  item_id uuid not null references public.studio_sourcing_items(id) on delete cascade,
  revision integer not null check (revision > 0),
  outcome text not null check (outcome in ('approved', 'declined')),
  source text not null check (source in ('client_link', 'studio')),
  actor text not null check (char_length(actor) between 1 and 120),
  actor_id uuid references auth.users(id) on delete set null,
  note text check (char_length(note) <= 500),
  decided_at timestamptz not null default now(),
  shown_terms jsonb not null,
  primary key (item_id, revision)
);
alter table public.studio_sourcing_decisions enable row level security;
revoke all on public.studio_sourcing_decisions from public, anon, authenticated;
grant select on public.studio_sourcing_decisions to authenticated, service_role;
create policy studio_sourcing_decisions_read on public.studio_sourcing_decisions
  for select to authenticated using ((select studio_private.project_staff()));

-- One allowlist for the client board, decision receipts and change detection.
-- The supplier's mutable website is a link, not part of the approval evidence.
create function studio_private.sourcing_terms(i public.studio_sourcing_items)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'room', i.room, 'title', i.title, 'url', i.url, 'image_url', i.image_url,
    'supplier', i.supplier, 'price_pence', i.price_pence, 'currency', 'GBP',
    'lead_time', i.lead_time, 'quantity', i.quantity, 'finish', i.finish
  );
$$;
revoke all on function studio_private.sourcing_terms(public.studio_sourcing_items) from public, anon, authenticated;

create function studio_private.sourcing_revision_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.status not in ('proposed', 'sample_ordered') then
      raise exception 'Add a proposal before recording a procurement decision' using errcode = '23514';
    end if;
    return new;
  end if;

  if studio_private.sourcing_terms(new) is distinct from studio_private.sourcing_terms(old) then
    if old.status in ('ordered', 'delivered', 'installed') then
      raise exception 'Committed items keep their original terms. Void and add a replacement instead' using errcode = '23514';
    end if;
    new.terms_revision := old.terms_revision + 1;
    new.decision_revision := null;
    new.status := case when old.status = 'sample_ordered' then 'sample_ordered' else 'proposed' end;
    if old.decision_revision is null and old.status in ('approved', 'declined') and old.legacy_decision is null then
      new.legacy_decision := jsonb_build_object('recorded_status', old.status,
        'decided_by_name', old.decided_by_name, 'decided_at', old.decided_at, 'client_note', old.client_note);
    end if;
    new.decided_at := null;
    new.decided_by_name := null;
    new.client_note := null;
  end if;

  if new.terms_revision = old.terms_revision and new.status <> old.status
    and (old.status in ('approved', 'declined') or old.status in ('ordered', 'delivered', 'installed'))
    and not ((old.status = 'approved' and new.status = 'ordered')
      or (old.status = 'approved' and old.decision_revision is null and new.status = 'declined')
      or (old.status = 'ordered' and new.status = 'delivered')
      or (old.status = 'delivered' and new.status = 'installed')) then
    raise exception 'Use the current procurement decision or revise the proposed terms' using errcode = '23514';
  end if;

  if new.status in ('approved', 'declined')
    and (new.status is distinct from old.status or new.decision_revision is distinct from old.decision_revision)
    and not exists (select 1 from public.studio_sourcing_decisions d where d.item_id = new.id
      and d.revision = new.terms_revision and d.revision = new.decision_revision and d.outcome = new.status) then
    raise exception 'Record a decision on the current procurement revision' using errcode = '23514';
  end if;
  if new.status = 'ordered' and old.status <> 'ordered'
    and (old.status <> 'approved' or old.decision_revision is distinct from old.terms_revision
      or not exists (select 1 from public.studio_sourcing_decisions d where d.item_id = new.id
        and d.revision = new.terms_revision and d.outcome = 'approved')) then
    raise exception 'A current approval is required before ordering' using errcode = '23514';
  end if;
  if (new.status = 'delivered' and old.status not in ('ordered', 'delivered'))
    or (new.status = 'installed' and old.status not in ('delivered', 'installed'))
    or (old.status in ('ordered', 'delivered', 'installed') and new.status not in ('ordered', 'delivered', 'installed')) then
    raise exception 'Invalid procurement status transition' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function studio_private.sourcing_revision_guard() from public, anon, authenticated;
create trigger studio_sourcing_revision_guard before insert or update on public.studio_sourcing_items
  for each row execute function studio_private.sourcing_revision_guard();

-- Only decision functions write evidence. Prevent direct changes to the
-- redundant current decision metadata through the staff table grant.
revoke insert (client_note, decided_at, decided_by_name), update (client_note, decided_at, decided_by_name) on public.studio_sourcing_items from authenticated;

create function studio_private.record_sourcing_decision(
  target_project uuid, item uuid, expected_revision integer, choice text,
  signer text, message text, decision_source text, studio_user uuid
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  row_now public.studio_sourcing_items;
begin
  if choice is null or choice not in ('approved', 'declined')
    or char_length(btrim(coalesce(signer, ''))) not between 1 and 120
    or char_length(coalesce(message, '')) > 500 then return false; end if;

  select i.* into row_now from public.studio_sourcing_items i
  where i.project_id = target_project and i.id = item and i.voided_at is null
    and i.terms_revision = expected_revision
    and (i.status in ('proposed', 'sample_ordered') or (i.status = 'approved' and i.decision_revision is null))
  for update;
  if not found then return false; end if;

  insert into public.studio_sourcing_decisions
    (item_id, revision, outcome, source, actor, actor_id, note, shown_terms)
  values (item, row_now.terms_revision, choice, decision_source, btrim(signer), studio_user,
    nullif(btrim(message), ''), studio_private.sourcing_terms(row_now));

  update public.studio_sourcing_items
  set status = choice, decision_revision = row_now.terms_revision,
    decided_at = now(), decided_by_name = btrim(signer), client_note = nullif(btrim(message), ''),
    legacy_decision = case when row_now.status = 'approved' and row_now.decision_revision is null
      and row_now.legacy_decision is null then jsonb_build_object('recorded_status', row_now.status,
        'decided_by_name', row_now.decided_by_name, 'decided_at', row_now.decided_at, 'client_note', row_now.client_note)
      else row_now.legacy_decision end,
    updated_at = now()
  where id = item;
  return true;
end;
$$;
revoke all on function studio_private.record_sourcing_decision(uuid, uuid, integer, text, text, text, text, uuid)
  from public, anon, authenticated;

create function public.studio_sourcing_decide(
  link_hash text, item uuid, decision text, client_name text, client_message text, expected_revision integer
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  target_project uuid;
begin
  select l.project_id into target_project from public.studio_sourcing_links l
  where l.token_hash = link_hash and l.expires_at > now() for share;
  if target_project is null then return false; end if;
  return studio_private.record_sourcing_decision(target_project, item, expected_revision, decision,
    client_name, client_message, 'client_link', null);
end;
$$;
revoke all on function public.studio_sourcing_decide(text, uuid, text, text, text, integer)
  from public, anon, authenticated;
grant execute on function public.studio_sourcing_decide(text, uuid, text, text, text, integer) to service_role;

-- Any form still open from before rollout must refresh, not approve terms it did not see.
create or replace function public.studio_sourcing_decide(
  link_hash text, item uuid, decision text, client_name text, client_message text
)
returns boolean language sql security definer set search_path = '' as $$ select false; $$;

create function public.studio_sourcing_studio_decide(project uuid, item uuid, expected_revision integer, decision text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(), false) then return false; end if;
  return studio_private.record_sourcing_decision(project, item, expected_revision, decision,
    'Studio team', null, 'studio', (select auth.uid()));
end;
$$;
revoke all on function public.studio_sourcing_studio_decide(uuid, uuid, integer, text) from public, anon, authenticated;
grant execute on function public.studio_sourcing_studio_decide(uuid, uuid, integer, text) to authenticated;

create or replace function public.studio_sourcing_board(link_hash text)
returns table(project_title text, items jsonb)
language sql stable security definer set search_path = '' as $$
  select p.title,
    coalesce(jsonb_agg(studio_private.sourcing_terms(i) || jsonb_build_object(
      'id', i.id, 'terms_revision', i.terms_revision,
      'status', case when i.status = 'approved' and i.decision_revision is null then 'proposed' else i.status end,
      'decision_source', d.source,
      'client_note', d.note, 'decided_at', d.decided_at, 'decided_by_name', d.actor
    ) order by i.room, i.created_at) filter (where i.id is not null), '[]'::jsonb)
  from public.studio_sourcing_links l
  join public.studio_projects p on p.id = l.project_id
  left join public.studio_sourcing_items i on i.project_id = l.project_id and i.voided_at is null
  left join public.studio_sourcing_decisions d on d.item_id = i.id and d.revision = i.decision_revision
  where l.token_hash = link_hash and l.expires_at > now()
  group by p.title;
$$;

-- Match internal sign-off: an unknown snag count must not be treated as clear.
-- Retain past rows as-is; the London date belongs only to a new sign-off.
create function public.studio_client_sign(link_hash text, client_name text, expected_revision integer)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  target_project uuid;
  clean_name text := btrim(coalesce(client_name, ''));
begin
  if char_length(clean_name) not between 1 and 120 then return false; end if;
  select l.project_id into target_project from public.studio_client_links l
  where l.token_hash = link_hash and l.expires_at > now() for share;
  if target_project is null then return false; end if;

  update public.studio_projects p
  set signoff_status = 'signed',
      signoff_note = 'Client sign-off via project link — ' || clean_name,
      status = 'completed', progress = 100, current_stage = 6,
      completed_on = (now() at time zone 'Europe/London')::date
  where p.id = target_project and p.signoff_status = 'pending' and p.open_snags = 0
    and p.version = expected_revision;
  if not found then return false; end if;

  insert into public.studio_project_activity(project_id, actor, text)
  values (target_project, clean_name, 'Client sign-off via project link.');
  return true;
end;
$$;
revoke all on function public.studio_client_sign(text, text, integer) from public, anon, authenticated;
grant execute on function public.studio_client_sign(text, text, integer) to service_role;

create or replace function public.studio_client_sign(link_hash text, client_name text)
returns boolean language sql security definer set search_path = '' as $$ select false; $$;

create or replace function public.studio_client_portal(link_hash text)
returns table (portal jsonb)
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'project', jsonb_build_object(
      'title', p.title,
      'current_stage', p.current_stage,
      'progress', p.progress,
      'next_step', l.next_step,
      'payment_status', p.payment_status,
      'signoff_status', p.signoff_status,
      'can_sign', coalesce(p.signoff_status = 'pending' and p.open_snags = 0, false),
      'signoff_revision', p.version,
      'completed_on', case when p.signoff_status = 'signed' then p.completed_on else null end
    ),
    'updates', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', u.id, 'title', u.title, 'note', u.note, 'image_url', u.image_url, 'created_at', u.created_at
      ) order by u.created_at desc, u.id desc)
      from public.studio_project_updates u
      where u.project_id = p.id and u.visible
    ), '[]'::jsonb),
    'decisions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id, 'title', d.title, 'detail', d.detail, 'needed_by', d.needed_by
      ) order by d.needed_by nulls last, d.created_at desc, d.id desc)
      from public.studio_project_decisions d
      where d.project_id = p.id and d.status = 'open' and d.client_visible
    ), '[]'::jsonb),
    'quote', (
      select jsonb_build_object('version', q.version, 'status', q.status, 'sent_at', q.sent_at)
      from public.studio_quote_documents q
      where p.source_enquiry_id is not null and q.enquiry_id = p.source_enquiry_id
      order by q.version desc
      limit 1
    ),
    'documents', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'number', s.number, 'title', s.template_title, 'version', s.version,
        'issued_on', s.issued_on, 'sent_at', s.sent_at
      ) order by s.sent_at desc nulls last, s.created_at desc)
      from public.studio_issued_documents s
      where s.project_id = p.id and s.status = 'sent'
    ), '[]'::jsonb)
  )
  from public.studio_client_links l
  join public.studio_projects p on p.id = l.project_id
  where l.token_hash = link_hash and l.expires_at > now();
$$;
