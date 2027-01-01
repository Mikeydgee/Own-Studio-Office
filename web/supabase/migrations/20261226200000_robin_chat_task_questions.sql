-- Every chat task that ends with missing facts shows a question card in the
-- chat: one field for each fact. The answer resumes the task through
-- studio_answer_and_continue_task.
--
-- The handoff relay is no longer the only way a card appears:
-- 1. A chat task run in review with missing facts gets a new Robin note with
--    the card beneath it.
-- 2. A chat task handled by Michael already delivered its own note; the card
--    is attached to that note.
-- 3. A handoff relayed by Michael keeps its existing card on the relay note,
--    and a chat task that handed work on does not also ask John here.
-- The shared label cleanup moves into one helper used by both staging paths.

create function studio_private.clean_chat_note(p_body text)
returns text language sql immutable set search_path = '' as $$
  select left(btrim(array_to_string(array(
    select btrim(regexp_replace(line, '[[:cntrl:]]', ' ', 'g'))
    from regexp_split_to_table(regexp_replace(coalesce(p_body, ''), '\r\n?', E'\n', 'g'), E'\n') as t(line)
  ), E'\n')), 4000)
$$;
revoke all on function studio_private.clean_chat_note(text) from public, anon, authenticated, service_role;

-- Turn the JSON list of missing facts into request-card fields: one field per
-- fact, with the reason after a dash or in trailing brackets removed.
create function studio_private.robin_missing_fields(p_missing jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  item jsonb;
  raw_label text;
  label text;
  fields jsonb := '[]'::jsonb;
  labels text[] := array[]::text[];
  field_count integer := 0;
begin
  if p_missing is null or jsonb_typeof(p_missing) <> 'array' then return fields; end if;
  for item in select value from jsonb_array_elements(p_missing) loop
    exit when field_count >= 8;
    if jsonb_typeof(item) <> 'string' then continue; end if;
    raw_label := btrim(regexp_replace(regexp_replace(item #>> '{}', '[[:cntrl:]]+', ' ', 'g'), '\s+', ' ', 'g'));
    if raw_label = '' then continue; end if;
    -- Keep the fact itself as the field label: drop the reason that follows
    -- it, such as "— holds project setup" or "(holds up record creation)".
    label := regexp_replace(raw_label, '\s+(?:—|–|-)\s+(?:holds?|blocks?)\M.*$', '', 'i');
    label := regexp_replace(label, '\s*\([^()]*\)\s*\.?$', '', '');
    label := btrim(regexp_replace(label, '[.;:,]+$', ''));
    if label = '' then label := left(raw_label, 120); end if;
    label := btrim(left(label, 120));
    if label = '' or label = any(labels) then continue; end if;
    field_count := field_count + 1;
    labels := array_append(labels, label);
    fields := fields || jsonb_build_array(jsonb_build_object(
      'key', 'fact_' || field_count, 'label', label, 'required', true, 'multiline', false
    ));
  end loop;
  return fields;
end;
$$;
revoke all on function studio_private.robin_missing_fields(jsonb) from public, anon, authenticated, service_role;

-- A handoff note from Michael for a chat task keeps its card on that note.
create or replace function studio_private.stage_handoff_question(p_task uuid, p_message uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  relay public.studio_tasks%rowtype;
  message_row public.studio_chat_messages%rowtype;
  link public.studio_handoffs%rowtype;
  source public.studio_tasks%rowtype;
  fields jsonb;
  owner uuid;
  reply_text text;
  clean_question text;
  question uuid;
begin
  if p_task is null or p_message is null then return false; end if;
  select * into relay from public.studio_tasks where id = p_task;
  if not found or relay.agent <> 'michael' or relay.source_ref is distinct from 'handoff' then return false; end if;
  select * into message_row from public.studio_chat_messages where id = p_message;
  if not found or message_row.author <> 'michael' or message_row.state <> 'sent'
     or message_row.task_id is distinct from p_task then
    return false;
  end if;
  select * into link from public.studio_handoffs h
    where h.task_id = p_task order by h.created_at desc limit 1;
  if not found or link.source_task_id is null or link.from_agent is null then return false; end if;
  select * into source from public.studio_tasks where id = link.source_task_id;
  if not found or source.source_ref is null or source.source_ref not like 'chat:%'
     or source.status not in ('review', 'done') or source.project_id is not null
     or source.agent <> link.from_agent or coalesce(btrim(source.title), '') = '' then
    return false;
  end if;
  if exists (select 1 from public.studio_outbox o where o.task_id = source.id) then return false; end if;
  if exists (select 1 from public.studio_robin_chat_requests r where r.reply_id = p_message) then return false; end if;
  if exists (select 1 from public.studio_task_questions q where q.task_id = source.id and q.status = 'waiting') then
    return false;
  end if;

  -- The asking agent's own list of missing facts is the first choice; the
  -- relay note's list is the fallback.
  fields := studio_private.robin_missing_fields(
    case when jsonb_typeof(source.draft_sections -> 'missing') = 'array'
           and jsonb_array_length(source.draft_sections -> 'missing') > 0
      then source.draft_sections -> 'missing'
      else relay.draft_sections -> 'missing' end
  );
  if jsonb_array_length(fields) = 0 then return false; end if;

  -- The owner is the one who sent the chat request that started this task.
  reply_text := substr(source.source_ref, 6);
  if reply_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select r.owner_id into owner from public.studio_robin_chat_requests r where r.reply_id = reply_text::uuid;
    if owner is null then
      select m.owner_user_id into owner from public.studio_chat_messages m where m.id = reply_text::uuid;
    end if;
  end if;
  if owner is null then owner := source.created_by; end if;
  if owner is null or not exists (
    select 1 from public.studio_members m where m.user_id = owner and m.role = 'owner' and m.enabled
  ) then return false; end if;

  clean_question := btrim(regexp_replace(regexp_replace(coalesce(link.message, ''), '[[:cntrl:]]+', ' ', 'g'), '\s+', ' ', 'g'));
  if char_length(clean_question) < 8 then
    clean_question := 'More details are needed before this task can continue.';
  end if;
  clean_question := left(clean_question, 2000);

  insert into public.studio_task_questions (task_id, asked_by, question)
  values (source.id, source.agent, clean_question) returning id into question;

  insert into public.studio_robin_chat_requests
    (reply_id, owner_id, kind, agent, title, fields, state, task_id, question_id)
  values
    (p_message, owner, 'question', source.agent, left(btrim(source.title), 160), fields, 'open', source.id, question)
  on conflict (reply_id) do nothing;
  if not found then
    delete from public.studio_task_questions q where q.id = question;
    return false;
  end if;
  return true;
end;
$$;
revoke all on function studio_private.stage_handoff_question(uuid, uuid) from public, anon, authenticated;
grant execute on function studio_private.stage_handoff_question(uuid, uuid) to service_role;

-- Stage a question card for any chat task with missing facts. When p_message
-- is given (Michael's own delivered note), the card sits on that note; when it
-- is null, a new Robin note is created for the card. Returns the message id,
-- or null when nothing was staged.
create function studio_private.stage_chat_task_question(
  p_task uuid, p_message uuid, p_body text, p_question text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  source public.studio_tasks%rowtype;
  message_row public.studio_chat_messages%rowtype;
  fields jsonb;
  owner uuid;
  reply_text text;
  clean_body text;
  clean_question text;
  message_id uuid;
  created_message boolean := false;
  question uuid;
begin
  if p_task is null then return null; end if;
  select * into source from public.studio_tasks where id = p_task;
  if not found or source.source_ref is null or source.source_ref not like 'chat:%'
     or source.status not in ('review', 'done') or source.project_id is not null
     or coalesce(btrim(source.title), '') = '' then
    return null;
  end if;
  if exists (select 1 from public.studio_outbox o where o.task_id = source.id) then return null; end if;
  if exists (select 1 from public.studio_task_questions q where q.task_id = source.id and q.status = 'waiting') then
    return null;
  end if;
  fields := studio_private.robin_missing_fields(source.draft_sections -> 'missing');
  if jsonb_array_length(fields) = 0 then return null; end if;

  -- The owner is the one who sent the chat request that started this task.
  reply_text := substr(source.source_ref, 6);
  if reply_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select r.owner_id into owner from public.studio_robin_chat_requests r where r.reply_id = reply_text::uuid;
    if owner is null then
      select m.owner_user_id into owner from public.studio_chat_messages m where m.id = reply_text::uuid;
    end if;
  end if;
  if owner is null then owner := source.created_by; end if;
  if owner is null or not exists (
    select 1 from public.studio_members m where m.user_id = owner and m.role = 'owner' and m.enabled
  ) then return null; end if;

  if p_message is not null then
    select * into message_row from public.studio_chat_messages where id = p_message;
    if not found or message_row.author <> 'michael' or message_row.state <> 'sent'
       or message_row.task_id is distinct from source.id then
      return null;
    end if;
    if exists (select 1 from public.studio_robin_chat_requests r where r.reply_id = p_message) then return null; end if;
    message_id := p_message;
  else
    clean_body := studio_private.clean_chat_note(p_body);
    if clean_body = '' then
      clean_body := btrim(concat_ws(E'\n\n',
        nullif(studio_private.clean_chat_note(source.draft_sections ->> 'summary'), ''),
        nullif(studio_private.clean_chat_note(source.draft_sections ->> 'nextAction'), '')
      ));
    end if;
    if clean_body = '' then
      clean_body := 'More details are needed before this task can continue.';
    end if;
    insert into public.studio_chat_messages (author, body, state, attachments, needs_input)
    values ('michael', left(clean_body, 4000), 'sent', '[]'::jsonb, true)
    returning id into message_id;
    created_message := true;
  end if;

  clean_question := regexp_replace(studio_private.clean_chat_note(p_question), '\s+', ' ', 'g');
  clean_question := btrim(regexp_replace(clean_question, '[[:cntrl:]]', ' ', 'g'));
  if char_length(clean_question) < 8 then
    clean_question := 'More details are needed before this task can continue.';
  end if;
  clean_question := left(clean_question, 2000);

  insert into public.studio_task_questions (task_id, asked_by, question)
  values (source.id, source.agent, clean_question) returning id into question;

  insert into public.studio_robin_chat_requests
    (reply_id, owner_id, kind, agent, title, fields, state, task_id, question_id)
  values
    (message_id, owner, 'question', source.agent, left(btrim(source.title), 160), fields, 'open', source.id, question)
  on conflict (reply_id) do nothing;
  if not found then
    delete from public.studio_task_questions q where q.id = question;
    if created_message then delete from public.studio_chat_messages m where m.id = message_id; end if;
    return null;
  end if;
  return message_id;
end;
$$;
revoke all on function studio_private.stage_chat_task_question(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function studio_private.stage_chat_task_question(uuid, uuid, text, text) to service_role;

create function public.studio_stage_chat_task_question(p_task uuid, p_message uuid, p_body text, p_question text)
returns uuid language sql security invoker set search_path = '' as $$
  select studio_private.stage_chat_task_question(p_task, p_message, p_body, p_question)
$$;
revoke all on function public.studio_stage_chat_task_question(uuid, uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.studio_stage_chat_task_question(uuid, uuid, text, text) to service_role;

-- One-time backfill: chat tasks already in review with missing facts get their
-- question card now (on Michael's note when one was delivered, else on a new
-- Robin note). The staging function skips a task that has a waiting question.
do $$
declare
  candidate record;
  delivered uuid;
begin
  for candidate in
    select t.id
    from public.studio_tasks t
    where t.source_ref like 'chat:%'
      and t.status = 'review'
      and t.project_id is null
      and jsonb_typeof(t.draft_sections -> 'missing') = 'array'
      and jsonb_array_length(t.draft_sections -> 'missing') > 0
      and not exists (select 1 from public.studio_outbox o where o.task_id = t.id)
      and not exists (select 1 from public.studio_task_questions q where q.task_id = t.id and q.status = 'waiting')
      and not exists (select 1 from public.studio_handoffs h where h.source_task_id = t.id and h.status in ('queued', 'accepted'))
    order by t.created_at
  loop
    select m.id into delivered from public.studio_chat_messages m where m.task_id = candidate.id limit 1;
    perform studio_private.stage_chat_task_question(candidate.id, delivered, null, null);
  end loop;
end
$$;

notify pgrst, 'reload schema';
