-- SEC-09 and J-15: link access audit, soft revoke, retention and a payment
-- status on the client link that matches the invoice ledger.
--
-- A revoked link stays in its table with revoked_at set, so the audit trail
-- keeps the record. Every token-scoped function refuses a revoked link. Every
-- view, download, decision and link change writes one audit row without the
-- raw token.

alter table public.studio_client_links
  add column revoked_at timestamptz,
  add column revoked_by uuid references auth.users(id) on delete set null;
alter table public.studio_sourcing_links
  add column revoked_at timestamptz,
  add column revoked_by uuid references auth.users(id) on delete set null;

grant insert (revoked_at), update (revoked_at) on public.studio_client_links to authenticated;

create table public.studio_link_access_audit (
  id bigint generated always as identity primary key,
  link_kind text not null check (link_kind in ('client', 'sourcing')),
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  action text not null check (action in (
    'view', 'download', 'decision_approved', 'decision_declined',
    'sourcing_approved', 'sourcing_declined', 'signed_off',
    'link_created', 'link_replaced', 'link_revoked'
  )),
  actor text check (actor is null or char_length(btrim(actor)) between 1 and 120),
  subject_id uuid,
  created_at timestamptz not null default now()
);
create index studio_link_access_audit_project
  on public.studio_link_access_audit (project_id, created_at desc, id desc);
create index studio_link_access_audit_created on public.studio_link_access_audit (created_at);
alter table public.studio_link_access_audit enable row level security;
revoke all on public.studio_link_access_audit from public, anon, authenticated;
grant select on public.studio_link_access_audit to authenticated;
grant all on public.studio_link_access_audit to service_role;
create policy studio_link_access_audit_owner_read on public.studio_link_access_audit
  for select to authenticated using ((select studio_private.project_staff(true)));

create table public.studio_retention_policy (
  data_set text primary key check (data_set ~ '^[a-z][a-z0-9_]{2,60}$'),
  retention_months integer not null check (retention_months between 1 and 120),
  basis text not null check (char_length(btrim(basis)) between 1 and 240),
  updated_at timestamptz not null default now()
);
alter table public.studio_retention_policy enable row level security;
revoke all on public.studio_retention_policy from public, anon, authenticated;
grant select on public.studio_retention_policy to authenticated;
grant all on public.studio_retention_policy to service_role;
create policy studio_retention_policy_owner_read on public.studio_retention_policy
  for select to authenticated using ((select studio_private.project_staff(true)));

insert into public.studio_retention_policy (data_set, retention_months, basis) values
  ('link_access_audit', 24, 'Owner decision 23 December 2026: keep link-access audit rows for 24 months.'),
  ('auth_session_meta', 3, 'Existing rule: session metadata is pruned 90 days after the Auth session ends.')
on conflict (data_set) do nothing;

create function public.studio_prune_link_access_audit()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  months integer;
  removed integer;
begin
  select r.retention_months into months from public.studio_retention_policy r
    where r.data_set = 'link_access_audit';
  months := coalesce(least(greatest(months, 1), 120), 24);
  delete from public.studio_link_access_audit a
    where a.created_at < now() - make_interval(months => months);
  get diagnostics removed = row_count;
  return removed;
end;
$$;
revoke all on function public.studio_prune_link_access_audit() from public, anon, authenticated;
grant execute on function public.studio_prune_link_access_audit() to service_role;

create function studio_private.record_link_lifecycle()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  kind text := case tg_table_name when 'studio_client_links' then 'client' else 'sourcing' end;
  actor_id uuid := (select auth.uid());
begin
  if tg_op = 'INSERT' then
    insert into public.studio_link_access_audit (link_kind, project_id, action, actor)
    values (kind, new.project_id, 'link_created', actor_id::text);
  elsif tg_op = 'UPDATE' then
    if new.revoked_at is not null and old.revoked_at is null then
      insert into public.studio_link_access_audit (link_kind, project_id, action, actor)
      values (kind, new.project_id, 'link_revoked', actor_id::text);
    elsif old.revoked_at is not null and new.revoked_at is null then
      insert into public.studio_link_access_audit (link_kind, project_id, action, actor)
      values (kind, new.project_id, 'link_created', actor_id::text);
    elsif new.token_hash is distinct from old.token_hash then
      insert into public.studio_link_access_audit (link_kind, project_id, action, actor)
      values (kind, new.project_id, 'link_replaced', actor_id::text);
    end if;
  end if;
  return new;
end;
$$;
revoke all on function studio_private.record_link_lifecycle() from public, anon, authenticated;

create trigger studio_client_link_lifecycle after insert or update of token_hash, revoked_at
  on public.studio_client_links for each row execute function studio_private.record_link_lifecycle();
create trigger studio_sourcing_link_lifecycle after insert or update of token_hash, revoked_at
  on public.studio_sourcing_links for each row execute function studio_private.record_link_lifecycle();

-- J-15: when accepted-quote invoices exist, the portal payment status follows
-- the same invoice rows as the signed-in viewer. Without an invoice, the
-- owner's manual status stays in use and the summary is empty.
create or replace function public.studio_client_portal(link_hash text)
returns table (portal jsonb)
language plpgsql security definer set search_path = '' as $$
declare
  link public.studio_client_links%rowtype;
  project public.studio_projects%rowtype;
  ledger_total integer;
  ledger_settled integer;
  payment text;
  summary jsonb;
begin
  if link_hash is null then return; end if;
  select l.* into link from public.studio_client_links l
    where l.token_hash = link_hash and l.expires_at > now() and l.revoked_at is null;
  if not found then return; end if;
  select p.* into project from public.studio_projects p where p.id = link.project_id;
  if not found then return; end if;

  select coalesce(sum(i.amount_pence), 0)::integer,
         coalesce(sum(least(greatest(i.paid_pence, 0), i.amount_pence)), 0)::integer
    into ledger_total, ledger_settled
  from public.studio_income i
  where i.project_id = project.id and i.accepted_quote_id is not null
    and i.kind = 'invoice' and i.voided_at is null and i.status <> 'void';

  if ledger_total > 0 then
    payment := case when ledger_settled >= ledger_total then 'paid_in_full'
                    when ledger_settled > 0 then 'deposit_paid'
                    else 'deposit_due' end;
    summary := jsonb_build_object('source', 'ledger', 'total_pence', ledger_total,
      'settled_pence', ledger_settled, 'outstanding_pence', ledger_total - ledger_settled);
  else
    payment := project.payment_status;
    summary := null;
  end if;

  insert into public.studio_link_access_audit (link_kind, project_id, action)
  values ('client', project.id, 'view');

  portal := jsonb_build_object(
    'project', jsonb_build_object(
      'title', project.title,
      'current_stage', project.current_stage,
      'progress', project.progress,
      'next_step', link.next_step,
      'payment_status', payment,
      'payment_summary', summary,
      'signoff_status', project.signoff_status,
      'can_sign', coalesce(project.signoff_status = 'pending' and project.open_snags = 0, false),
      'signoff_revision', project.version,
      'completed_on', case when project.signoff_status = 'signed' then project.completed_on else null end
    ),
    'updates', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', u.id, 'title', u.title, 'note', u.note, 'image_url', u.image_url, 'created_at', u.created_at
      ) order by u.created_at desc, u.id desc)
      from public.studio_project_updates u
      where u.project_id = project.id and u.visible
    ), '[]'::jsonb),
    'decisions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id, 'title', d.title, 'detail', d.detail, 'needed_by', d.needed_by
      ) order by d.needed_by nulls last, d.created_at desc, d.id desc)
      from public.studio_project_decisions d
      where d.project_id = project.id and d.status = 'open' and d.client_visible
    ), '[]'::jsonb),
    'quote', (
      select jsonb_build_object('version', q.version, 'status', q.status, 'sent_at', q.sent_at)
      from public.studio_quote_documents q
      where project.source_enquiry_id is not null and q.enquiry_id = project.source_enquiry_id
      order by q.version desc
      limit 1
    ),
    'documents', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'number', s.number, 'title', s.template_title, 'version', s.version,
        'issued_on', s.issued_on, 'sent_at', s.sent_at
      ) order by s.sent_at desc nulls last, s.created_at desc)
      from public.studio_issued_documents s
      where s.project_id = project.id and s.status = 'sent'
    ), '[]'::jsonb)
  );
  return next;
end;
$$;
revoke all on function public.studio_client_portal(text) from public, anon, authenticated;
grant execute on function public.studio_client_portal(text) to service_role;

create or replace function public.studio_client_document(link_hash text, doc uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  target_project uuid;
  result jsonb;
begin
  if link_hash is null or doc is null then return null; end if;
  select l.project_id into target_project from public.studio_client_links l
    where l.token_hash = link_hash and l.expires_at > now() and l.revoked_at is null;
  if target_project is null then return null; end if;
  select jsonb_build_object('storage_path', s.storage_path, 'number', s.number) into result
    from public.studio_issued_documents s
    where s.project_id = target_project and s.id = doc and s.status = 'sent'
    limit 1;
  if result is not null then
    insert into public.studio_link_access_audit (link_kind, project_id, action, subject_id)
    values ('client', target_project, 'download', doc);
  end if;
  return result;
end;
$$;
revoke all on function public.studio_client_document(text, uuid) from public, anon, authenticated;
grant execute on function public.studio_client_document(text, uuid) to service_role;

create or replace function public.studio_client_progress(link_hash text)
returns table (current_stage smallint, next_step text)
language sql stable security invoker set search_path = '' as $$
  select p.current_stage::smallint, l.next_step from public.studio_client_links l
  join public.studio_projects p on p.id = l.project_id
  where l.token_hash = link_hash and l.expires_at > now() and l.revoked_at is null
$$;
revoke all on function public.studio_client_progress(text) from public, anon, authenticated;
grant execute on function public.studio_client_progress(text) to service_role;

create or replace function public.studio_sourcing_board(link_hash text)
returns table (project_title text, items jsonb)
language plpgsql security definer set search_path = '' as $$
declare
  target_project uuid;
  project_name text;
  payload jsonb;
begin
  if link_hash is null then return; end if;
  select l.project_id into target_project from public.studio_sourcing_links l
    where l.token_hash = link_hash and l.expires_at > now() and l.revoked_at is null;
  if target_project is null then return; end if;
  select p.title into project_name from public.studio_projects p where p.id = target_project;
  if project_name is null then return; end if;

  select coalesce(jsonb_agg(studio_private.sourcing_terms(i) || jsonb_build_object(
      'id', i.id, 'terms_revision', i.terms_revision,
      'status', case when i.status = 'approved' and i.decision_revision is null then 'proposed' else i.status end,
      'decision_source', d.source,
      'client_note', d.note, 'decided_at', d.decided_at, 'decided_by_name', d.actor
    ) order by i.room, i.created_at) filter (where i.id is not null), '[]'::jsonb)
    into payload
  from public.studio_sourcing_items i
  left join public.studio_sourcing_decisions d on d.item_id = i.id and d.revision = i.decision_revision
  where i.project_id = target_project and i.voided_at is null;

  insert into public.studio_link_access_audit (link_kind, project_id, action)
  values ('sourcing', target_project, 'view');

  project_title := project_name;
  items := payload;
  return next;
end;
$$;
revoke all on function public.studio_sourcing_board(text) from public, anon, authenticated;
grant execute on function public.studio_sourcing_board(text) to service_role;
