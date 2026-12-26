-- A chat task continued after an answer that now needs nothing more from John
-- posts its outcome in the chat, not only on the task. One outcome is kept
-- for each answered round: the pair (task, answered question) is recorded so
-- a worker retry cannot post the same outcome twice.
--
-- The note needs no reply, so needs_input stays false. Nothing is posted while
-- a fact, an assumption, a held draft or a customer draft still needs review.

create table public.studio_chat_task_outcomes (
  task_id uuid not null references public.studio_tasks(id) on delete cascade,
  question_id uuid not null references public.studio_task_questions(id) on delete cascade,
  message_id uuid not null references public.studio_chat_messages(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (task_id, question_id)
);
create index studio_chat_task_outcomes_message on public.studio_chat_task_outcomes (message_id);
alter table public.studio_chat_task_outcomes enable row level security;
revoke all on table public.studio_chat_task_outcomes from public, anon, authenticated;

create function studio_private.stage_chat_task_outcome(p_task uuid, p_body text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  source public.studio_tasks%rowtype;
  clean_body text;
  round_question uuid;
  message_id uuid;
begin
  if p_task is null then return null; end if;
  select * into source from public.studio_tasks where id = p_task;
  if not found or source.source_ref is null or source.source_ref not like 'chat:%'
     or source.status <> 'review' or source.project_id is not null
     or source.resume_question_id is null then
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

  -- The answered question names the continued round; it must belong to this task.
  select q.id into round_question from public.studio_task_questions q
    where q.id = source.resume_question_id and q.task_id = source.id and q.status = 'answered';
  if round_question is null then return null; end if;
  if exists (select 1 from public.studio_chat_task_outcomes oc
    where oc.task_id = source.id and oc.question_id = round_question) then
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
  on conflict (task_id, question_id) do nothing;
  if not found then
    delete from public.studio_chat_messages m where m.id = message_id;
    return null;
  end if;
  return message_id;
end;
$$;
revoke all on function studio_private.stage_chat_task_outcome(uuid, text) from public, anon, authenticated;
grant execute on function studio_private.stage_chat_task_outcome(uuid, text) to service_role;

create function public.studio_stage_chat_task_outcome(p_task uuid, p_body text)
returns uuid language sql security invoker set search_path = '' as $$
  select studio_private.stage_chat_task_outcome(p_task, p_body)
$$;
revoke all on function public.studio_stage_chat_task_outcome(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.studio_stage_chat_task_outcome(uuid, text) to service_role;

-- One-time backfill: continued chat tasks already sitting in review with
-- nothing left to ask get their outcome note in the chat now.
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
      and t.resume_question_id is not null
      and coalesce((t.draft_sections ->> 'heldForVerification')::boolean, false) = false
      and coalesce(jsonb_array_length(case when jsonb_typeof(t.draft_sections -> 'missing') = 'array'
        then t.draft_sections -> 'missing' else '[]'::jsonb end), 0) = 0
      and coalesce(jsonb_array_length(case when jsonb_typeof(t.draft_sections -> 'assumptions') = 'array'
        then t.draft_sections -> 'assumptions' else '[]'::jsonb end), 0) = 0
      and (t.agent = 'michael' or coalesce(btrim(t.draft_sections ->> 'draft'), '') = '')
      and not exists (select 1 from public.studio_outbox o where o.task_id = t.id)
      and not exists (select 1 from public.studio_task_questions q where q.task_id = t.id and q.status = 'waiting')
      and not exists (select 1 from public.studio_handoffs h where h.source_task_id = t.id and h.status in ('queued', 'accepted'))
      and not exists (select 1 from public.studio_chat_task_outcomes oc where oc.task_id = t.id and oc.question_id = t.resume_question_id)
    order by t.created_at
  loop
    perform studio_private.stage_chat_task_outcome(candidate.id, null);
  end loop;
end
$$;

notify pgrst, 'reload schema';
