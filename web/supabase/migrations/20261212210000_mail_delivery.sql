-- Delivery events come from the provider after a send. Null means the provider
-- accepted the message but has not reported a later delivery event.
alter table public.studio_outbox
  add column delivery_status text check (delivery_status in ('delivered', 'delayed', 'bounced', 'complained')),
  add column delivery_event_at timestamptz;

-- A bounced or complaining address is held before the next provider request.
create table public.studio_email_suppressions (
  address text primary key check (
    address = lower(address) and char_length(address) between 3 and 254
    and address ~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$'
  ),
  reason text not null check (reason in ('bounced', 'complained')),
  provider_id text check (char_length(provider_id) <= 200),
  detail text check (char_length(detail) <= 480),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.studio_email_suppressions enable row level security;
revoke all on public.studio_email_suppressions from public, anon, authenticated;
grant select, delete on public.studio_email_suppressions to authenticated;
grant all on public.studio_email_suppressions to service_role;

create policy studio_email_suppressions_read on public.studio_email_suppressions for select to authenticated
using ((select studio_private.project_staff(true)));
create policy studio_email_suppressions_remove on public.studio_email_suppressions for delete to authenticated
using ((select studio_private.project_staff(true)));
