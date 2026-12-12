-- Public consultation and site-visit bookings. The table stays server-only:
-- the public page writes with the service role, and staff pages call
-- requireMember before they use the service client. A partial unique index
-- stops two active bookings at the same time.
create table public.studio_bookings (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  email text not null check (char_length(email) between 3 and 254
    and email ~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$'),
  phone text check (char_length(phone) <= 40),
  kind text not null check (kind in ('consultation', 'site_visit')),
  starts_at timestamptz not null,
  notes text check (char_length(notes) <= 2000),
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'cancelled')),
  calendar_event_id text,
  task_id uuid references public.studio_tasks(id) on delete set null,
  created_at timestamptz not null default now()
);

create unique index studio_bookings_active_slot on public.studio_bookings (starts_at)
  where status <> 'cancelled';
create index studio_bookings_upcoming on public.studio_bookings (starts_at, status);

alter table public.studio_bookings enable row level security;
revoke all on public.studio_bookings from public, anon, authenticated;
grant all on public.studio_bookings to service_role;

comment on table public.studio_bookings is
  'Consultation and site-visit requests. Server access only; the public booking page uses the service role.';
