-- Robin can stage an internal proposal, not approve it. Canonical clients
-- are Desk business records, never Auth users or client-viewer memberships.
create table public.studio_clients (
  id uuid primary key default gen_random_uuid(),
  display_name text not null check (char_length(btrim(display_name)) between 1 and 160),
  email text unique check (email = lower(btrim(email)) and char_length(email) <= 254
    and email ~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$'),
  company text check (char_length(btrim(company)) between 1 and 160),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index studio_clients_recent on public.studio_clients (created_at desc, id desc);

alter table public.studio_projects
  add column intake_client_id uuid references public.studio_clients(id) on delete restrict;
create index studio_projects_intake_client on public.studio_projects (intake_client_id) where intake_client_id is not null;

create table public.studio_robin_intake_drafts (
  reply_id uuid primary key references public.studio_chat_messages(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  payload jsonb not null,
  client_id uuid references public.studio_clients(id) on delete restrict,
  project_id uuid unique references public.studio_projects(id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint studio_robin_intake_project_needs_client check (project_id is null or client_id is not null),
  constraint studio_robin_intake_payload_shape check (
    jsonb_typeof(payload) = 'object'
    and payload ?& array['clientName','clientEmail','clientCompany','projectTitle','projectType','brief']
    and (payload - array['clientName','clientEmail','clientCompany','projectTitle','projectType','brief']) = '{}'::jsonb
    and jsonb_typeof(payload->'clientName') = 'string'
    and length(btrim(payload->>'clientName')) between 1 and 160
    and (payload->>'clientName') ~ '[^[:space:]]'
    and jsonb_typeof(payload->'clientEmail') in ('string','null')
    and (payload->>'clientEmail' is null or (length(btrim(payload->>'clientEmail')) <= 254
      and btrim(payload->>'clientEmail') ~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$'))
    and jsonb_typeof(payload->'clientCompany') in ('string','null')
    and length(coalesce(payload->>'clientCompany','')) <= 160
    and jsonb_typeof(payload->'projectTitle') in ('string','null')
    and length(coalesce(payload->>'projectTitle','')) <= 160
    and jsonb_typeof(payload->'projectType') in ('string','null')
    and (payload->>'projectType' is null or payload->>'projectType' in ('Residential','Commercial','eDesign'))
    and jsonb_typeof(payload->'brief') in ('string','null')
    and length(coalesce(payload->>'brief','')) <= 8000
  )
);
create index studio_robin_intake_owner on public.studio_robin_intake_drafts (owner_id, created_at desc, reply_id);

alter table public.studio_clients enable row level security;
alter table public.studio_robin_intake_drafts enable row level security;
revoke all on public.studio_clients, public.studio_robin_intake_drafts from public, anon, authenticated, service_role;
grant select on public.studio_clients, public.studio_robin_intake_drafts to authenticated;
grant select on public.studio_clients, public.studio_robin_intake_drafts to service_role;
grant insert (reply_id,owner_id,payload) on public.studio_robin_intake_drafts to service_role;
create policy studio_clients_active_owner_read on public.studio_clients for select to authenticated
  using ((select studio_private.project_staff(true) and public.studio_auth_session_active()));
create policy studio_robin_intake_exact_owner_read on public.studio_robin_intake_drafts for select to authenticated
  using (owner_id = (select auth.uid()) and
    (select studio_private.project_staff(true) and public.studio_auth_session_active()));

create function studio_private.robin_intake_title(p_title text) returns text
language sql immutable strict security invoker set search_path = '' as $$
  select nullif(lower(btrim(regexp_replace(p_title, '[[:space:]]+', ' ', 'g'))), '')
$$;
revoke all on function studio_private.robin_intake_title(text) from public, anon, authenticated;
grant execute on function studio_private.robin_intake_title(text) to authenticated, service_role;
create index studio_projects_robin_intake_title on public.studio_projects (studio_private.robin_intake_title(title));

-- A related title prevents a new intake; do not pick one of several equal
-- titles as though the client were definitely the same person.
create function public.studio_robin_intake_existing_project(p_title text)
returns table(matched boolean, project_id uuid)
language plpgsql stable security invoker set search_path = '' as $$
declare
  normal_title text := studio_private.robin_intake_title(left(p_title, 160));
  found_ids uuid[];
begin
  if current_user <> 'service_role' then
    if studio_private.project_staff(true) is distinct from true
      or public.studio_auth_session_active() is distinct from true then
      raise exception 'Active owner access required' using errcode = '42501';
    end if;
  end if;
  select array(select p.id from public.studio_projects p
    where studio_private.robin_intake_title(p.title) = normal_title
    order by p.id limit 2) into found_ids;
  return query select cardinality(found_ids) > 0, case when cardinality(found_ids) = 1 then found_ids[1] end;
end;
$$;
revoke all on function public.studio_robin_intake_existing_project(text) from public, anon, authenticated;
grant execute on function public.studio_robin_intake_existing_project(text) to authenticated, service_role;

create function studio_private.apply_robin_intake(p_reply uuid,p_action text)
returns table(client_id uuid,project_id uuid)
language plpgsql security definer set search_path = '' as $$
declare
  intake public.studio_robin_intake_drafts;
  person public.studio_clients;
  actor uuid := (select auth.uid());
  source_owner_message uuid;
  display_title text;
  normal_title text;
  kind text;
  requested_email text;
  new_project uuid;
begin
  if actor is null or studio_private.project_staff(true) is distinct from true
    or public.studio_auth_session_active() is distinct from true then
    raise exception 'Active owner access required' using errcode = '42501';
  end if;
  if p_action is null or p_action not in ('client','project') then
    raise exception 'Choose the client or project action' using errcode = '22023';
  end if;

  select d.* into intake from public.studio_robin_intake_drafts d
    where d.reply_id = p_reply and d.owner_id = actor for update;
  if not found then return; end if;
  select original.id into source_owner_message
    from public.studio_chat_messages reply join public.studio_chat_messages original on original.id = reply.reply_to_owner_id
    where reply.id = intake.reply_id and reply.author = 'michael' and reply.state = 'sent'
      and original.author = 'owner' and original.state = 'sent'
      and reply.owner_user_id = actor and original.owner_user_id = actor
      and reply.studio_project_id is null and original.studio_project_id is null
      and reply.context_room_id is null and original.context_room_id is null;
  if not found then return; end if;

  if (p_action = 'client' and intake.client_id is not null) or intake.project_id is not null then
    return query select intake.client_id, intake.project_id;
    return;
  end if;

  -- Two draft receipts from the same initiating message cannot be approved
  -- independently. A subsequent request must be a distinct intake message.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('robin-intake-source:' || source_owner_message::text, 0));
  if exists (select 1 from public.studio_robin_intake_drafts d
    join public.studio_chat_messages m on m.id = d.reply_id
    where m.reply_to_owner_id = source_owner_message and d.reply_id <> intake.reply_id and d.client_id is not null) then
    raise exception 'This intake message has already been applied' using errcode = '23505';
  end if;

  display_title := nullif(btrim(intake.payload->>'projectTitle'), '');
  normal_title := studio_private.robin_intake_title(display_title);
  kind := intake.payload->>'projectType';
  if p_action = 'project' and (intake.client_id is null or normal_title is null or kind is null) then
    raise exception 'Create the client and complete the project title and type first' using errcode = '22023';
  end if;
  if normal_title is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('robin-intake-title:' || normal_title, 0));
    if exists (select 1 from public.studio_projects p where studio_private.robin_intake_title(p.title) = normal_title) then
      raise exception 'A project with this title already exists' using errcode = '23505';
    end if;
  end if;

  -- A competing approval may have held the locks while this session ended.
  if studio_private.project_staff(true) is distinct from true
    or public.studio_auth_session_active() is distinct from true then
    raise exception 'Active owner access required' using errcode = '42501';
  end if;

  if p_action = 'client' then
    requested_email := lower(btrim(intake.payload->>'clientEmail'));
    insert into public.studio_clients(display_name,email,company,created_by)
      values (btrim(intake.payload->>'clientName'), requested_email,
        nullif(btrim(intake.payload->>'clientCompany'), ''), actor)
      on conflict (email) do nothing returning * into person;
    if not found then
      -- Only a supplied email can conflict, and it never renames the existing client.
      select c.* into strict person from public.studio_clients c where c.email = requested_email;
    end if;
    update public.studio_robin_intake_drafts d set client_id = person.id where d.reply_id = intake.reply_id;
    return query select person.id, null::uuid;
    return;
  end if;

  select c.* into strict person from public.studio_clients c where c.id = intake.client_id;
  insert into public.studio_projects(title,project_type,source_brief,client_name,client_company,intake_client_id)
    values (display_title,kind,nullif(btrim(intake.payload->>'brief'),''),person.display_name,person.company,person.id)
    returning id into new_project;
  update public.studio_robin_intake_drafts d set project_id = new_project where d.reply_id = intake.reply_id;
  return query select person.id, new_project;
end;
$$;
revoke all on function studio_private.apply_robin_intake(uuid,text) from public, anon, authenticated, service_role;
grant execute on function studio_private.apply_robin_intake(uuid,text) to authenticated;

create function public.studio_apply_robin_intake(p_reply uuid,p_action text)
returns table(client_id uuid,project_id uuid)
language sql security invoker set search_path = '' as $$
  select * from studio_private.apply_robin_intake(p_reply,p_action)
$$;
revoke all on function public.studio_apply_robin_intake(uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.studio_apply_robin_intake(uuid,text) to authenticated;

-- The saved canonical client owns these projects; show them in its detail
-- rather than a second identity in the legacy project-backed directory.
create or replace function public.studio_owner_client_directory(p_term text, p_after uuid, p_order text default 'recent')
returns table(project_id uuid, client_name text, client_company text, project_title text)
language plpgsql stable security invoker set search_path = '' as $$
declare
  term text := lower(left(regexp_replace(coalesce(p_term, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g'), 120));
  alphabetical boolean := p_order is not distinct from 'az';
  after_updated timestamptz;
  after_name text;
begin
  if studio_private.project_staff(true) is distinct from true
    or public.studio_auth_session_active() is distinct from true then
    raise exception 'Owner access required' using errcode = '42501';
  end if;
  if p_after is not null then
    select p.updated_at, lower(coalesce(
      nullif(regexp_replace(p.client_name, '^[[:space:]]+|[[:space:]]+$', '', 'g'), ''),
      nullif(regexp_replace(p.client_company, '^[[:space:]]+|[[:space:]]+$', '', 'g'), ''), ''))
      into after_updated, after_name
      from public.studio_projects p where p.id = p_after;
    if not found then return; end if;
  end if;
  return query
    select p.id, labels.name, labels.company, p.title
    from public.studio_projects p
    cross join lateral (
      select nullif(regexp_replace(p.client_name, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '') as name,
        nullif(regexp_replace(p.client_company, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '') as company
    ) labels
    cross join lateral (select lower(coalesce(labels.name, labels.company)) as name) ordering
    where p.intake_client_id is null
      and (p.client_name ~ '[^[:space:]]' or p.client_company ~ '[^[:space:]]')
      and (p_after is null or case when alphabetical then (ordering.name, p.id) > (after_name, p_after)
        else (p.updated_at, p.id) < (after_updated, p_after) end)
      and (term = '' or strpos(lower(p.client_name), term) > 0 or strpos(lower(p.client_company), term) > 0)
    order by case when alphabetical then ordering.name end,
      case when alphabetical then p.id end, p.updated_at desc, p.id desc
    limit 26;
end;
$$;
