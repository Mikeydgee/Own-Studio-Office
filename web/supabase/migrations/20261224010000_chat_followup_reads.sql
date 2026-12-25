-- Remember which live Robin Banks follow-ups John has seen, so a new review,
-- approval or due promise raises the chat button alert until he opens the chat.
-- The app reads and writes this table only with the service role.

create table public.studio_chat_followup_reads (
  follow_up_id text primary key
    check (char_length(follow_up_id) between 1 and 160),
  read_at timestamptz not null default now()
);

alter table public.studio_chat_followup_reads enable row level security;
revoke all on public.studio_chat_followup_reads from public, anon, authenticated;
grant all on public.studio_chat_followup_reads to service_role;

comment on table public.studio_chat_followup_reads is
  'Live chat follow-ups the owner has already seen; an id missing here raises the chat button alert.';
