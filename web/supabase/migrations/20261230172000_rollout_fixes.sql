-- Rollout reliability fixes for 30 Dec 2026:
-- 1. Public booking source/campaign capture and lead linkage columns.
-- 2. One-shot response deadline alert tracking.
-- 3. Response alert notification kind.

alter table public.studio_bookings
  add column enquiry_id uuid,
  add column opportunity_id uuid references public.studio_opportunities(id) on delete set null,
  add column source_channel text check (source_channel is null or (char_length(source_channel) between 1 and 40 and source_channel ~ '^[a-z0-9_]+$')),
  add column source_campaign text check (source_campaign is null or (char_length(source_campaign) between 1 and 80 and source_campaign !~ '[[:cntrl:]]')),
  add column source_ref text check (source_ref is null or (char_length(source_ref) between 1 and 80 and source_ref !~ '[[:cntrl:]]'));

create index studio_bookings_enquiry_idx on public.studio_bookings (enquiry_id)
  where enquiry_id is not null;
create index studio_bookings_opportunity_idx on public.studio_bookings (opportunity_id)
  where opportunity_id is not null;
create index studio_bookings_source_idx on public.studio_bookings (source_channel, source_campaign);

comment on column public.studio_bookings.enquiry_id is
  'Booking-created enquiry snapshot id (studio_enquiry_feed.id = studio_bookings.id for online bookings).';
comment on column public.studio_bookings.opportunity_id is
  'Growth lead created for this booking. No raw PII is stored in source columns.';

alter table public.studio_response_obligation
  add column due_soon_notified_at timestamptz,
  add column breach_notified_at timestamptz;

comment on column public.studio_response_obligation.due_soon_notified_at is
  'Set once when the 60-minute due-soon alert was queued, so repeated cron runs never duplicate it.';
comment on column public.studio_response_obligation.breach_notified_at is
  'Set once when the breach alert was queued, so repeated cron runs never duplicate it.';

alter table public.studio_notifications drop constraint studio_notifications_kind_check;
alter table public.studio_notifications add constraint studio_notifications_kind_check check (kind in
  ('task_review', 'task_failed', 'mail_attention', 'daily_summary', 'worker_failed',
   'usage_near_cap', 'usage_cap', 'site_preview', 'new_enquiry', 'weekly_brief', 'security_alert',
   'outcome_failed', 'response_alert'));
