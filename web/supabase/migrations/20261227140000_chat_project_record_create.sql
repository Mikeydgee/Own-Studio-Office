-- A next-step card can now create the project record from the task's confirmed
-- facts. After it does, the card stores the new project id so it can show an
-- Open project link. Allow project_id on a next-step request row.

alter table public.studio_robin_chat_requests drop constraint studio_robin_chat_requests_kind;
alter table public.studio_robin_chat_requests add constraint studio_robin_chat_requests_kind
  check (
    (kind = 'task' and agent is not null and question_id is null and client_id is null and project_id is null)
    or (kind = 'question' and agent is not null and question_id is not null and task_id is not null
      and lane is null and client_id is null and project_id is null)
    or (kind = 'intake' and agent is null and lane is null and task_id is null and question_id is null
      and detail is null)
    or (kind = 'next' and agent is null and lane is null and task_id is not null and question_id is null
      and client_id is null and detail is null and fields = '[]'::jsonb)
  );

notify pgrst, 'reload schema';
