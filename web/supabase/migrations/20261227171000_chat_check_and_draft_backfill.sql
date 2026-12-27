-- One-time backfill for the check and draft cards in the chat.
--
-- 1. Chat tasks held for checks or missing facts, with no waiting question and
--    no card, get their question card now.
-- 2. Chat tasks with a ready draft and no decision card in the chat get their
--    draft card now.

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
