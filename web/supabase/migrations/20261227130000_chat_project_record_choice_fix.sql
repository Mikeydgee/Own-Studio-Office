-- The 14:54 reply said to use the Create project record button below, but the
-- reply had no card. Add the next-step card for the 30 Clumber Court task and
-- close the options card that offered the choice, so it cannot be pressed again.

update public.studio_chat_messages
set body = 'John, the facts already confirmed on the task "Set up the project 30 Clumber Court, The Park Estate" are enough to create the project record. Use the Create project record button below, or open the task to check them.',
    updated_at = now()
where id = '27d1ddf4-b6b8-41a8-b6b8-18f5f1285fdd'
  and author = 'michael'
  and exists (
    select 1 from public.studio_tasks t
    where t.id = 'a48de305-f0f2-4838-b7b7-bfd369f326cc'
      and t.status = 'review'
      and t.project_id is null
      and jsonb_array_length(t.confirmed_facts) > 0
  );

insert into public.studio_robin_chat_requests
  (reply_id, owner_id, kind, agent, title, detail, lane, fields, state, resolution, task_id, question_id, client_id, project_id)
select
  '27d1ddf4-b6b8-41a8-b6b8-18f5f1285fdd', t.created_by, 'next', null,
  left(btrim(t.title), 160), null, null, '[]'::jsonb, 'open', null,
  t.id, null, null, null
from public.studio_tasks t
where t.id = 'a48de305-f0f2-4838-b7b7-bfd369f326cc'
  and t.status = 'review'
  and t.project_id is null
  and jsonb_array_length(t.confirmed_facts) > 0
on conflict (reply_id) do nothing;

update public.studio_robin_chat_actions
set state = 'done', resolution = 'Choice sent.', updated_at = now()
where reply_id = 'ff341d75-8a3a-42df-bb38-a1a035452b29' and state = 'open';

notify pgrst, 'reload schema';
