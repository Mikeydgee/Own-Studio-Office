-- Request cards in the Robin Banks chat. One card per reply, server-staged:
-- a desk request routed to one agent (with the fields John still needs to
-- fill in), a form to answer a task question and continue the work, or a
-- short intake form for a new client and project. A card never grants
-- authority: each submit action checks the owner's session and the live row.
-- Browser roles can read their own cards only and cannot write the table.

create table public.studio_robin_chat_requests (
  reply_id uuid primary key references public.studio_chat_messages(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('task', 'question', 'intake')),
  agent text check (agent is null or agent in ('michael', 'pam', 'meredith', 'oscar', 'nick', 'iris', 'angela')),
  title text not null check (char_length(btrim(title)) between 1 and 160),
  detail text check (detail is null or char_length(detail) <= 8000),
  lane text check (lane is null or lane in ('eDesign', 'Home', 'Commercial', 'Studio')),
  fields jsonb not null default '[]'::jsonb,
  state text not null default 'open' check (state in ('open', 'later', 'submitted', 'done')),
  resolution text check (resolution is null or char_length(btrim(resolution)) between 1 and 300),
  task_id uuid references public.studio_tasks(id) on delete set null,
  question_id uuid references public.studio_task_questions(id) on delete set null,
  client_id uuid references public.studio_clients(id) on delete set null,
  project_id uuid references public.studio_projects(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create function studio_private.robin_request_fields_ok(p_fields jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  item jsonb;
  seen text[] := array[]::text[];
  field_key text;
  field_label text;
  field_hint text;
begin
  if jsonb_typeof(p_fields) is distinct from 'array' or jsonb_array_length(p_fields) > 8 then
    return false;
  end if;
  for item in select value from jsonb_array_elements(p_fields) loop
    if jsonb_typeof(item) is distinct from 'object' then return false; end if;
    if (item - array['key', 'label', 'required', 'multiline', 'placeholder']) <> '{}'::jsonb then return false; end if;
    if not (item ?& array['key', 'label', 'required', 'multiline']) then return false; end if;
    if jsonb_typeof(item->'key') is distinct from 'string'
      or jsonb_typeof(item->'label') is distinct from 'string'
      or jsonb_typeof(item->'required') is distinct from 'boolean'
      or jsonb_typeof(item->'multiline') is distinct from 'boolean' then return false; end if;
    field_key := item->>'key';
    field_label := item->>'label';
    if field_key !~ '^[a-z][a-zA-Z0-9_]{0,23}$' or field_key = any(seen) then return false; end if;
    if char_length(field_label) not between 1 and 120 or field_label <> btrim(field_label)
      or field_label ~ '[[:cntrl:]]' then return false; end if;
    if item ? 'placeholder' and jsonb_typeof(item->'placeholder') <> 'null' then
      if jsonb_typeof(item->'placeholder') is distinct from 'string' then return false; end if;
      field_hint := item->>'placeholder';
      if char_length(field_hint) not between 1 and 120 or field_hint <> btrim(field_hint)
        or field_hint ~ '[[:cntrl:]]' then return false; end if;
    end if;
    seen := seen || field_key;
  end loop;
  return true;
end;
$$;
revoke all on function studio_private.robin_request_fields_ok(jsonb) from public, anon, authenticated;
grant execute on function studio_private.robin_request_fields_ok(jsonb) to service_role;

alter table public.studio_robin_chat_requests
  add constraint studio_robin_chat_requests_fields
    check (studio_private.robin_request_fields_ok(fields)),
  add constraint studio_robin_chat_requests_kind
    check (
      (kind = 'task' and agent is not null and question_id is null and client_id is null and project_id is null)
      or (kind = 'question' and agent is not null and question_id is not null and task_id is not null
        and lane is null and client_id is null and project_id is null)
      or (kind = 'intake' and agent is null and lane is null and task_id is null and question_id is null
        and detail is null)
    );

create index studio_robin_chat_requests_owner on public.studio_robin_chat_requests (owner_id, created_at desc);

alter table public.studio_robin_chat_requests enable row level security;
revoke all on public.studio_robin_chat_requests from public, anon, authenticated, service_role;
grant select (reply_id, kind, agent, title, detail, lane, fields, state, resolution,
  task_id, question_id, client_id, project_id, updated_at)
  on public.studio_robin_chat_requests to authenticated;
grant all on public.studio_robin_chat_requests to service_role;

create policy studio_robin_chat_requests_owner_read on public.studio_robin_chat_requests
  for select to authenticated
  using (
    owner_id = (select auth.uid())
    and (select studio_private.project_staff(true))
    and (select public.studio_auth_session_active())
  );

notify pgrst, 'reload schema';
