-- Stage the outcome note for any finished chat task. This is the same function
-- as 20261227100000 with the project-record check added to the next step, so a
-- campaign or any other review task never gets a project-record card.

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
