-- Only a project setup task may offer or create a project record.
--
-- 1. A shared SQL check matches the TypeScript check: a project setup task has
--    a title such as "Set up the project ..." or a first brief line such as
--    "Create a new project ...". A campaign or any other review task is not
--    one, even when John has confirmed facts on it.
-- 2. A project record created from a task stores a unique source_ref, so a
--    second confirm cannot create a duplicate project.
-- 3. Closed next-step cards for a linked task show the real project id and
--    result. Older closed cards without a project keep an honest closed note.
-- 4. Outcome notes add the project next step only for project setup tasks.

create function studio_private.is_project_record_task(p_title text, p_detail text)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(p_title, '') ~* '^set up (the )?project\M'
    or coalesce(p_title, '') ~* '\m(create|set up) (a )?(new )?project record\M'
    or split_part(btrim(coalesce(p_detail, '')), E'\n', 1) ~* '\m(create|set up) (a )?(new )?project\M'
$$;
revoke all on function studio_private.is_project_record_task(text, text) from public, anon, authenticated, service_role;

-- Link a project record that came from a task to that task once.
update public.studio_projects p
set source_ref = 'task:' || t.id
from public.studio_tasks t
where t.project_id = p.id
  and p.source_ref is null
  and studio_private.is_project_record_task(t.title, t.detail)
  and not exists (
    select 1 from public.studio_projects other where other.source_ref = 'task:' || t.id
  );
create unique index studio_projects_task_source_ref on public.studio_projects (source_ref)
  where source_ref like 'task:%';

-- The real project id and result on every next-step card whose task is linked.
update public.studio_robin_chat_requests r
set project_id = t.project_id,
    state = case when r.state in ('open', 'later') then 'done' else r.state end,
    resolution = case when r.state in ('open', 'later')
      then 'Project record already created. Open the project to continue.'
      else coalesce(nullif(btrim(r.resolution), ''), 'Project record created. Open the project to continue.') end,
    updated_at = now()
from public.studio_tasks t
where r.kind = 'next' and r.task_id = t.id
  and t.project_id is not null
  and (r.project_id is null or nullif(btrim(r.resolution), '') is null or r.state in ('open', 'later'));

-- A next-step card on a task that is not a project setup task cannot create a
-- project. Close any open one with an honest note.
update public.studio_robin_chat_requests r
set state = 'done', resolution = 'This next step is closed.', updated_at = now()
from public.studio_tasks t
where r.kind = 'next' and r.task_id = t.id and r.state in ('open', 'later')
  and not studio_private.is_project_record_task(t.title, t.detail);

-- Stage the outcome note for any finished chat task. This is the same function
-- as 20261227100000 with the project-record check added to the next step.
create or replace function studio_private.stage_chat_task_outcome(p_task uuid, p_body text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  source public.studio_tasks%rowtype;
  clean_body text;
  round_question uuid;
  message_id uuid;
  owner uuid;
  reply_text text;
begin
  if p_task is null then return null; end if;
  select * into source from public.studio_tasks where id = p_task;
  if not found or source.source_ref is null or source.source_ref not like 'chat:%'
     or source.status <> 'review' or source.project_id is not null then
    return null;
  end if;
  if exists (select 1 from public.studio_outbox o where o.task_id = source.id) then return null; end if;
  if exists (select 1 from public.studio_task_questions q where q.task_id = source.id and q.status = 'waiting') then
    return null;
  end if;
  -- Needs nothing more from John: no missing fact, no assumption, no held
  -- draft, and no customer draft left for approval.
  if jsonb_typeof(source.draft_sections -> 'missing') = 'array'
     and jsonb_array_length(source.draft_sections -> 'missing') > 0 then
    return null;
  end if;
  if jsonb_typeof(source.draft_sections -> 'assumptions') = 'array'
     and jsonb_array_length(source.draft_sections -> 'assumptions') > 0 then
    return null;
  end if;
  if coalesce((source.draft_sections ->> 'heldForVerification')::boolean, false) then return null; end if;
  if source.agent <> 'michael' and coalesce(btrim(source.draft_sections ->> 'draft'), '') <> '' then
    return null;
  end if;

  -- The answered question names a continued round; it must belong to this task.
  if source.resume_question_id is not null then
    select q.id into round_question from public.studio_task_questions q
      where q.id = source.resume_question_id and q.task_id = source.id and q.status = 'answered';
    if round_question is null then return null; end if;
  else
    -- A fresh chat task already delivered its own note to the chat; that note is the outcome.
    if exists (select 1 from public.studio_chat_messages m where m.task_id = source.id) then return null; end if;
  end if;
  if exists (select 1 from public.studio_chat_task_outcomes oc
    where oc.task_id = source.id and oc.question_id is not distinct from round_question) then
    return null;
  end if;

  clean_body := studio_private.clean_chat_note(p_body);
  if clean_body = '' then
    clean_body := btrim(concat_ws(E'\n\n',
      nullif(studio_private.clean_chat_note(source.draft_sections ->> 'summary'), ''),
      nullif(studio_private.clean_chat_note(source.draft_sections ->> 'nextAction'), '')
    ));
  end if;
  if clean_body = '' then return null; end if;

  insert into public.studio_chat_messages (author, body, state, attachments, needs_input)
  values ('michael', left(clean_body, 4000), 'sent', '[]'::jsonb, false)
  returning id into message_id;

  insert into public.studio_chat_task_outcomes (task_id, question_id, message_id)
  values (source.id, round_question, message_id)
  on conflict do nothing;
  if not found then
    delete from public.studio_chat_messages m where m.id = message_id;
    return null;
  end if;

  -- Only a project setup task with confirmed facts and no project record offers
  -- the project-record next step.
  reply_text := substr(source.source_ref, 6);
  if reply_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select r.owner_id into owner from public.studio_robin_chat_requests r where r.reply_id = reply_text::uuid;
    if owner is null then
      select m.owner_user_id into owner from public.studio_chat_messages m where m.id = reply_text::uuid;
    end if;
  end if;
  if owner is null then owner := source.created_by; end if;
  if owner is not null
     and exists (select 1 from public.studio_members m where m.user_id = owner and m.role = 'owner' and m.enabled)
     and studio_private.is_project_record_task(source.title, source.detail)
     and jsonb_typeof(source.confirmed_facts) = 'array' and jsonb_array_length(source.confirmed_facts) > 0 then
    insert into public.studio_robin_chat_requests
      (reply_id, owner_id, kind, agent, title, detail, lane, fields, state, resolution,
       task_id, question_id, client_id, project_id)
    values
      (message_id, owner, 'next', null, left(btrim(source.title), 160), null, null, '[]'::jsonb, 'done', null,
       source.id, null, null, null)
    on conflict (reply_id) do nothing;
  end if;
  return message_id;
end;
$$;
revoke all on function studio_private.stage_chat_task_outcome(uuid, text) from public, anon, authenticated;
grant execute on function studio_private.stage_chat_task_outcome(uuid, text) to service_role;

notify pgrst, 'reload schema';
