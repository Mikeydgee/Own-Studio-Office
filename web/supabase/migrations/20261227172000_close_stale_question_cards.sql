-- Close question cards whose question is already answered, then stage a fresh
-- question card for any held or missing-fact chat task that has no open card.
-- Earlier cards could stay open after a plain answer and hide the new checks.

update public.studio_robin_chat_requests r
set state = 'done',
    resolution = 'Answered in the chat.',
    updated_at = now()
from public.studio_task_questions q
where r.kind = 'question' and r.question_id = q.id
  and r.state in ('open', 'later')
  and q.status in ('answered', 'closed');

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

notify pgrst, 'reload schema';
