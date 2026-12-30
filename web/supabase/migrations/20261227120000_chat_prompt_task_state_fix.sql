-- Fix the stale chat answer for the 30 Clumber Court task. The task already has
-- the confirmed client, address and scope, so the reply must not ask for them
-- again and must offer the next step: create the project record from the facts.
-- Also close the stale chat memory question and the old choices card, so Robin
-- does not repeat the same false "needs input" message.

update public.studio_agent_memory
set answered_at = now()
where kind = 'question' and answered_at is null and agent = 'michael'
  and body = 'Who is the client for 30 Clumber Court, The Park Estate, and what type and scope of project is it?';

update public.studio_chat_messages
set body = 'John, nothing is blocking the 30 Clumber Court task now. Holly has the client, project type and scope from your earlier answers, so the project record can be created from the confirmed facts. Use the Create project record button below, or open the task to check them.',
    updated_at = now()
where id = '6390d64d-8491-449c-a64e-8ab0c21013fd'
  and author = 'michael'
  and exists (
    select 1 from public.studio_tasks t
    where t.id = 'a48de305-f0f2-4838-b7b7-bfd369f326cc'
      and t.project_id is null
      and jsonb_array_length(t.confirmed_facts) > 0
  );

-- Give that reply the same next-step card as the earlier outcome note.
insert into public.studio_robin_chat_requests
  (reply_id, owner_id, kind, agent, title, detail, lane, fields, state, resolution, task_id, question_id, client_id, project_id)
select
  '6390d64d-8491-449c-a64e-8ab0c21013fd', t.created_by, 'next', null,
  left(btrim(t.title), 160), null, null, '[]'::jsonb, 'done', null,
  t.id, null, null, null
from public.studio_tasks t
where t.id = 'a48de305-f0f2-4838-b7b7-bfd369f326cc'
  and t.project_id is null
  and jsonb_array_length(t.confirmed_facts) > 0
on conflict (reply_id) do nothing;

-- The old options card served its purpose; close it so it cannot be pressed again.
update public.studio_robin_chat_actions
set state = 'done', resolution = 'Question answered in chat.', updated_at = now()
where reply_id = '35bebde6-b370-4659-adaf-17968729e0c9' and state = 'open';

notify pgrst, 'reload schema';
