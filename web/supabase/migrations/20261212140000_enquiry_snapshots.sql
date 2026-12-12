-- Enquiry snapshots kept in the Desk's own project. The restricted website
-- bridge stays the primary source. When the bridge is not connected, the Desk
-- reads this table instead, so a local or staging workspace still has real
-- enquiries to quote and search. Additive: no existing table changes.

create table public.studio_enquiry_feed (
  id uuid primary key,
  reference text not null check (char_length(btrim(reference)) between 1 and 40),
  contact_name text check (char_length(contact_name) <= 120),
  email text check (email ~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$'),
  phone text check (char_length(phone) <= 40),
  enquiry_type text check (char_length(enquiry_type) <= 80),
  brief text check (char_length(brief) <= 8000),
  status text check (char_length(status) <= 80),
  received_at timestamptz,
  company text check (char_length(company) <= 160),
  account_status text check (char_length(account_status) <= 80),
  account_match text not null default 'unavailable'
    check (account_match in ('matched', 'unmatched', 'unavailable', 'ambiguous')),
  recorded_at timestamptz not null default now()
);
create index studio_enquiry_feed_recent_idx on public.studio_enquiry_feed (received_at desc);

alter table public.studio_enquiry_feed enable row level security;
revoke all on public.studio_enquiry_feed from public, anon, authenticated;
grant select, insert, update, delete on public.studio_enquiry_feed to service_role;
