-- One place for the counts the owner must act on: review tasks, documents and
-- templates that need a check, waiting questions and due follow-ups. Today,
-- the weekly brief and the menu badges read this function, so they agree.

create function public.studio_waiting_counts()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null
    or (select auth.jwt() ->> 'aal') is distinct from 'aal2'
    or not exists (
      select 1 from public.studio_members m
      where m.user_id = (select auth.uid()) and m.enabled
    ) then return '{}'::jsonb; end if;

  return jsonb_build_object(
    'review_tasks', (select count(*) from public.studio_tasks where status = 'review'),
    'documents', (select count(*) from public.studio_documents where status = 'needs_review'),
    'templates', (select count(*) from public.studio_email_templates where status = 'needs_review'),
    'questions', (select count(*) from public.studio_questions where status = 'waiting'),
    'followups', (select count(*) from public.studio_followups
      where status = 'open' and due_on <= (now() at time zone 'Europe/London')::date)
  );
end;
$$;

revoke all on function public.studio_waiting_counts() from public, anon, authenticated;
grant execute on function public.studio_waiting_counts() to authenticated;

create or replace function public.studio_nav_counts()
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
    'today', (
      (w->>'review_tasks')::int + (w->>'documents')::int + (w->>'templates')::int
      + (w->>'questions')::int + (w->>'followups')::int
    ),
    'office', (select count(*) from public.studio_tasks where status <> 'done'),
    'handoffs', (select count(*) from public.studio_handoffs where status in ('queued', 'accepted')),
    'enquiries', (select count(*) from public.studio_enquiry_feed f
      where lower(btrim(f.status)) = 'new'
        and not exists (
          select 1 from public.studio_enquiries e
          where e.enquiry_id = f.id and e.status <> 'new'
        )),
    'questions', (w->>'questions')::int,
    'follow-ups', (w->>'followups')::int,
    'projects', (select count(*) from public.studio_project_decisions where status = 'open'),
    'bookings', (select count(*) from public.studio_bookings where status = 'pending' and starts_at >= now()),
    'sourcing', (select count(*) from public.studio_sourcing_items where status = 'proposed'),
    'growth', (select count(*) from public.studio_opportunities
      where stage in ('new', 'scoping', 'proposal') and next_on is not null
        and next_on <= (now() at time zone 'Europe/London')::date),
    'knowledge', (w->>'documents')::int,
    'templates', (w->>'templates')::int,
    'own-site', (select count(*) from public.studio_site_suggestions where state in ('new', 'held'))
  ) into counts
  from public.studio_waiting_counts() w;
  return counts;
end;
$$;

revoke all on function public.studio_nav_counts() from public, anon, authenticated;
grant execute on function public.studio_nav_counts() to authenticated;
