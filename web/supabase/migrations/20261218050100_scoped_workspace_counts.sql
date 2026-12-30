-- Count only records the role can open. Privileged source counts retain their existing aggregate-only access.
create or replace function public.studio_waiting_counts()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare studio_owner boolean := false;
begin
  if (select auth.uid()) is null
    or (select auth.jwt() ->> 'aal') is distinct from 'aal2'
    or not exists (
      select 1 from public.studio_members m
      where m.user_id = (select auth.uid()) and m.enabled
    ) then return '{}'::jsonb; end if;

  select exists (select 1 from public.studio_members m where m.user_id = (select auth.uid())
    and m.enabled and m.role = 'owner') into studio_owner;

  return jsonb_build_object(
    'review_tasks', (select count(*) from public.studio_tasks where status = 'review'
      and (studio_owner or (agent <> 'oscar' and not owner_only))),
    'documents', (select count(*) from public.studio_documents where status = 'needs_review'
      and (studio_owner or submitted_by = (select auth.uid()))),
    'templates', (select count(*) from public.studio_email_templates where status = 'needs_review'
      and (studio_owner or created_by = (select auth.uid()))),
    'questions', case when studio_owner then (select count(*) from public.studio_questions where status = 'waiting') else 0 end,
    'followups', case when studio_owner then (select count(*) from public.studio_followups
      where status = 'open' and due_on <= (now() at time zone 'Europe/London')::date) else 0 end
  );
end;
$$;

revoke all on function public.studio_waiting_counts() from public, anon, authenticated;
grant execute on function public.studio_waiting_counts() to authenticated;

create or replace function public.studio_nav_counts()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare counts jsonb; studio_owner boolean := false;
begin
  if (select auth.uid()) is null
    or (select auth.jwt() ->> 'aal') is distinct from 'aal2'
    or not exists (
      select 1 from public.studio_members m
      where m.user_id = (select auth.uid()) and m.enabled
    ) then return '{}'::jsonb; end if;

  select exists (select 1 from public.studio_members m where m.user_id = (select auth.uid())
    and m.enabled and m.role = 'owner') into studio_owner;

  select jsonb_build_object(
    'today', (
      (w->>'review_tasks')::int + (w->>'documents')::int + (w->>'templates')::int
      + (w->>'questions')::int + (w->>'followups')::int
    ),
    'office', (select count(*) from public.studio_tasks where status <> 'done' and (studio_owner or (agent <> 'oscar' and not owner_only))),
    'handoffs', (select count(*) from public.studio_handoffs where status in ('queued', 'accepted')
      and (studio_owner or (not sensitive and from_agent <> 'oscar' and to_agent <> 'oscar'))),
    'team', case when studio_owner then (
        select count(*) from public.studio_team_messages tm
        where tm.from_actor <> 'owner'
          and tm.created_at > coalesce(
            (select r.last_read_at from public.studio_team_reads r where r.user_id = (select auth.uid())),
            'epoch'::timestamptz
          )
      ) else 0 end,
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
    'growth', case when studio_owner then (select count(*) from public.studio_opportunities
      where stage in ('new', 'scoping', 'proposal') and next_on is not null
        and next_on <= (now() at time zone 'Europe/London')::date) else 0 end,
    'knowledge', (w->>'documents')::int,
    'templates', (w->>'templates')::int,
    'own-site', case when studio_owner then (select count(*) from public.studio_site_suggestions where state in ('new', 'held')) else 0 end
  ) into counts
  from public.studio_waiting_counts() w;
  return counts;
end;
$$;

revoke all on function public.studio_nav_counts() from public, anon, authenticated;
grant execute on function public.studio_nav_counts() to authenticated;
