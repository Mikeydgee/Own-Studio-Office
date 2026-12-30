-- The confirmed facts from John's card answers are kept on the task, one fact
-- for each card field. A later answer for the same field label replaces the
-- earlier value. The new-project form reads them so John does not copy the
-- address, the client and the scope by hand from the task.
--
-- 1. studio_tasks.confirmed_facts holds the facts as a JSON array of
--    { label, value, question_id, confirmed_at }, oldest first, at most 40.
-- 2. answer_task_question keeps the facts when it stores a waiting answer.
--    A card answer is stored as "Label: value" lines, one block per field, so
--    the facts are read back with the card's own field labels. The plain
--    single answer box has no fact label and adds no fact.
-- 3. Existing answered cards are backfilled once.
-- 4. Signed-in members may insert the location and description they see on
--    the new-project form (both were already editable on the project page).

alter table public.studio_tasks
  add column confirmed_facts jsonb not null default '[]'::jsonb;
alter table public.studio_tasks
  add constraint studio_tasks_confirmed_facts_array check (jsonb_typeof(confirmed_facts) = 'array');

grant insert (location, description) on public.studio_projects to authenticated;

-- Read the answer text of one question card back into facts. The card answer
-- has one "Label: value" block per field, joined by line breaks; a value may
-- run over more than one line until the next field label starts a line.
create function studio_private.answer_card_facts(p_fields jsonb, p_answer text)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  field_count integer;
  item jsonb;
  field_label text;
  entry record;
  current_label text;
  current_value text := '';
  fact_value text;
  facts jsonb := '[]'::jsonb;
begin
  if p_fields is null or jsonb_typeof(p_fields) <> 'array' or p_answer is null then return facts; end if;
  field_count := jsonb_array_length(p_fields);
  -- The plain single answer box has no fact label of its own.
  if field_count = 0 or (field_count = 1 and coalesce(p_fields -> 0 ->> 'key', '') = 'answer') then
    return facts;
  end if;
  for entry in select regexp_split_to_table(replace(p_answer, E'\r\n', E'\n'), E'\n') as line loop
    field_label := null;
    for item in select value from jsonb_array_elements(p_fields) loop
      if jsonb_typeof(item) = 'object' and jsonb_typeof(item -> 'label') = 'string' then
        field_label := btrim(item ->> 'label');
        if field_label <> '' and left(entry.line, char_length(field_label) + 2) = field_label || ': ' then
          exit;
        end if;
      end if;
      field_label := null;
    end loop;
    if field_label is not null then
      if current_label is not null then
        fact_value := btrim(current_value);
        if fact_value <> '' then
          facts := facts || jsonb_build_array(jsonb_build_object(
            'label', left(current_label, 120), 'value', left(fact_value, 2000)
          ));
        end if;
      end if;
      current_label := field_label;
      current_value := substr(entry.line, char_length(field_label) + 3);
    elsif current_label is not null then
      current_value := current_value || E'\n' || entry.line;
    end if;
  end loop;
  if current_label is not null then
    fact_value := btrim(current_value);
    if fact_value <> '' then
      facts := facts || jsonb_build_array(jsonb_build_object(
        'label', left(current_label, 120), 'value', left(fact_value, 2000)
      ));
    end if;
  end if;
  return facts;
end;
$$;
revoke all on function studio_private.answer_card_facts(jsonb, text) from public, anon, authenticated, service_role;

-- Add new facts to a task, newest last. A later answer for the same label
-- replaces the earlier value; the list keeps the latest 40 facts.
create function studio_private.merge_confirmed_facts(
  p_existing jsonb, p_question uuid, p_confirmed_at timestamptz, p_facts jsonb
) returns jsonb language plpgsql stable set search_path = '' as $$
declare
  kept jsonb := '[]'::jsonb;
  deduped jsonb;
  item jsonb;
  label text;
  value_text text;
begin
  if p_existing is not null and jsonb_typeof(p_existing) = 'array' then
    for item in select value from jsonb_array_elements(p_existing) loop
      if jsonb_typeof(item) = 'object' and jsonb_typeof(item -> 'label') = 'string'
         and jsonb_typeof(item -> 'value') = 'string' and btrim(item ->> 'label') <> '' then
        kept := kept || jsonb_build_array(item);
      end if;
    end loop;
  end if;
  if p_facts is not null and jsonb_typeof(p_facts) = 'array' then
    for item in select value from jsonb_array_elements(p_facts) loop
      if jsonb_typeof(item) is distinct from 'object' or jsonb_typeof(item -> 'label') is distinct from 'string'
         or jsonb_typeof(item -> 'value') is distinct from 'string' then continue; end if;
      label := btrim(left(regexp_replace(item ->> 'label', '[[:cntrl:]]+', ' ', 'g'), 120));
      value_text := btrim(left(replace(item ->> 'value', E'\r\n', E'\n'), 2000));
      if label = '' or value_text = '' then continue; end if;
      kept := kept || jsonb_build_array(jsonb_build_object(
        'label', label, 'value', value_text,
        'question_id', p_question, 'confirmed_at', p_confirmed_at
      ));
    end loop;
  end if;
  select coalesce(jsonb_agg(value order by ord), '[]'::jsonb) into deduped
  from (
    select distinct on (lower(value ->> 'label')) value, ord
    from jsonb_array_elements(kept) with ordinality as t(value, ord)
    order by lower(value ->> 'label'), ord desc
  ) latest;
  if jsonb_array_length(deduped) > 40 then
    select coalesce(jsonb_agg(value order by ord), '[]'::jsonb) into deduped
    from jsonb_array_elements(deduped) with ordinality as t(value, ord)
    where ord > jsonb_array_length(deduped) - 40;
  end if;
  return deduped;
end;
$$;
revoke all on function studio_private.merge_confirmed_facts(jsonb, uuid, timestamptz, jsonb) from public, anon, authenticated, service_role;

-- Store a waiting answer as before, and keep the card's facts on the task.
create or replace function studio_private.answer_task_question(target uuid, answer text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  current_question public.studio_task_questions;
  current_task public.studio_tasks;
  clean text := btrim(answer);
  answered_time timestamptz := now();
  card_fields jsonb;
  new_facts jsonb;
begin
  if studio_private.project_staff(true) is distinct from true then return false; end if;
  if clean is null or char_length(clean) not between 1 and 4000 then return false; end if;

  select * into current_question from public.studio_task_questions where id = target for update;
  if not found or current_question.status <> 'waiting' then return false; end if;
  select * into current_task from public.studio_tasks where id = current_question.task_id for update;
  if not found then return false; end if;

  update public.studio_task_questions
  set status = 'answered', answer = clean, answered_by = (select auth.uid()), answered_at = answered_time
  where id = target;

  -- The answer to a question card is kept on the task as one confirmed fact
  -- for each field, so the project record can use it without being retyped.
  select r.fields into card_fields from public.studio_robin_chat_requests r
  where r.question_id = target and r.kind = 'question'
  order by r.created_at desc limit 1;
  if card_fields is not null then
    new_facts := studio_private.answer_card_facts(card_fields, clean);
    if jsonb_array_length(new_facts) > 0 then
      update public.studio_tasks
      set confirmed_facts = studio_private.merge_confirmed_facts(confirmed_facts, target, answered_time, new_facts)
      where id = current_task.id;
    end if;
  end if;

  -- The answer returns the task to the asking desk. A failed task becomes
  -- review so the desk can continue; the task was already put in review when
  -- the question was raised.
  if current_task.status = 'failed' then
    update public.studio_tasks set status = 'review' where id = current_task.id;
  end if;

  insert into public.studio_events (task_id, actor, action, detail)
  values (current_task.id, (select auth.uid()), 'Answer from Michael', left(clean, 500));
  return true;
end;
$$;

-- One-time backfill: answered question cards saved before this migration keep
-- their facts on the task now.
do $$
declare
  candidate record;
  facts jsonb;
begin
  for candidate in
    select q.id as question_id, q.task_id, q.answer, q.answered_at,
      (select r.fields from public.studio_robin_chat_requests r
        where r.question_id = q.id and r.kind = 'question'
        order by r.created_at desc limit 1) as card_fields
    from public.studio_task_questions q
    where q.status = 'answered' and q.answer is not null
    order by q.answered_at nulls first, q.asked_at
  loop
    if candidate.card_fields is null then continue; end if;
    facts := studio_private.answer_card_facts(candidate.card_fields, candidate.answer);
    if jsonb_array_length(facts) = 0 then continue; end if;
    update public.studio_tasks t
      set confirmed_facts = studio_private.merge_confirmed_facts(t.confirmed_facts, candidate.question_id,
        coalesce(candidate.answered_at, now()), facts)
      where t.id = candidate.task_id;
  end loop;
end
$$;

notify pgrst, 'reload schema';
