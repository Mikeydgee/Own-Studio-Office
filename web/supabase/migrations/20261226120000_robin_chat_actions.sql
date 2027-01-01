-- Decision cards in the Robin Banks chat. The server stages one card per reply:
-- a task draft in review, a document with a revision waiting for review, short
-- choices, or both. A card never grants authority. Each decision action checks
-- the live row and the owner's session again.

create table public.studio_robin_chat_actions (
  reply_id uuid primary key references public.studio_chat_messages(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  task_id uuid references public.studio_tasks(id) on delete set null,
  document_id uuid references public.studio_documents(id) on delete set null,
  choices jsonb not null default '[]'::jsonb,
  state text not null default 'open' check (state in ('open', 'later', 'approved', 'done')),
  resolution text check (resolution is null or char_length(btrim(resolution)) between 1 and 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create function studio_private.robin_action_has_content(p_task uuid, p_document uuid, p_choices jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select p_task is not null or p_document is not null
    or (jsonb_typeof(p_choices) = 'array' and jsonb_array_length(p_choices) > 0)
$$;

create function studio_private.robin_action_choices_ok(p_choices jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  item jsonb;
  label text;
begin
  if jsonb_typeof(p_choices) is distinct from 'array' or jsonb_array_length(p_choices) > 6 then
    return false;
  end if;
  for item in select value from jsonb_array_elements(p_choices) loop
    if jsonb_typeof(item) is distinct from 'string' then return false; end if;
    label := btrim(item #>> '{}');
    if char_length(label) not between 1 and 80 or label ~ '[[:cntrl:]]' then return false; end if;
  end loop;
  return true;
end;
$$;

alter table public.studio_robin_chat_actions
  add constraint studio_robin_chat_actions_content
    check (studio_private.robin_action_has_content(task_id, document_id, choices)),
  add constraint studio_robin_chat_actions_choices
    check (studio_private.robin_action_choices_ok(choices));

create index studio_robin_chat_actions_owner on public.studio_robin_chat_actions (owner_id, created_at desc);

alter table public.studio_robin_chat_actions enable row level security;
revoke all on public.studio_robin_chat_actions from public, anon, authenticated, service_role;
grant select (reply_id, task_id, document_id, choices, state, resolution, updated_at)
  on public.studio_robin_chat_actions to authenticated;
grant all on public.studio_robin_chat_actions to service_role;

create policy studio_robin_chat_actions_owner_read on public.studio_robin_chat_actions
  for select to authenticated
  using (
    owner_id = (select auth.uid())
    and (select studio_private.project_staff(true))
    and (select public.studio_auth_session_active())
  );

-- Saves the owner's edited words into the draft of the task named by the card.
-- The owner comes from the session, never from the browser. Only the draft text
-- changes: the review state, criteria and approval revision stay as they are,
-- so the normal approval checks still decide whether the draft can be used.
create function public.studio_robin_save_task_draft(p_reply uuid, p_body text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_task uuid;
  v_sections jsonb;
  v_body text := btrim(regexp_replace(coalesce(p_body, ''), E'\r\n', E'\n', 'g'));
begin
  if v_uid is null or studio_private.project_staff(true) is distinct from true then return false; end if;
  if char_length(v_body) not between 1 and 10000 then return false; end if;
  select a.task_id into v_task
  from public.studio_robin_chat_actions a
  where a.reply_id = p_reply and a.owner_id = v_uid and a.state in ('open', 'later');
  if v_task is null then return false; end if;
  select t.draft_sections into v_sections
  from public.studio_tasks t
  where t.id = v_task and t.status = 'review' and t.context_criteria_needs_redraft is not true
  for update;
  if not found or jsonb_typeof(v_sections) is distinct from 'object' then return false; end if;
  update public.studio_tasks t
  set draft_sections = jsonb_set(t.draft_sections, '{draft}', to_jsonb(v_body), true)
  where t.id = v_task and t.status = 'review';
  if not found then return false; end if;
  update public.studio_robin_chat_actions a
  set updated_at = now()
  where a.reply_id = p_reply and a.owner_id = v_uid;
  return true;
end;
$$;

-- Saves the owner's edited words into the pending revision of the document
-- named by the card. The revision number, note and status stay as they are.
create function public.studio_robin_save_document_draft(p_reply uuid, p_body text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_doc uuid;
  v_rev integer;
  v_body text := btrim(regexp_replace(coalesce(p_body, ''), E'\r\n', E'\n', 'g'));
begin
  if v_uid is null or studio_private.project_staff(true) is distinct from true then return false; end if;
  if char_length(v_body) not between 1 and 20000 then return false; end if;
  select a.document_id into v_doc
  from public.studio_robin_chat_actions a
  where a.reply_id = p_reply and a.owner_id = v_uid and a.state in ('open', 'later');
  if v_doc is null then return false; end if;
  select r.revision into v_rev
  from public.studio_document_revisions r
  where r.document_id = v_doc and r.status = 'needs_review'
  order by r.revision desc limit 1
  for update;
  if v_rev is null then return false; end if;
  update public.studio_document_revisions r
  set body = v_body
  where r.document_id = v_doc and r.revision = v_rev and r.status = 'needs_review';
  if not found then return false; end if;
  update public.studio_robin_chat_actions a
  set updated_at = now()
  where a.reply_id = p_reply and a.owner_id = v_uid;
  return true;
end;
$$;

revoke all on function public.studio_robin_save_task_draft(uuid, text) from public, anon;
grant execute on function public.studio_robin_save_task_draft(uuid, text) to authenticated, service_role;
revoke all on function public.studio_robin_save_document_draft(uuid, text) from public, anon;
grant execute on function public.studio_robin_save_document_draft(uuid, text) to authenticated, service_role;
