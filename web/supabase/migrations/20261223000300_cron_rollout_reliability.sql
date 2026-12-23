-- BQ-19 / BQ-29: record rollout failures and timeouts on worker runs.
alter table public.studio_runs drop constraint studio_runs_last_error_check;
alter table public.studio_runs add constraint studio_runs_last_error_check
  check (last_error <@ array[
    'reviews', 'client_mail', 'owner_mail', 'timeout', 'storage', 'webhooks',
    'site_previews', 'weekly_brief', 'followups', 'enquiry_leads',
    'session_retention', 'access_digest', 'rollout'
  ]::text[]);
