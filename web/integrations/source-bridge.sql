-- Run against the source Own. Supabase database as an operator.
-- This creates an empty, read-only-to-Studio-Desk projection. The source app
-- can populate the projection from its authoritative project records.
begin;

create schema if not exists own_studio_bridge;
revoke all on schema own_studio_bridge from public, anon, authenticated;

create table if not exists own_studio_bridge.project_feed (
  reference text primary key check (char_length(reference) between 1 and 200),
  lane text not null check (lane in ('eDesign', 'Home', 'Commercial')),
  stage text not null check (char_length(stage) between 1 and 160),
  updated_at timestamptz not null
);
alter table own_studio_bridge.project_feed enable row level security;
revoke all on own_studio_bridge.project_feed from public, anon, authenticated;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'own_studio_reader') then
    create role own_studio_reader nologin noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
  end if;
end;
$$;

grant usage on schema own_studio_bridge to own_studio_reader;
grant select (reference, lane, stage, updated_at) on own_studio_bridge.project_feed to own_studio_reader;
drop policy if exists studio_reader_select on own_studio_bridge.project_feed;
create policy studio_reader_select on own_studio_bridge.project_feed
  for select to own_studio_reader using (true);

commit;

-- Provision a unique password and enable LOGIN using your database administration
-- channel. Confirm this role has no membership or grants to source relations
-- other than the projection. Keep the password out of the script and git.
