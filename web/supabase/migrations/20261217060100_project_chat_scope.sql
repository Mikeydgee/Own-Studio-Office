-- Link a reply to its exact owner request and to an optional explicitly chosen project.
-- Existing owner-only RLS and server-only chat writes stay unchanged.
alter table public.studio_chat_messages
  add column reply_to_owner_id uuid references public.studio_chat_messages(id) on delete set null,
  add column studio_project_id uuid references public.studio_projects(id),
  add constraint studio_chat_reply_author check (reply_to_owner_id is null or author = 'michael');
create index studio_chat_reply_to_owner on public.studio_chat_messages (reply_to_owner_id)
  where reply_to_owner_id is not null;
create index studio_chat_project_scope on public.studio_chat_messages (studio_project_id)
  where studio_project_id is not null;
