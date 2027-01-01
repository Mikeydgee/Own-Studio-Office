-- One stable Mem0 owner scope for the desk. The row is written once, so a chat
-- from another owner cannot move shared memory to a different Mem0 user. The
-- seed keeps the owner whose chat already holds the existing facts.
create table public.studio_memory_scope (
  singleton boolean primary key default true check (singleton),
  owner_user_id uuid not null,
  created_at timestamptz not null default now()
);

alter table public.studio_memory_scope enable row level security;
revoke all on public.studio_memory_scope from public, anon, authenticated, service_role;
grant select, insert on public.studio_memory_scope to service_role;

insert into public.studio_memory_scope (singleton, owner_user_id)
select true, candidate.owner_user_id
from (
  select coalesce(
    (select m.owner_user_id
       from public.studio_chat_messages m
      where m.author = 'owner' and m.owner_user_id is not null
      order by m.created_at desc, m.id desc
      limit 1),
    (select s.user_id
       from public.studio_members s
      where s.role = 'owner' and s.enabled
      order by s.user_id
      limit 1)
  ) as owner_user_id
) candidate
where candidate.owner_user_id is not null
on conflict (singleton) do nothing;
