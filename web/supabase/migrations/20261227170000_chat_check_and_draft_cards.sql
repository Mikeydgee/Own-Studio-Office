-- Two chat task dead ends now get a real next step in the chat.
--
-- 1. A chat task held for verification with no "missing" list still has
--    assumptions John must check. The question stager now falls back to each
--    assumption's verify text, so John gets a card and his answer resumes the
--    task through studio_answer_and_continue_task.
-- 2. A finished chat task with a client draft gets a decision card in the chat:
--    the draft, Edit draft, Approve/Mark complete, and the red later button.
--    The worker still keeps the task in review until John decides.
-- 3. Existing live tasks that were stuck at either step get the missing note
--    and card once.

-- One field for each fact John must supply or check.
create or replace function studio_private.robin_missing_fields(p_missing jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  item jsonb;
  raw_label text;
  part text;
  label text;
  fields jsonb := '[]'::jsonb;
  labels text[] := array[]::text[];
  field_count integer := 0;
begin
  if p_missing is null or jsonb_typeof(p_missing) <> 'array' then return fields; end if;
  for item in select value from jsonb_array_elements(p_missing) loop
    exit when field_count >= 5;
    if jsonb_typeof(item) = 'object' then
      raw_label := coalesce(item ->> 'verify', '');
    elsif jsonb_typeof(item) = 'string' then
      raw_label := item #>> '{}';
    else
      continue;
    end if;
    raw_label := btrim(regexp_replace(regexp_replace(raw_label, '[[:cntrl:]]+', ' ', 'g'), '\s+', ' ', 'g'));
    if raw_label = '' then continue; end if;
    -- One missing item can hold several facts in one paragraph. Split it on
    -- semicolons so each fact gets its own short field.
    for part in select btrim(t.piece) from regexp_split_to_table(raw_label, ';') as t(piece) loop
      exit when field_count >= 5;
      if part = '' then continue; end if;
      -- Keep the fact itself as the field label: drop the reason that follows
      -- it, such as "— holds project setup" or "(holds up record creation)".
      label := regexp_replace(part, '\s+(?:—|–|-)\s+(?:holds?|blocks?)\M.*$', '', 'i');
      label := regexp_replace(label, '\s*\([^()]*\)\s*\.?$', '', '');
      label := btrim(regexp_replace(label, '[.;:,]+$', ''));
      if label = '' then label := left(part, 120); end if;
      label := btrim(left(label, 120));
      if label = '' or label = any(labels) then continue; end if;
      field_count := field_count + 1;
      labels := array_append(labels, label);
      fields := fields || jsonb_build_array(jsonb_build_object(
        'key', 'fact_' || field_count, 'label', label, 'required', true, 'multiline', false
      ));
    end loop;
  end loop;
  return fields;
end;
$$;
revoke all on function studio_private.robin_missing_fields(jsonb) from public, anon, authenticated, service_role;

-- Stage a question card for any chat task with missing facts or checks. When
-- p_message is given (Michael's own delivered note), the card sits on that
-- note; when it is null, a new Robin note is created for the card. Returns the
-- message id, or null when nothing was staged.
create or replace function studio_private.stage_chat_task_question(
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
  if jsonb_array_length(fields) = 0 then
    fields := studio_private.robin_missing_fields(source.draft_sections -> 'assumptions');
  end if;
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

-- Stage a draft decision card for a finished chat task. The card shows the
-- live task draft, so Edit draft and Approve work through the normal chat
-- action paths. One note is kept for each answered round.
create function studio_private.stage_chat_task_draft(p_task uuid, p_body text)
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
     or source.status <> 'review' or source.project_id is not null
     or source.agent = 'michael' then
    return null;
  end if;
  if coalesce(btrim(source.draft_sections ->> 'draft'), '') = '' then return null; end if;
  if exists (select 1 from public.studio_outbox o where o.task_id = source.id) then return null; end if;
  if exists (select 1 from public.studio_task_questions q where q.task_id = source.id and q.status = 'waiting') then
    return null;
  end if;
  if exists (select 1 from public.studio_handoffs h where h.source_task_id = source.id and h.status in ('queued', 'accepted')) then
    return null;
  end if;
  if jsonb_typeof(source.draft_sections -> 'missing') = 'array'
     and jsonb_array_length(source.draft_sections -> 'missing') > 0 then
    return null;
  end if;
  if jsonb_typeof(source.draft_sections -> 'assumptions') = 'array'
     and jsonb_array_length(source.draft_sections -> 'assumptions') > 0 then
    return null;
  end if;
  if coalesce((source.draft_sections ->> 'heldForVerification')::boolean, false) then return null; end if;

  if source.resume_question_id is not null then
    select q.id into round_question from public.studio_task_questions q
      where q.id = source.resume_question_id and q.task_id = source.id and q.status = 'answered';
    if round_question is null then return null; end if;
  end if;
  if exists (select 1 from public.studio_chat_task_outcomes oc
    where oc.task_id = source.id and oc.question_id is not distinct from round_question) then
    return null;
  end if;
  if exists (select 1 from public.studio_robin_chat_actions a
    where a.task_id = source.id and a.state in ('open', 'later')) then
    return null;
  end if;

  reply_text := substr(source.source_ref, 6);
  if reply_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select m.owner_user_id into owner from public.studio_chat_messages m where m.id = reply_text::uuid;
    if owner is null then
      select r.owner_id into owner from public.studio_robin_chat_requests r where r.reply_id = reply_text::uuid;
    end if;
  end if;
  if owner is null then owner := source.created_by; end if;
  if owner is null or not exists (
    select 1 from public.studio_members m where m.user_id = owner and m.role = 'owner' and m.enabled
  ) then return null; end if;

  clean_body := studio_private.clean_chat_note(p_body);
  if clean_body = '' then
    clean_body := btrim(concat_ws(E'\n\n',
      nullif(studio_private.clean_chat_note(source.draft_sections ->> 'summary'), ''),
      nullif(studio_private.clean_chat_note(source.draft_sections ->> 'nextAction'), '')
    ));
  end if;
  if clean_body = '' then
    clean_body := left('Your draft for "' || btrim(source.title) || '" is ready to check.', 4000);
  end if;

  insert into public.studio_chat_messages (author, body, state, attachments, needs_input)
  values ('michael', left(clean_body, 4000), 'sent', '[]'::jsonb, true)
  returning id into message_id;

  insert into public.studio_robin_chat_actions (reply_id, owner_id, task_id, choices, state)
  values (message_id, owner, source.id, '[]'::jsonb, 'open')
  on conflict (reply_id) do nothing;
  if not found then
    delete from public.studio_chat_messages m where m.id = message_id;
    return null;
  end if;

  insert into public.studio_chat_task_outcomes (task_id, question_id, message_id)
  values (source.id, round_question, message_id)
  on conflict do nothing;
  if not found then
    delete from public.studio_chat_messages m where m.id = message_id;
    return null;
  end if;
  return message_id;
end;
$$;
revoke all on function studio_private.stage_chat_task_draft(uuid, text) from public, anon, authenticated;
grant execute on function studio_private.stage_chat_task_draft(uuid, text) to service_role;

create function public.studio_stage_chat_task_draft(p_task uuid, p_body text)
returns uuid language sql security invoker set search_path = '' as $$
  select studio_private.stage_chat_task_draft(p_task, p_body)
$$;
revoke all on function public.studio_stage_chat_task_draft(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.studio_stage_chat_task_draft(uuid, text) to service_role;

-- One-time backfill: chat tasks held for checks, with no waiting question and
-- no card, get their question card now.
do $$
declare
  candidate record;
begin
  for candidate in
    select t.id, t.resume_question_id
    from public.studio_tasks t
    where t.source_ref like 'chat:%'
      and t.status = 'review'
      and t.project_id is null
      and not exists (select 1 from public.studio_outbox o where o.task_id = t.id)
      and not exists (select 1 from public.studio_task_questions q where q.task_id = t.id and q.status = 'waiting')
      and not exists (select 1 from public.studio_handoffs h where h.source_task_id = t.id and h.status in ('queued', 'accepted'))
      and not exists (
        select 1 from public.studio_robin_chat_requests r
        where r.task_id = t.id and r.kind = 'question' and r.state in ('open', 'later')
      )
      and (
        (jsonb_typeof(t.draft_sections -> 'missing') = 'array'
          and jsonb_array_length(t.draft_sections -> 'missing') > 0)
        or (jsonb_typeof(t.draft_sections -> 'assumptions') = 'array'
          and jsonb_array_length(t.draft_sections -> 'assumptions') > 0)
      )
    order by t.created_at
  loop
    perform studio_private.stage_chat_task_question(candidate.id, null, null, null);
  end loop;
end
$$;

-- One-time backfill: chat tasks with a ready draft and no decision card in the
-- chat get their draft card now.
do $$
declare
  candidate record;
begin
  for candidate in
    select t.id
    from public.studio_tasks t
    where t.source_ref like 'chat:%'
      and t.status = 'review'
      and t.project_id is null
      and t.agent <> 'michael'
      and coalesce(btrim(t.draft_sections ->> 'draft'), '') <> ''
      and coalesce((t.draft_sections ->> 'heldForVerification')::boolean, false) = false
      and coalesce(jsonb_array_length(case when jsonb_typeof(t.draft_sections -> 'missing') = 'array'
        then t.draft_sections -> 'missing' else '[]'::jsonb end), 0) = 0
      and coalesce(jsonb_array_length(case when jsonb_typeof(t.draft_sections -> 'assumptions') = 'array'
        then t.draft_sections -> 'assumptions' else '[]'::jsonb end), 0) = 0
      and not exists (select 1 from public.studio_outbox o where o.task_id = t.id)
      and not exists (select 1 from public.studio_task_questions q where q.task_id = t.id and q.status = 'waiting')
      and not exists (select 1 from public.studio_handoffs h where h.source_task_id = t.id and h.status in ('queued', 'accepted'))
      and not exists (select 1 from public.studio_robin_chat_actions a where a.task_id = t.id and a.state in ('open', 'later'))
    order by t.created_at
  loop
    perform studio_private.stage_chat_task_draft(candidate.id, null);
  end loop;
end
$$;

notify pgrst, 'reload schema';
