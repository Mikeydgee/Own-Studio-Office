-- An internal agent message for the owner goes to the chat with Michael as a
-- direct message, not to an email draft. A chat message can need the owner's
-- input, link back to the task it came from, and be marked read when he sees it.

alter table public.studio_chat_messages
  add column task_id uuid references public.studio_tasks(id) on delete set null,
  add column needs_input boolean not null default false,
  add column owner_read_at timestamptz,
  add constraint studio_chat_messages_needs_input_michael check (not needs_input or author = 'michael');

-- One delivery per task. A worker retry cannot send the same message twice.
create unique index studio_chat_messages_task_once on public.studio_chat_messages (task_id)
  where task_id is not null;

-- The chat button reads only the important messages that are still unread.
create index studio_chat_messages_needs_input on public.studio_chat_messages (created_at desc)
  where author = 'michael' and needs_input and owner_read_at is null;
