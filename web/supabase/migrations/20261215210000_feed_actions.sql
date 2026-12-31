-- Feed rows the owner has dismissed. The feed is a view of live work, so a
-- dismissal hides one row without changing the task, handoff or email.
create table public.studio_feed_dismissals (
  item_id text primary key check (char_length(item_id) between 1 and 200),
  dismissed_by uuid references auth.users(id) on delete set null,
  dismissed_at timestamptz not null default now()
);

alter table public.studio_feed_dismissals enable row level security;
revoke all on public.studio_feed_dismissals from public, anon, authenticated;
grant select on public.studio_feed_dismissals to authenticated;
grant all on public.studio_feed_dismissals to service_role;

create policy studio_feed_dismissals_owner_read on public.studio_feed_dismissals
  for select to authenticated using (
    (select auth.jwt() ->> 'aal') = 'aal2'
    and exists (
      select 1 from public.studio_members m
      where m.user_id = (select auth.uid()) and m.enabled and m.role = 'owner'
    )
  );
