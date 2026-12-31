-- Record which Robin Banks reply closed a memory question. When John undoes
-- that reply, the question opens again and anything the reply added to memory
-- is removed.

alter table public.studio_agent_memory
  add column if not exists answered_by_message_id uuid
    references public.studio_chat_messages(id) on delete set null;

create index if not exists studio_agent_memory_answered_by
  on public.studio_agent_memory (answered_by_message_id)
  where answered_by_message_id is not null;

comment on column public.studio_agent_memory.answered_by_message_id is
  'The Robin Banks reply that marked this question answered; cleared when John undoes that reply.';
