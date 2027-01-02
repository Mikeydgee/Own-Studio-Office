-- Slack follow-ups: show queued fallback replies in the Desk and alert the
-- owner once when a channel reply fails or a Slack send gives up.

alter table public.studio_messages add column slack_alerted_at timestamptz;
alter table public.studio_chat_turns add column alerted_at timestamptz;

create index studio_messages_failed_slack_alert on public.studio_messages (created_at)
  where slack_sync = 'failed' and slack_alerted_at is null;
create index studio_chat_turns_failed_alert on public.studio_chat_turns (created_at)
  where status = 'failed' and alerted_at is null;

alter table public.studio_runs drop constraint studio_runs_last_error_check;
alter table public.studio_runs add constraint studio_runs_last_error_check
  check (last_error <@ array[
    'reviews', 'client_mail', 'owner_mail', 'timeout', 'storage', 'webhooks',
    'site_previews', 'weekly_brief', 'followups', 'enquiry_leads',
    'session_retention', 'access_digest', 'rollout', 'chat', 'slack', 'alerts'
  ]::text[]);
