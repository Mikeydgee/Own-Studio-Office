-- A chat task that ends because its agent needs more details hands the ask to
-- Michael, whose note reaches the chat as plain text. Turn that note into a
-- question card: one field for each missing fact, and Save and submit sends
-- the answers back to resume the asking task.
--
-- 1. studio_answer_and_continue_task may also resume a closed chat task.
--    It closes the handoff relay that asked the question so the continued task
--    can hand off again when another agent owns the next step.
-- 2. studio_stage_handoff_question creates the waiting task question on the
--    source chat task and the question card on the delivered chat message.
-- 3. Existing delivered handoff notes get the same card once.

create or replace function public.studio_answer_and_continue_task(task uuid, question uuid, answer text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  target public.studio_tasks%rowtype;
  continue_closed_chat boolean := false;
begin
  if studio_private.project_staff(true) is distinct from true then return false; end if;
  -- Lock in the same order as the original answer function.
  perform 1 from public.studio_task_questions q
  where q.id = $2 and q.task_id = $1 and q.status = 'waiting' for update;
  if not found then return false; end if;
  select * into target from public.studio_tasks t where t.id = $1 for update;
  -- A chat task may have closed after it handed the question to Michael. The
  -- answer reopens that task; other closed tasks still need a manual reopen.
  if found and target.status = 'done' and coalesce(target.source_ref, '') like 'chat:%' then
    continue_closed_chat := true;
  end if;
  -- Project proposals use a separate reviewed extraction path. Existing mail
  -- demands manual reconciliation rather than a new draft or silent resend.
  if not found or target.project_id is not null
     or exists (select 1 from public.studio_outbox o where o.task_id = $1)
     or not (target.status = 'review' or continue_closed_chat) then
    return false;
  end if;
  if studio_private.answer_task_question($2, $3) is distinct from true then return false; end if;
  if continue_closed_chat then
    -- Close the handoff relay that asked the question so the continued task
    -- can hand off again when another agent owns the next step.
    update public.studio_tasks relay
      set status = 'done', closed_at = coalesce(relay.closed_at, now()), claim_token = null
      from public.studio_handoffs h
     where h.source_task_id = $1 and h.task_id = relay.id
       and relay.agent = 'michael' and relay.source_ref = 'handoff'
       and relay.status in ('review', 'queued', 'failed');
    update public.studio_handoffs h
      set status = 'completed', accepted_at = coalesce(h.accepted_at, now()),
          completed_at = coalesce(h.completed_at, now())
     where h.source_task_id = $1 and h.status in ('queued', 'accepted');
  end if;
  update public.studio_tasks
  set status = 'queued', resume_question_id = $2, attempts = 0,
      result = null, draft_sections = null, claim_token = null, claimed_at = null,
      not_before = null, defer_reason = null, closed_at = null, closed_by = null
  where id = $1;
  if not found then raise exception 'The answered task could not be queued'; end if;
  return true;
end;
$$;
revoke all on function public.studio_answer_and_continue_task(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.studio_answer_and_continue_task(uuid, uuid, text) to authenticated;

create function studio_private.stage_handoff_question(p_task uuid, p_message uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  relay public.studio_tasks%rowtype;
  message_row public.studio_chat_messages%rowtype;
  link public.studio_handoffs%rowtype;
  source public.studio_tasks%rowtype;
  missing jsonb;
  item jsonb;
  raw_label text;
  label text;
  fields jsonb := '[]'::jsonb;
  labels text[] := array[]::text[];
  field_count integer := 0;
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
  missing := source.draft_sections -> 'missing';
  if missing is null or jsonb_typeof(missing) <> 'array' or jsonb_array_length(missing) = 0 then
    missing := relay.draft_sections -> 'missing';
  end if;
  if missing is null or jsonb_typeof(missing) <> 'array' or jsonb_array_length(missing) = 0 then return false; end if;

  for item in select value from jsonb_array_elements(missing) loop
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
  if field_count = 0 then return false; end if;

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

create function public.studio_stage_handoff_question(p_task uuid, p_message uuid)
returns boolean language sql security invoker set search_path = '' as $$
  select studio_private.stage_handoff_question(p_task, p_message)
$$;
revoke all on function public.studio_stage_handoff_question(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.studio_stage_handoff_question(uuid, uuid) to service_role;

-- One-time backfill: delivered handoff notes for a chat task that still needs
-- facts get their question card now. The staging function skips any note that
-- already has a card or a waiting question.
do $$
declare
  candidate record;
begin
  for candidate in
    select distinct m.id as message_id, m.task_id
    from public.studio_chat_messages m
    join public.studio_tasks relay on relay.id = m.task_id
    join public.studio_handoffs h on h.task_id = relay.id
    join public.studio_tasks source_task on source_task.id = h.source_task_id
    where m.author = 'michael' and m.state = 'sent' and m.needs_input
      and relay.agent = 'michael' and relay.source_ref = 'handoff'
      and relay.status in ('review', 'done')
      and h.status in ('accepted', 'completed')
      and source_task.source_ref like 'chat:%'
      and source_task.status in ('review', 'done')
      and source_task.project_id is null
      and not exists (select 1 from public.studio_robin_chat_requests r where r.reply_id = m.id)
      and not exists (select 1 from public.studio_outbox o where o.task_id = source_task.id)
    order by m.id
  loop
    perform studio_private.stage_handoff_question(candidate.task_id, candidate.message_id);
  end loop;
end
$$;

notify pgrst, 'reload schema';
