-- One chat message makes one task, even when two presses arrive together.
-- A hand task or an inbound event keeps its own source ref, so the index is
-- limited to chat refs.
create unique index if not exists studio_tasks_chat_once
  on public.studio_tasks (source_ref)
  where source_ref like 'chat:%';
