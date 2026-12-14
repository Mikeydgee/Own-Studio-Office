-- The journal records which facts reached Mem0. A fact with no mem0_id is
-- still shown to Michael and is retried on a later reply.
alter table public.studio_agent_memory add column if not exists mem0_id text;

create index if not exists studio_agent_memory_pending
  on public.studio_agent_memory (created_at)
  where kind = 'fact' and mem0_id is null;
