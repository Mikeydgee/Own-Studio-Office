-- Project workflow and billing backbone.
-- Four researched workflow templates are installed by the app from
-- lib/project-workflow.ts. Stages advance automatically when every prerequisite
-- milestone is done. Completing a billing group defined in the agreed contract
-- issues an invoice in studio_income and queues one client email.
-- All client reads stay behind named, published membership RPCs.

alter table public.studio_projects drop constraint if exists studio_projects_current_stage_check;
alter table public.studio_projects
  add constraint studio_projects_current_stage_check check (current_stage between 0 and 31),
  add column workflow_key text not null default 'interior_design'
    check (workflow_key in ('interior_design', 'architecture', 'edesign', 'project_management')),
  add column brief_summary text check (brief_summary is null or char_length(brief_summary) <= 2000);

create sequence public.studio_stage_invoice_ref_seq start 1;
create sequence public.studio_scope_invoice_ref_seq start 1;

create table public.studio_project_site_profile (
  project_id uuid primary key references public.studio_projects(id) on delete cascade,
  floor_area_sqm numeric(10,1) check (floor_area_sqm is null or (floor_area_sqm > 0 and floor_area_sqm <= 10000000)),
  special_considerations text[] not null default '{}'
    check (cardinality(special_considerations) <= 16 and octet_length(special_considerations::text) <= 4000),
  planning_status text not null default 'not_assessed'
    check (planning_status in ('not_assessed','not_required','required','submitted','approved')),
  building_regs_status text not null default 'not_assessed'
    check (building_regs_status in ('not_assessed','not_required','required','submitted','approved')),
  updated_by uuid default auth.uid() references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table public.studio_contract_revisions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  version integer not null check (version between 1 and 999),
  title text not null check (char_length(btrim(title)) between 1 and 160),
  body text not null check (char_length(btrim(body)) between 1 and 20000),
  client_email text check (client_email is null or (char_length(client_email) between 3 and 254
    and client_email ~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$')),
  status text not null default 'draft' check (status in ('draft','agreed')),
  scope_rooms text[] not null default '{}'
    check (cardinality(scope_rooms) <= 24 and octet_length(scope_rooms::text) <= 3000),
  scope_deliverables text[] not null default '{}'
    check (cardinality(scope_deliverables) <= 24 and octet_length(scope_deliverables::text) <= 3000),
  scope_exclusions text[] not null default '{}'
    check (cardinality(scope_exclusions) <= 24 and octet_length(scope_exclusions::text) <= 3000),
  revision_allowance integer not null default 0 check (revision_allowance between 0 and 100),
  fee_schedule jsonb not null default '[]'
    check (jsonb_typeof(fee_schedule) = 'array' and jsonb_array_length(fee_schedule) <= 12),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (project_id, version)
);

create table public.studio_project_tracks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  template_key text not null check (template_key in ('interior_design','architecture','edesign','project_management')),
  label text not null check (char_length(btrim(label)) between 1 and 80),
  kind text not null check (kind in ('primary','addon')),
  position smallint not null default 0 check (position between 0 and 31),
  status text not null default 'active' check (status in ('active','complete')),
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (project_id, template_key)
);
create unique index studio_project_one_primary_track on public.studio_project_tracks(project_id)
  where kind = 'primary';

create table public.studio_project_stages (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  track_id uuid not null references public.studio_project_tracks(id) on delete cascade,
  sequence smallint not null check (sequence between 0 and 31),
  stage_key text not null check (stage_key ~ '^[a-z][a-z0-9_]{1,40}$'),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  summary text not null default '' check (char_length(summary) <= 600),
  status text not null default 'pending' check (status in ('pending','active','complete')),
  billing_group text check (billing_group is null or billing_group ~ '^[a-z][a-z0-9_]{1,60}$'),
  completed_at timestamptz,
  completed_by uuid references auth.users(id) on delete set null,
  unique (track_id, sequence),
  unique (track_id, stage_key)
);
create index studio_project_stages_group on public.studio_project_stages(project_id, billing_group);

create table public.studio_project_stage_items (
  id uuid primary key default gen_random_uuid(),
  stage_id uuid not null references public.studio_project_stages(id) on delete cascade,
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  sequence smallint not null check (sequence between 0 and 31),
  item_key text not null check (item_key ~ '^[a-z][a-z0-9_]{1,60}$'),
  title text not null check (char_length(btrim(title)) between 1 and 160),
  client_label text not null check (char_length(btrim(client_label)) between 1 and 160),
  completion text not null default 'manual' check (completion in (
    'manual','brief_ready','scope_defined','contract_agreed','concept_issued','construction_issued',
    'no_blocking_decisions','procurement_ordered','snags_clear','handover_recorded')),
  done boolean not null default false,
  done_at timestamptz,
  done_by uuid references auth.users(id) on delete set null,
  unique (stage_id, item_key)
);
create index studio_project_stage_items_project on public.studio_project_stage_items(project_id);

create table public.studio_stage_billing_runs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  contract_revision_id uuid not null references public.studio_contract_revisions(id) on delete restrict,
  group_key text not null check (group_key ~ '^[a-z][a-z0-9_]{1,60}$'),
  label text not null check (char_length(btrim(label)) between 1 and 120),
  amount_pence integer not null check (amount_pence between 1 and 100000000),
  due_on date check (due_on is null or isfinite(due_on)),
  invoice_id uuid references public.studio_income(id) on delete restrict,
  outbox_id uuid references public.studio_outbox(id) on delete set null,
  email_status text not null default 'not_queued'
    check (email_status in ('not_queued','queued','missing_email','no_owner')),
  created_at timestamptz not null default now(),
  unique (project_id, group_key),
  unique (invoice_id)
);

create table public.studio_scope_requests (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  contract_revision_id uuid references public.studio_contract_revisions(id) on delete set null,
  request_text text not null check (char_length(btrim(request_text)) between 1 and 1200),
  disposition text not null check (disposition in ('in_scope','out_of_scope','unclear')),
  reason text not null check (char_length(btrim(reason)) between 1 and 1000),
  further_payment_pence integer check (further_payment_pence is null or further_payment_pence between 1 and 100000000),
  invoice_id uuid references public.studio_income(id) on delete restrict,
  outbox_id uuid references public.studio_outbox(id) on delete set null,
  email_status text not null default 'not_needed'
    check (email_status in ('not_needed','queued','missing_email','no_owner')),
  status text not null check (status in ('in_scope','payment_requested','amount_required','needs_review')),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index studio_scope_requests_project on public.studio_scope_requests(project_id, created_at desc);

do $$
declare t text;
begin
  foreach t in array array['studio_project_site_profile','studio_contract_revisions','studio_project_tracks',
    'studio_project_stages','studio_project_stage_items','studio_stage_billing_runs','studio_scope_requests'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select studio_private.project_staff()))',
      t || '_staff_read', t);
  end loop;
end $$;

-- Queue one client email through the existing approved-mail pipeline. The
-- owner approver is recorded as the sender; no human action is needed.
create function studio_private.queue_project_client_email(
  p_project uuid, p_subject text, p_body text, p_source_event text, p_fallback_email text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  recipient text;
  approver uuid;
  created_task uuid;
  created_mail uuid;
begin
  if char_length(coalesce(p_subject,'')) not between 1 and 160 or p_subject ~ '[[:cntrl:]]'
    or char_length(coalesce(p_body,'')) not between 1 and 8000
    or char_length(coalesce(p_source_event,'')) not between 1 and 160 then
    return jsonb_build_object('status','invalid');
  end if;
  select m.email into recipient from public.studio_client_memberships m
    join auth.users u on u.id = m.user_id
    where m.project_id = p_project and m.revoked_at is null and m.expires_at > now()
      and m.email = lower(btrim(to_jsonb(u)->>'email'))
      and nullif(to_jsonb(u)->>'email_confirmed_at','') is not null
    order by m.granted_at, m.user_id limit 1;
  recipient := coalesce(recipient, nullif(lower(btrim(coalesce(p_fallback_email,''))),''));
  if recipient is not null and (char_length(recipient) not between 3 and 254
    or recipient !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$') then
    recipient := null;
  end if;
  if recipient is null then return jsonb_build_object('status','missing_email'); end if;
  select user_id into approver from public.studio_members
    where role = 'owner' and enabled order by user_id limit 1;
  if approver is null then return jsonb_build_object('status','no_owner'); end if;
  insert into public.studio_tasks (title, detail, lane, agent, status, source_event, created_by)
    values (left(p_subject,160), p_body, 'Studio', 'pam', 'review', p_source_event, approver)
    returning id into created_task;
  insert into public.studio_outbox (task_id, recipient, subject, body, approved_by)
    values (created_task, recipient, left(p_subject,160), p_body, approver)
    returning id into created_mail;
  return jsonb_build_object('status','queued','outbox_id',created_mail,'task_id',created_task);
exception when unique_violation then
  return jsonb_build_object('status','already_queued');
end;
$$;

-- A completed billing group from the latest agreed contract issues one invoice
-- and one client email. A group is a named collection of stages.
create function studio_private.bill_completed_stage_groups(p_project uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_project public.studio_projects%rowtype;
  v_contract public.studio_contract_revisions%rowtype;
  v_item jsonb;
  v_group text;
  v_label text;
  v_amount integer;
  v_due_days integer;
  v_issued date;
  v_due date;
  v_reference text;
  v_customer text;
  v_money text;
  v_due_text text;
  v_subject text;
  v_body text;
  v_invoice uuid;
  v_run uuid;
  v_email jsonb;
  v_email_status text;
  v_owner uuid;
  v_created boolean := false;
begin
  select * into v_project from public.studio_projects where id = p_project;
  if not found then return false; end if;
  perform pg_advisory_xact_lock(hashtext('studio-stage-billing:' || p_project::text));
  select * into v_contract from public.studio_contract_revisions c
    where c.project_id = p_project and c.status = 'agreed' order by c.version desc limit 1;
  if not found then return false; end if;
  select user_id into v_owner from public.studio_members
    where role = 'owner' and enabled order by user_id limit 1;
  v_customer := coalesce(nullif(btrim(v_project.client_name), ''), 'Client');

  for v_item in select value from jsonb_array_elements(v_contract.fee_schedule) loop
    if jsonb_typeof(v_item) <> 'object' then continue; end if;
    v_group := v_item->>'group_key';
    if v_group is null or v_group !~ '^[a-z][a-z0-9_]{1,60}$'
      or coalesce(v_item->>'amount_pence','') !~ '^[1-9][0-9]{0,8}$' then continue; end if;
    v_amount := (v_item->>'amount_pence')::integer;
    if v_amount not between 1 and 100000000 then continue; end if;
    if exists (select 1 from public.studio_stage_billing_runs b where b.project_id = p_project and b.group_key = v_group) then
      continue;
    end if;
    if not exists (select 1 from public.studio_project_stages s where s.project_id = p_project and s.billing_group = v_group)
      or exists (select 1 from public.studio_project_stages s where s.project_id = p_project and s.billing_group = v_group
        and s.status <> 'complete') then
      continue;
    end if;
    v_due_days := case when coalesce(v_item->>'due_days','') ~ '^[0-9]{1,3}$'
      then least((v_item->>'due_days')::integer, 365) else 14 end;
    v_label := left(coalesce(nullif(btrim(v_item->>'label'), ''), v_group), 120);
    v_issued := (now() at time zone 'Europe/London')::date;
    v_due := v_issued + v_due_days;
    v_reference := 'STG-' || lpad(nextval('public.studio_stage_invoice_ref_seq')::text, 5, '0');
    insert into public.studio_income (project_id, customer, reference, kind, amount_pence, issued_on, due_on, notes, created_by)
      values (p_project, v_customer, v_reference, 'invoice', v_amount, v_issued, v_due,
        left('Stage billing: ' || v_label || ' (contract v' || v_contract.version || ')', 500), v_owner)
      returning id into v_invoice;
    insert into public.studio_stage_billing_runs
      (project_id, contract_revision_id, group_key, label, amount_pence, due_on, invoice_id)
      values (p_project, v_contract.id, v_group, v_label, v_amount, v_due, v_invoice)
      returning id into v_run;
    insert into public.studio_project_activity (project_id, actor, text)
      values (p_project, 'Studio Desk', 'Bill issued: ' || v_label || ' (' || v_reference || ').');
    v_money := '£' || to_char(v_amount::numeric / 100, 'FM999,990.00');
    v_due_text := to_char(v_due, 'FMDD FMMonth YYYY');
    v_subject := left('Invoice ' || v_reference || ' - ' || v_label, 160);
    v_body := 'Hello ' || v_customer || E',\n\nInvoice ' || v_reference || ' for ' || v_money
      || ' has been issued for ' || v_project.title || '.' || E'\nIt covers: ' || v_label || '.'
      || E'\nPayment is due by ' || v_due_text || '.' || E'\n\nYou can see this invoice and its payment status on your project page:'
      || E'\nhttps://own-studio-desk.vercel.app/client/projects/' || p_project::text
      || E'\n\nOwn. Interior Design';
    v_email := studio_private.queue_project_client_email(
      p_project, v_subject, v_body, 'stage-billing:' || v_run::text, v_contract.client_email);
    v_email_status := case v_email->>'status'
      when 'queued' then 'queued' when 'already_queued' then 'queued'
      when 'no_owner' then 'no_owner' else 'missing_email' end;
    update public.studio_stage_billing_runs
      set email_status = v_email_status,
          outbox_id = nullif(v_email->>'outbox_id','')::uuid
      where id = v_run;
    v_created := true;
  end loop;
  return v_created;
end;
$$;

-- Sync automatic prerequisites, advance every ready stage, update the legacy
-- current_stage mirror and bill every completed contract group.
create function studio_private.sync_project_workflow(p_project uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  p public.studio_projects%rowtype;
  v_facts record;
  v_item record;
  v_track record;
  v_stage record;
  v_done boolean;
  v_next_seq integer;
  v_last integer;
  v_count integer;
  v_index integer;
  v_position integer;
  v_status text;
begin
  select * into p from public.studio_projects where id = p_project for update;
  if not found then return false; end if;

  select
    (coalesce(char_length(btrim(p.source_brief)),0) >= 10
      or coalesce(char_length(btrim(p.brief_summary)),0) >= 10
      or coalesce(char_length(btrim(p.description)),0) >= 10) as brief_ready,
    (cardinality(p.rooms) > 0
      or exists (select 1 from public.studio_scope_baseline b where b.project_id = p.id and b.locked_at is not null)
      or exists (select 1 from public.studio_contract_revisions c where c.project_id = p.id and c.status = 'agreed'
        and (cardinality(c.scope_rooms) > 0 or cardinality(c.scope_deliverables) > 0))) as scope_defined,
    exists (select 1 from public.studio_contract_revisions c where c.project_id = p.id and c.status = 'agreed') as contract_agreed,
    (p.renders_url is not null
      or exists (select 1 from public.studio_drawing_issues d where d.project_id = p.id and d.voided_at is null and d.issue_purpose = 'concept')
      or exists (select 1 from public.studio_issued_documents x where x.project_id = p.id)) as concept_issued,
    (exists (select 1 from public.studio_drawing_issues d where d.project_id = p.id and d.voided_at is null and d.issue_purpose = 'construction')
      or exists (select 1 from public.studio_issued_documents x where x.project_id = p.id)) as construction_issued,
    not exists (select 1 from public.studio_project_decisions d where d.project_id = p.id and d.status = 'open' and d.blocks_work) as no_blocking_decisions,
    exists (select 1 from public.studio_sourcing_items i where i.project_id = p.id and i.voided_at is null
      and i.status in ('ordered','delivered','installed')) as procurement_ordered,
    (p.open_snags = 0
      and not exists (select 1 from public.studio_client_snags s where s.project_id = p.id and s.closed_at is null)) as snags_clear,
    (p.signoff_status = 'signed'
      or exists (select 1 from public.studio_client_handover_receipts h where h.project_id = p.id)) as handover_recorded
  into v_facts;

  for v_item in
    select i.id, i.completion, i.done from public.studio_project_stage_items i
    join public.studio_project_stages s on s.id = i.stage_id
    where i.project_id = p.id and i.completion <> 'manual' and s.status <> 'complete'
  loop
    v_done := coalesce(case v_item.completion
      when 'brief_ready' then v_facts.brief_ready
      when 'scope_defined' then v_facts.scope_defined
      when 'contract_agreed' then v_facts.contract_agreed
      when 'concept_issued' then v_facts.concept_issued
      when 'construction_issued' then v_facts.construction_issued
      when 'no_blocking_decisions' then v_facts.no_blocking_decisions
      when 'procurement_ordered' then v_facts.procurement_ordered
      when 'snags_clear' then v_facts.snags_clear
      when 'handover_recorded' then v_facts.handover_recorded
      else false end, false);
    if v_done is distinct from v_item.done then
      update public.studio_project_stage_items
        set done = v_done, done_at = case when v_done then now() else null end, done_by = null
        where id = v_item.id;
    end if;
  end loop;

  for v_track in
    select * from public.studio_project_tracks where project_id = p.id
    order by case when kind = 'primary' then 0 else 1 end, started_at, id
  loop
    if v_track.status = 'complete' then continue; end if;
    loop
      select * into v_stage from public.studio_project_stages
        where track_id = v_track.id and status = 'active' order by sequence limit 1;
      if not found then
        select * into v_stage from public.studio_project_stages
          where track_id = v_track.id and status = 'pending' order by sequence limit 1;
        if not found then
          update public.studio_project_tracks set status = 'complete', completed_at = coalesce(completed_at, now())
            where id = v_track.id;
          v_track.status := 'complete';
          exit;
        end if;
        update public.studio_project_stages set status = 'active' where id = v_stage.id;
        v_stage.status := 'active';
      end if;
      if exists (select 1 from public.studio_project_stage_items where stage_id = v_stage.id and not done) then exit; end if;
      update public.studio_project_stages set status = 'complete', completed_at = now(),
        completed_by = coalesce(completed_by, (select auth.uid())) where id = v_stage.id;
      insert into public.studio_project_activity (project_id, actor, text)
        values (p.id, 'Studio Desk', 'Completed stage: ' || v_stage.title || '.');
      v_next_seq := v_stage.sequence + 1;
      update public.studio_project_tracks set position = least(v_next_seq, 31) where id = v_track.id;
      select * into v_stage from public.studio_project_stages
        where track_id = v_track.id and sequence = v_next_seq;
      if not found then
        update public.studio_project_tracks set status = 'complete', completed_at = now() where id = v_track.id;
        v_track.status := 'complete';
        exit;
      end if;
      update public.studio_project_stages set status = 'active' where id = v_stage.id and status = 'pending';
    end loop;
  end loop;

  select * into v_track from public.studio_project_tracks where project_id = p.id and kind = 'primary';
  if found then
    select coalesce(max(sequence),0), count(*) into v_last, v_count from public.studio_project_stages where track_id = v_track.id;
    if v_count > 0 then
      select position, status into v_position, v_status from public.studio_project_tracks where id = v_track.id;
      v_index := case when v_status = 'complete' then least(v_last, 31)
        else least(greatest(v_position, 0), least(v_last, 31)) end;
      if p.current_stage is distinct from v_index then
        update public.studio_projects set current_stage = v_index where id = p.id;
      end if;
    end if;
  end if;

  perform studio_private.bill_completed_stage_groups(p.id);
  return true;
end;
$$;

create function studio_private.install_workflow_track(
  p_project uuid, p_template text, p_label text, p_kind text, p_stages jsonb
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_track uuid;
  v_stage jsonb;
  v_item jsonb;
  v_stage_id uuid;
  v_seq integer := 0;
  v_item_seq integer;
begin
  if p_kind not in ('primary','addon')
    or p_template not in ('interior_design','architecture','edesign','project_management')
    or char_length(btrim(coalesce(p_label,''))) not between 1 and 80
    or p_stages is null or jsonb_typeof(p_stages) <> 'array'
    or jsonb_array_length(p_stages) not between 1 and 32 then return false; end if;
  if exists (select 1 from public.studio_project_tracks where project_id = p_project and template_key = p_template) then
    return true;
  end if;
  if p_kind = 'addon' and not exists (select 1 from public.studio_project_tracks where project_id = p_project and kind = 'primary') then
    return false;
  end if;
  insert into public.studio_project_tracks (project_id, template_key, label, kind, position, status)
    values (p_project, p_template, btrim(p_label), p_kind, 0, 'active') returning id into v_track;
  for v_stage in select value from jsonb_array_elements(p_stages) loop
    if jsonb_typeof(v_stage) <> 'object'
      or coalesce(v_stage->>'key','') !~ '^[a-z][a-z0-9_]{1,40}$'
      or char_length(btrim(coalesce(v_stage->>'title',''))) not between 1 and 120
      or char_length(coalesce(v_stage->>'summary','')) > 600
      or (nullif(v_stage->>'billing_group','') is not null and (v_stage->>'billing_group') !~ '^[a-z][a-z0-9_]{1,60}$')
      or jsonb_typeof(v_stage->'items') is distinct from 'array'
      or jsonb_array_length(v_stage->'items') not between 1 and 12
      or v_seq > 31 then
      raise exception 'invalid workflow stage' using errcode = '22023';
    end if;
    insert into public.studio_project_stages (project_id, track_id, sequence, stage_key, title, summary, status, billing_group)
      values (p_project, v_track, v_seq, v_stage->>'key', btrim(v_stage->>'title'),
        btrim(coalesce(v_stage->>'summary','')), case when v_seq = 0 then 'active' else 'pending' end,
        nullif(v_stage->>'billing_group',''))
      returning id into v_stage_id;
    v_item_seq := 0;
    for v_item in select value from jsonb_array_elements(v_stage->'items') loop
      if jsonb_typeof(v_item) <> 'object'
        or coalesce(v_item->>'key','') !~ '^[a-z][a-z0-9_]{1,60}$'
        or char_length(btrim(coalesce(v_item->>'title',''))) not between 1 and 160
        or char_length(btrim(coalesce(v_item->>'client_label',''))) not between 1 and 160
        or coalesce(v_item->>'completion','') not in ('manual','brief_ready','scope_defined','contract_agreed',
          'concept_issued','construction_issued','no_blocking_decisions','procurement_ordered','snags_clear','handover_recorded')
        or v_item_seq > 30 then
        raise exception 'invalid workflow item' using errcode = '22023';
      end if;
      insert into public.studio_project_stage_items
        (stage_id, project_id, sequence, item_key, title, client_label, completion)
        values (v_stage_id, p_project, v_item_seq, v_item->>'key', btrim(v_item->>'title'),
          btrim(v_item->>'client_label'), v_item->>'completion');
      v_item_seq := v_item_seq + 1;
    end loop;
    v_seq := v_seq + 1;
  end loop;
  return true;
end;
$$;

revoke all on function studio_private.queue_project_client_email(uuid,text,text,text,text),
  studio_private.bill_completed_stage_groups(uuid), studio_private.sync_project_workflow(uuid),
  studio_private.install_workflow_track(uuid,text,text,text,jsonb) from public, anon, authenticated;

-- ---------------------------- public RPCs -------------------------------

create function public.studio_project_workflow_init(
  p_project uuid, p_workflow text, p_primary_label text, p_primary_stages jsonb,
  p_addon_label text default null, p_addon_stages jsonb default null
) returns boolean language plpgsql security definer set search_path = '' as $$
declare v_primary_exists boolean;
begin
  if not coalesce(studio_private.project_staff(), false) then return false; end if;
  if p_workflow not in ('interior_design','architecture','edesign','project_management')
    or p_project is null
    or not exists (select 1 from public.studio_projects where id = p_project) then return false; end if;
  if exists (select 1 from public.studio_project_tracks where project_id = p_project and kind = 'primary'
    and template_key <> p_workflow) then return false; end if;
  select exists (select 1 from public.studio_project_tracks where project_id = p_project and kind = 'primary') into v_primary_exists;
  if not coalesce(studio_private.install_workflow_track(p_project, p_workflow, p_primary_label, 'primary', p_primary_stages), false) then
    return false;
  end if;
  if not v_primary_exists then
    update public.studio_projects set workflow_key = p_workflow where id = p_project;
  end if;
  if p_addon_stages is not null then
    if p_workflow = 'project_management' then return true; end if;
    perform studio_private.install_workflow_track(p_project, 'project_management',
      coalesce(nullif(btrim(p_addon_label), ''), 'Project management add-on'), 'addon', p_addon_stages);
  end if;
  return true;
end;
$$;

create function public.studio_project_workflow_sync(p_project uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_project is null then return false; end if;
  if not coalesce(studio_private.project_staff(), false)
    and not coalesce(studio_private.client_project_member(p_project), false) then return false; end if;
  return studio_private.sync_project_workflow(p_project);
end;
$$;

create function public.studio_project_stage_item_toggle(p_project uuid, p_item uuid, p_done boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(), false) or p_project is null or p_item is null or p_done is null then
    return false;
  end if;
  update public.studio_project_stage_items i
    set done = p_done, done_at = case when p_done then now() else null end,
      done_by = case when p_done then (select auth.uid()) else null end
    from public.studio_project_stages s
    where i.id = p_item and i.project_id = p_project and i.completion = 'manual'
      and s.id = i.stage_id and s.project_id = p_project and s.status <> 'complete';
  if not found then return false; end if;
  perform studio_private.sync_project_workflow(p_project);
  return true;
end;
$$;

create function public.studio_project_contract_save(
  p_project uuid, p_title text, p_body text, p_client_email text, p_status text,
  p_scope_rooms text[], p_scope_deliverables text[], p_scope_exclusions text[],
  p_revision_allowance integer, p_fee_schedule jsonb
) returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_version integer;
  v_item jsonb;
  v_group text;
  v_amount integer;
  v_due integer;
  v_normalized jsonb := '[]'::jsonb;
  v_seen text[] := '{}';
begin
  if not coalesce(studio_private.project_staff(), false) then return null; end if;
  if p_status = 'agreed' and not coalesce(studio_private.project_staff(true), false) then return null; end if;
  if p_project is null or p_status is null or p_status not in ('draft','agreed')
    or char_length(btrim(coalesce(p_title,''))) not between 1 and 160
    or p_title ~ '[[:cntrl:]]'
    or char_length(btrim(coalesce(p_body,''))) not between 1 and 20000
    or (nullif(btrim(coalesce(p_client_email,'')),'') is not null
      and lower(btrim(p_client_email)) !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$')
    or char_length(btrim(coalesce(p_client_email,''))) > 254
    or p_revision_allowance is null or p_revision_allowance not between 0 and 100
    or p_fee_schedule is null or jsonb_typeof(p_fee_schedule) <> 'array'
    or jsonb_array_length(p_fee_schedule) > 12
    or cardinality(coalesce(p_scope_rooms,'{}'::text[])) > 24
    or cardinality(coalesce(p_scope_deliverables,'{}'::text[])) > 24
    or cardinality(coalesce(p_scope_exclusions,'{}'::text[])) > 24
    or octet_length(coalesce(p_scope_rooms,'{}'::text[])::text) > 3000
    or octet_length(coalesce(p_scope_deliverables,'{}'::text[])::text) > 3000
    or octet_length(coalesce(p_scope_exclusions,'{}'::text[])::text) > 3000
    or exists (select 1 from unnest(coalesce(p_scope_rooms,'{}'::text[])) v
      where char_length(btrim(v)) not between 1 and 120 or v ~ '[[:cntrl:]]')
    or exists (select 1 from unnest(coalesce(p_scope_deliverables,'{}'::text[])) v
      where char_length(btrim(v)) not between 1 and 120 or v ~ '[[:cntrl:]]')
    or exists (select 1 from unnest(coalesce(p_scope_exclusions,'{}'::text[])) v
      where char_length(btrim(v)) not between 1 and 120 or v ~ '[[:cntrl:]]')
    or not exists (select 1 from public.studio_projects where id = p_project) then return null; end if;

  for v_item in select value from jsonb_array_elements(p_fee_schedule) loop
    if jsonb_typeof(v_item) <> 'object'
      or coalesce(v_item->>'group_key','') !~ '^[a-z][a-z0-9_]{1,60}$'
      or char_length(btrim(coalesce(v_item->>'label',''))) not between 1 and 120
      or (v_item->>'label') ~ '[[:cntrl:]]'
      or coalesce(v_item->>'amount_pence','') !~ '^[1-9][0-9]{0,8}$'
      or coalesce(v_item->>'due_days','14') !~ '^[0-9]{1,3}$' then return null; end if;
    v_group := v_item->>'group_key';
    if v_group = any(v_seen) then return null; end if;
    v_seen := v_seen || v_group;
    v_amount := (v_item->>'amount_pence')::integer;
    v_due := least((coalesce(v_item->>'due_days','14'))::integer, 365);
    if v_amount not between 1 and 100000000 then return null; end if;
    v_normalized := v_normalized || jsonb_build_array(jsonb_build_object(
      'group_key', v_group, 'label', btrim(v_item->>'label'), 'amount_pence', v_amount, 'due_days', v_due));
  end loop;

  perform pg_advisory_xact_lock(hashtext('studio-contract:' || p_project::text));
  select coalesce(max(version), 0) + 1 into v_version from public.studio_contract_revisions where project_id = p_project;
  if v_version > 999 then return null; end if;
  insert into public.studio_contract_revisions
    (project_id, version, title, body, client_email, status, scope_rooms, scope_deliverables,
     scope_exclusions, revision_allowance, fee_schedule, created_by)
    values (p_project, v_version, btrim(p_title), btrim(p_body), nullif(lower(btrim(coalesce(p_client_email,''))),''),
      p_status,
      array(select btrim(v) from unnest(coalesce(p_scope_rooms,'{}'::text[])) v where btrim(v) <> ''),
      array(select btrim(v) from unnest(coalesce(p_scope_deliverables,'{}'::text[])) v where btrim(v) <> ''),
      array(select btrim(v) from unnest(coalesce(p_scope_exclusions,'{}'::text[])) v where btrim(v) <> ''),
      p_revision_allowance, v_normalized, (select auth.uid()));
  if p_status = 'agreed' then perform studio_private.bill_completed_stage_groups(p_project); end if;
  return v_version;
exception when unique_violation then
  return null;
end;
$$;

create function public.studio_project_site_profile_save(
  p_project uuid, p_area numeric, p_considerations text[], p_planning text, p_building text
) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(), false) or p_project is null then return false; end if;
  if p_area is not null and (p_area <= 0 or p_area > 10000000) then return false; end if;
  if p_planning is null or p_planning not in ('not_assessed','not_required','required','submitted','approved')
    or p_building is null or p_building not in ('not_assessed','not_required','required','submitted','approved') then
    return false;
  end if;
  if cardinality(coalesce(p_considerations,'{}'::text[])) > 16
    or octet_length(coalesce(p_considerations,'{}'::text[])::text) > 4000
    or exists (select 1 from unnest(coalesce(p_considerations,'{}'::text[])) v
      where char_length(btrim(v)) not between 1 and 160 or v ~ '[[:cntrl:]]')
    or not exists (select 1 from public.studio_projects where id = p_project) then return false; end if;
  insert into public.studio_project_site_profile
    (project_id, floor_area_sqm, special_considerations, planning_status, building_regs_status, updated_by, updated_at)
    values (p_project, round(p_area, 1),
      array(select btrim(v) from unnest(coalesce(p_considerations,'{}'::text[])) v where btrim(v) <> ''),
      p_planning, p_building, (select auth.uid()), now())
    on conflict (project_id) do update set
      floor_area_sqm = excluded.floor_area_sqm, special_considerations = excluded.special_considerations,
      planning_status = excluded.planning_status, building_regs_status = excluded.building_regs_status,
      updated_by = excluded.updated_by, updated_at = now();
  return true;
end;
$$;

create function public.studio_project_brief_summary_save(p_project uuid, p_summary text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_clean text := nullif(btrim(regexp_replace(coalesce(p_summary,''), E'\r\n?', E'\n', 'g')), '');
begin
  if not coalesce(studio_private.project_staff(), false) or p_project is null then return false; end if;
  if v_clean is not null and (char_length(v_clean) > 2000
    or translate(v_clean, E'\n\t', '  ') ~ '[[:cntrl:]]') then return false; end if;
  update public.studio_projects set brief_summary = v_clean where id = p_project;
  return found;
end;
$$;

create function public.studio_project_scope_request(
  p_project uuid, p_text text, p_disposition text, p_reason text, p_fee_pence integer
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_project public.studio_projects%rowtype;
  v_contract public.studio_contract_revisions%rowtype;
  v_id uuid;
  v_invoice uuid;
  v_reference text;
  v_customer text;
  v_money text;
  v_issued date;
  v_due date;
  v_subject text;
  v_body text;
  v_email jsonb;
  v_email_status text := 'not_needed';
  v_status text;
  v_owner uuid;
begin
  if not coalesce(studio_private.project_staff(), false) then return null; end if;
  if p_project is null or char_length(btrim(coalesce(p_text,''))) not between 1 and 1200
    or p_disposition is null or p_disposition not in ('in_scope','out_of_scope','unclear')
    or char_length(btrim(coalesce(p_reason,''))) not between 1 and 1000
    or (p_fee_pence is not null and p_fee_pence not between 1 and 100000000) then return null; end if;
  select * into v_project from public.studio_projects where id = p_project;
  if not found then return null; end if;
  select * into v_contract from public.studio_contract_revisions c
    where c.project_id = p_project and c.status = 'agreed' order by c.version desc limit 1;
  v_status := case p_disposition when 'in_scope' then 'in_scope' when 'unclear' then 'needs_review'
    else case when p_fee_pence is null then 'amount_required' else 'payment_requested' end end;
  insert into public.studio_scope_requests
    (project_id, contract_revision_id, request_text, disposition, reason, further_payment_pence, status, created_by)
    values (p_project, case when v_contract.id is null then null else v_contract.id end,
      btrim(p_text), p_disposition, btrim(p_reason), p_fee_pence, v_status, (select auth.uid()))
    returning id into v_id;

  if p_disposition = 'out_of_scope' and p_fee_pence is not null then
    select user_id into v_owner from public.studio_members where role = 'owner' and enabled order by user_id limit 1;
    v_customer := coalesce(nullif(btrim(v_project.client_name), ''), 'Client');
    v_issued := (now() at time zone 'Europe/London')::date;
    v_due := v_issued + 7;
    v_reference := 'VAR-' || lpad(nextval('public.studio_scope_invoice_ref_seq')::text, 5, '0');
    insert into public.studio_income (project_id, customer, reference, kind, amount_pence, issued_on, due_on, notes, created_by)
      values (p_project, v_customer, v_reference, 'invoice', p_fee_pence, v_issued, v_due,
        left('Additional fee for an out-of-scope request: ' || btrim(p_reason), 500), v_owner)
      returning id into v_invoice;
    v_money := '£' || to_char(p_fee_pence::numeric / 100, 'FM999,990.00');
    v_subject := left('Further payment requested - ' || v_project.title, 160);
    v_body := 'Hello ' || v_customer || E',\n\nWe have reviewed a new request for ' || v_project.title || E':\n"'
      || btrim(p_text) || E'"\n\nThis request is outside the agreed scope. ' || btrim(p_reason)
      || E'\nThe additional fee is ' || v_money
      || '. Work will not start on this request until you approve the additional fee.'
      || E'\n\nYou can see this payment request on your project page:'
      || E'\nhttps://own-studio-desk.vercel.app/client/projects/' || p_project::text
      || E'\n\nOwn. Interior Design';
    v_email := studio_private.queue_project_client_email(
      p_project, v_subject, v_body, 'scope-request:' || v_id::text, v_contract.client_email);
    v_email_status := case v_email->>'status'
      when 'queued' then 'queued' when 'already_queued' then 'queued'
      when 'no_owner' then 'no_owner' else 'missing_email' end;
    update public.studio_scope_requests set invoice_id = v_invoice, email_status = v_email_status,
      outbox_id = nullif(v_email->>'outbox_id','')::uuid where id = v_id;
    insert into public.studio_project_activity (project_id, actor, text)
      values (p_project, 'Studio Desk', 'Further payment requested: ' || btrim(p_reason));
  end if;
  return jsonb_build_object('id', v_id, 'status', v_status, 'disposition', p_disposition,
    'reason', btrim(p_reason), 'invoice_id', v_invoice, 'email_status', v_email_status);
end;
$$;

create function public.studio_client_contract_bundle(p_project uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare payload jsonb;
begin
  if not coalesce(studio_private.client_project_member(p_project), false) then return null; end if;
  select jsonb_build_object(
    'latest_version', coalesce(max(c.version), 0),
    'revisions', coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'version', c.version, 'title', c.title, 'body', c.body, 'status', c.status,
      'fee_schedule', c.fee_schedule, 'scope_rooms', c.scope_rooms,
      'scope_deliverables', c.scope_deliverables, 'scope_exclusions', c.scope_exclusions,
      'revision_allowance', c.revision_allowance, 'created_at', c.created_at
    ) order by c.version desc), '[]'::jsonb)
  ) into payload from public.studio_contract_revisions c where c.project_id = p_project;
  return payload;
end;
$$;

create function public.studio_client_payment_requests(p_project uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare payload jsonb;
begin
  if not coalesce(studio_private.client_project_member(p_project), false) then return null; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id, 'request_text', r.request_text, 'reason', r.reason,
    'amount_pence', r.further_payment_pence, 'status', r.status, 'created_at', r.created_at
  ) order by r.created_at desc), '[]'::jsonb) into payload
  from (select * from public.studio_scope_requests where project_id = p_project
    and disposition = 'out_of_scope' order by created_at desc limit 20) r;
  return payload;
end;
$$;

-- Extend the named client viewer with workflow, brief and site details.
create or replace function public.studio_client_viewer(p_project uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  payload jsonb;
  v_primary jsonb;
  v_addon jsonb;
begin
  if not coalesce(studio_private.client_project_member(p_project), false) then return null; end if;
  select jsonb_build_object(
    'template_key', t.template_key, 'label', t.label, 'kind', t.kind, 'status', t.status,
    'stages', coalesce((select jsonb_agg(jsonb_build_object('key', s.stage_key, 'title', s.title,
      'summary', s.summary, 'status', s.status, 'sequence', s.sequence) order by s.sequence)
      from public.studio_project_stages s where s.track_id = t.id), '[]'::jsonb),
    'current_stage', (
      select jsonb_build_object('key', s.stage_key, 'title', s.title, 'summary', s.summary,
        'sequence', s.sequence, 'status', s.status,
        'remaining', coalesce((select jsonb_agg(i.client_label order by i.sequence)
          from public.studio_project_stage_items i where i.stage_id = s.id and not i.done), '[]'::jsonb),
        'next_stage', (select jsonb_build_object('title', n.title, 'summary', n.summary)
          from public.studio_project_stages n where n.track_id = t.id and n.sequence = s.sequence + 1))
      from public.studio_project_stages s
      where s.track_id = t.id and s.status = case when t.status = 'complete' then 'complete' else 'active' end
      order by case when s.status = 'active' then 0 else 1 end, s.sequence desc limit 1)
  ) into v_primary
  from public.studio_project_tracks t where t.project_id = p_project and t.kind = 'primary' limit 1;

  select jsonb_build_object(
    'template_key', t.template_key, 'label', t.label, 'kind', t.kind, 'status', t.status,
    'stages', coalesce((select jsonb_agg(jsonb_build_object('key', s.stage_key, 'title', s.title,
      'summary', s.summary, 'status', s.status, 'sequence', s.sequence) order by s.sequence)
      from public.studio_project_stages s where s.track_id = t.id), '[]'::jsonb),
    'current_stage', (
      select jsonb_build_object('key', s.stage_key, 'title', s.title, 'summary', s.summary,
        'sequence', s.sequence, 'status', s.status,
        'remaining', coalesce((select jsonb_agg(i.client_label order by i.sequence)
          from public.studio_project_stage_items i where i.stage_id = s.id and not i.done), '[]'::jsonb),
        'next_stage', (select jsonb_build_object('title', n.title, 'summary', n.summary)
          from public.studio_project_stages n where n.track_id = t.id and n.sequence = s.sequence + 1))
      from public.studio_project_stages s
      where s.track_id = t.id and s.status = case when t.status = 'complete' then 'complete' else 'active' end
      order by case when s.status = 'active' then 0 else 1 end, s.sequence desc limit 1)
  ) into v_addon
  from public.studio_project_tracks t where t.project_id = p_project and t.kind = 'addon' limit 1;

  select jsonb_build_object(
    'project_id', v.project_id, 'title', v.title, 'summary', v.summary,
    'next_step', v.next_step, 'next_actor', v.next_actor, 'updated_at', v.updated_at,
    'brief_summary', p.brief_summary,
    'workflow', case when v_primary is null then null
      else jsonb_build_object('primary', v_primary, 'addon', v_addon) end,
    'site', case when sp.project_id is null then null else jsonb_build_object(
      'floor_area_sqm', sp.floor_area_sqm, 'special_considerations', sp.special_considerations,
      'planning_status', sp.planning_status, 'building_regs_status', sp.building_regs_status) end,
    'milestones', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'title', m.title, 'start_on', m.start_on, 'end_on', m.end_on,
        'certainty', m.certainty, 'owner_side', m.owner_side, 'client_note', m.client_note
      ) order by m.start_on, m.id) from public.studio_client_milestones m where m.project_id = v.project_id
    ), '[]'::jsonb)
  ) into payload
  from public.studio_client_views v
  join public.studio_projects p on p.id = v.project_id
  left join public.studio_project_site_profile sp on sp.project_id = v.project_id
  where v.project_id = p_project;
  return payload;
end;
$$;

-- Stage invoices and out-of-scope payment requests join the client invoice view.
create or replace function public.studio_client_invoice_summary(p_project uuid)
returns table(invoice_id uuid, reference text, issued_on date, due_on date, total_pence integer,
  settled_pence integer, outstanding_pence integer, status text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.client_project_member(p_project), false) then
    raise exception 'invoice projection unavailable' using errcode = '42501';
  end if;
  return query select i.id, i.reference, i.issued_on, i.due_on, i.amount_pence, i.paid_pence,
    i.amount_pence - i.paid_pence, i.status
    from public.studio_income i
    where i.project_id = p_project and i.kind = 'invoice' and i.voided_at is null and i.status <> 'void'
      and (i.accepted_quote_id is not null
        or exists (select 1 from public.studio_stage_billing_runs b where b.invoice_id = i.id)
        or exists (select 1 from public.studio_scope_requests s where s.invoice_id = i.id))
    order by i.issued_on desc, i.id;
end;
$$;

-- Staff-safe paid state for workflow invoices. Finance rows stay owner-only;
-- staff see only status for this project's stage bills and extra-payment requests.
create function public.studio_project_billing_status(p_project uuid)
returns table(invoice_id uuid, reference text, status text, amount_pence integer,
  paid_pence integer, due_on date, voided_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(), false) or p_project is null then return; end if;
  return query select i.id, i.reference, i.status, i.amount_pence, i.paid_pence, i.due_on, i.voided_at
    from public.studio_income i
    where i.project_id = p_project
      and (exists (select 1 from public.studio_stage_billing_runs b where b.invoice_id = i.id)
        or exists (select 1 from public.studio_scope_requests s where s.invoice_id = i.id));
end;
$$;

-- Staff-safe list of open client change requests for the scope check.
create function public.studio_project_client_requests(p_project uuid)
returns table(request_id uuid, request_text text, status text, requested_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(), false) or p_project is null then return; end if;
  return query select v.id, v.request_text, v.status, v.requested_at
    from public.studio_client_variations v
    where v.project_id = p_project and v.status in ('requested','quoted')
    order by v.requested_at desc limit 20;
end;
$$;

revoke all on function public.studio_project_workflow_init(uuid,text,text,jsonb,text,jsonb),
  public.studio_project_workflow_sync(uuid), public.studio_project_stage_item_toggle(uuid,uuid,boolean),
  public.studio_project_contract_save(uuid,text,text,text,text,text[],text[],text[],integer,jsonb),
  public.studio_project_site_profile_save(uuid,numeric,text[],text,text),
  public.studio_project_brief_summary_save(uuid,text),
  public.studio_project_scope_request(uuid,text,text,text,integer),
  public.studio_project_billing_status(uuid), public.studio_project_client_requests(uuid),
  public.studio_client_contract_bundle(uuid), public.studio_client_payment_requests(uuid),
  public.studio_client_viewer(uuid), public.studio_client_invoice_summary(uuid)
  from public, anon, authenticated;
grant execute on function public.studio_project_workflow_init(uuid,text,text,jsonb,text,jsonb),
  public.studio_project_workflow_sync(uuid), public.studio_project_stage_item_toggle(uuid,uuid,boolean),
  public.studio_project_contract_save(uuid,text,text,text,text,text[],text[],text[],integer,jsonb),
  public.studio_project_site_profile_save(uuid,numeric,text[],text,text),
  public.studio_project_brief_summary_save(uuid,text),
  public.studio_project_scope_request(uuid,text,text,text,integer),
  public.studio_project_billing_status(uuid), public.studio_project_client_requests(uuid),
  public.studio_client_contract_bundle(uuid), public.studio_client_payment_requests(uuid),
  public.studio_client_viewer(uuid), public.studio_client_invoice_summary(uuid)
  to authenticated;
