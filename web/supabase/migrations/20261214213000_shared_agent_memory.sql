-- All desk agents share one memory. Each fact records who saved it and what it
-- applies to, so a customer fact is not used for another customer and an
-- approval is not mistaken for a general rule.
alter table public.studio_agent_memory
  add column if not exists agent text not null default 'michael'
    check (agent in ('michael', 'pam', 'meredith', 'oscar', 'nick', 'iris', 'angela')),
  add column if not exists area text not null default 'general'
    check (area in ('general', 'customer', 'document', 'process', 'automation')),
  add column if not exists subject text
    check (subject is null or char_length(btrim(subject)) between 1 and 160),
  add column if not exists subject_id uuid,
  add column if not exists approval text not null default 'none'
    check (approval in ('none', 'pending', 'approved', 'declined')),
  add column if not exists source text not null default 'chat'
    check (source in ('chat', 'task', 'handoff', 'document', 'approval', 'manual')),
  add column if not exists source_id uuid;

create index if not exists studio_agent_memory_context
  on public.studio_agent_memory (area, created_at desc)
  where kind = 'fact';

create index if not exists studio_agent_memory_subject
  on public.studio_agent_memory (subject_id, created_at desc)
  where kind = 'fact' and subject_id is not null;
