-- First-login guided tour state, one value per member.
alter table public.studio_members add column if not exists tour_seen_at timestamptz;
comment on column public.studio_members.tour_seen_at is 'When the member finished, skipped or closed the first-login tour. Null shows the tour.';

-- Existing members keep their workspace as it is. Members added later get the tour.
update public.studio_members set tour_seen_at = now() where tour_seen_at is null;

create or replace function public.studio_member_mark_tour_seen()
returns void
language sql
security definer
set search_path = ''
as $$
  update public.studio_members
     set tour_seen_at = coalesce(tour_seen_at, now())
   where user_id = auth.uid()
     and enabled
     and coalesce(auth.jwt() ->> 'aal', '') = 'aal2';
$$;

revoke all on function public.studio_member_mark_tour_seen() from public, anon;
grant execute on function public.studio_member_mark_tour_seen() to authenticated;
