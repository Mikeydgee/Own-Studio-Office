-- Michael's chat with the owner, plus the one read that feeds the menu dots.
-- The browser never writes the chat: server actions insert the owner message
-- and Michael's reply, so a reply cannot be forged from the page.

create table public.studio_chat_messages (
  id uuid primary key default gen_random_uuid(),
  author text not null check (author in ('owner', 'michael')),
  body text not null default '',
  state text not null default 'sent' check (state in ('thinking', 'sent', 'failed')),
  attachments jsonb not null default '[]'::jsonb
    check (jsonb_typeof(attachments) = 'array' and jsonb_array_length(attachments) <= 4),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (state <> 'sent' or char_length(btrim(body)) between 1 and 4000
    or jsonb_array_length(attachments) > 0)
);

create index studio_chat_messages_recent on public.studio_chat_messages (created_at desc, id desc);

alter table public.studio_chat_messages enable row level security;
revoke all on public.studio_chat_messages from public, anon, authenticated;
grant select on public.studio_chat_messages to authenticated;
grant all on public.studio_chat_messages to service_role;

create policy studio_chat_owner_read on public.studio_chat_messages for select to authenticated using (
  (select auth.jwt() ->> 'aal') = 'aal2'
  and exists (
    select 1 from public.studio_members m
    where m.user_id = (select auth.uid()) and m.enabled and m.role = 'owner'
  )
);

-- One round trip for every menu dot. Counts are what waits for a person, not
-- everything the Desk knows: open decisions, unreviewed work, due follow-ups.
create function public.studio_nav_counts()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare counts jsonb;
begin
  if (select auth.uid()) is null
    or (select auth.jwt() ->> 'aal') is distinct from 'aal2'
    or not exists (
      select 1 from public.studio_members m
      where m.user_id = (select auth.uid()) and m.enabled
    ) then return '{}'::jsonb; end if;

  select jsonb_build_object(
    'today', (select count(*) from public.studio_tasks where status = 'review'),
    'office', (select count(*) from public.studio_tasks where status <> 'done'),
    'handoffs', (select count(*) from public.studio_handoffs where status in ('queued', 'accepted')),
    'enquiries', (select count(*) from public.studio_enquiry_feed where lower(btrim(status)) = 'new'),
    'questions', (select count(*) from public.studio_questions where status = 'waiting'),
    'follow-ups', (select count(*) from public.studio_followups
      where status = 'open' and due_on <= (now() at time zone 'Europe/London')::date),
    'projects', (select count(*) from public.studio_project_decisions where status = 'open'),
    'bookings', (select count(*) from public.studio_bookings where status = 'pending' and starts_at >= now()),
    'sourcing', (select count(*) from public.studio_sourcing_items where status = 'proposed'),
    'growth', (select count(*) from public.studio_opportunities
      where stage in ('new', 'scoping', 'proposal') and next_on is not null
        and next_on <= (now() at time zone 'Europe/London')::date),
    'knowledge', (select count(*) from public.studio_documents where status = 'needs_review'),
    'templates', (select count(*) from public.studio_email_templates where status = 'needs_review'),
    'own-site', (select count(*) from public.studio_site_suggestions where state in ('new', 'held'))
  ) into counts;
  return counts;
end;
$$;

revoke all on function public.studio_nav_counts() from public, anon, authenticated;
grant execute on function public.studio_nav_counts() to authenticated;
