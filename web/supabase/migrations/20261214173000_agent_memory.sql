-- What Michael keeps between chats: facts John has given, and questions that
-- still wait for an answer. A fact is stored once; an open question is stored
-- once and is closed when John answers it.

create table public.studio_agent_memory (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('fact', 'question')),
  body text not null check (char_length(btrim(body)) between 3 and 500),
  source_message_id uuid references public.studio_chat_messages(id) on delete set null,
  answered_at timestamptz,
  created_at timestamptz not null default now()
);

create unique index studio_agent_memory_fact_once
  on public.studio_agent_memory (lower(btrim(body))) where kind = 'fact';
create unique index studio_agent_memory_question_once
  on public.studio_agent_memory (lower(btrim(body))) where kind = 'question' and answered_at is null;
create index studio_agent_memory_recent on public.studio_agent_memory (created_at desc, id desc);

alter table public.studio_agent_memory enable row level security;
revoke all on public.studio_agent_memory from public, anon, authenticated;
grant select on public.studio_agent_memory to authenticated;
grant all on public.studio_agent_memory to service_role;

create policy studio_agent_memory_owner on public.studio_agent_memory for select to authenticated using (
  (select auth.jwt() ->> 'aal') = 'aal2'
  and exists (
    select 1 from public.studio_members m
    where m.user_id = (select auth.uid()) and m.enabled and m.role = 'owner'
  )
);

-- A refused model call costs nothing. Give its reserved tokens back, so a run
-- of failures cannot use up the monthly cap.
create function public.studio_release_usage(reservation uuid)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  delete from public.studio_usage where id = reservation and input_tokens is null;
  return found;
end;
$$;

revoke all on function public.studio_release_usage(uuid) from public, anon, authenticated;
grant execute on function public.studio_release_usage(uuid) to service_role;
