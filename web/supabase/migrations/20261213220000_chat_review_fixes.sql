-- The chat accepts larger files and more types than intake. The intake action
-- still enforces its own 3 MB and five-type limit, so widening the shared
-- bucket does not widen intake.
update storage.buckets
set file_size_limit = 26214400,
    allowed_mime_types = array[
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif', 'image/heic', 'image/heif',
      'video/mp4', 'video/quicktime', 'video/webm', 'video/ogg',
      'application/zip', 'application/x-zip-compressed',
      'application/msword',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'text/plain', 'text/csv', 'application/json'
    ]
where id = 'studio-files';

-- The Today dot counts the same waiting work as the Today page: review tasks,
-- documents and templates that need a check, waiting questions and due
-- follow-ups. The enquiry count is case-insensitive because the feed stores
-- "New" with a capital letter.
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
      (select count(*) from public.studio_tasks where status = 'review')
      + (select count(*) from public.studio_documents where status = 'needs_review')
      + (select count(*) from public.studio_email_templates where status = 'needs_review')
      + (select count(*) from public.studio_questions where status = 'waiting')
      + (select count(*) from public.studio_followups
        where status = 'open' and due_on <= (now() at time zone 'Europe/London')::date)
    ),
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
