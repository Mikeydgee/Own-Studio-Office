-- Apply in the Own. website database as the database operator.
-- The bridge reads the existing enquiries and profiles live. The Desk reader
-- receives only the projection, while a separate NOLOGIN role owns the view.
begin;

create schema if not exists own_studio_bridge;
revoke all on schema own_studio_bridge from public, anon, authenticated;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'own_studio_enquiry_view_owner') then
    create role own_studio_enquiry_view_owner nologin noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'own_studio_enquiry_reader') then
    create role own_studio_enquiry_reader nologin noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
  end if;
end;
$$;

grant usage on schema public to own_studio_enquiry_view_owner;
grant select (id, name, email, phone, project_type, message, reference, status, created_at)
  on public.enquiries to own_studio_enquiry_view_owner;
grant select (email, company, account_status) on public.profiles to own_studio_enquiry_view_owner;

-- Both source tables use forced RLS in Own. Keep these policies scoped to the
-- dedicated view owner, which staff and the Desk reader cannot assume.
drop policy if exists own_studio_enquiry_bridge_select on public.enquiries;
create policy own_studio_enquiry_bridge_select on public.enquiries
  for select to own_studio_enquiry_view_owner using (true);
drop policy if exists own_studio_enquiry_bridge_select on public.profiles;
create policy own_studio_enquiry_bridge_select on public.profiles
  for select to own_studio_enquiry_view_owner using (true);

grant usage, create on schema own_studio_bridge to own_studio_enquiry_view_owner;
grant usage on schema own_studio_bridge to own_studio_enquiry_reader;

do $$
declare
  operator name := current_user;
  operator_had_set_role boolean := pg_has_role(current_user, 'own_studio_enquiry_view_owner', 'SET');
begin
  if not operator_had_set_role then
    execute format('grant own_studio_enquiry_view_owner to %I with set true', operator);
  end if;

  set local role own_studio_enquiry_view_owner;
  execute $view$
    create or replace view own_studio_bridge.enquiry_feed
      with (security_barrier = true, security_invoker = false) as
    select
      e.id,
      left(coalesce(nullif(btrim(e.reference), ''), e.id::text), 200) as reference,
      e.name as contact_name,
      e.email,
      e.phone,
      e.project_type as enquiry_type,
      e.message as brief,
      e.status,
      e.created_at as received_at,
      case when account.matches = 1 then account.company end as company,
      case when account.matches = 1 then account.account_status end as account_status,
      case
        when nullif(btrim(e.email), '') is null then 'unavailable'
        when account.matches = 0 then 'unmatched'
        when account.matches = 1 then 'matched'
        else 'ambiguous'
      end as account_match
    from public.enquiries e
    left join lateral (
      select count(*) as matches, min(p.company) as company, min(p.account_status) as account_status
      from public.profiles p
      where lower(btrim(p.email)) = nullif(lower(btrim(e.email)), '')
    ) account on true
  $view$;

  revoke all on own_studio_bridge.enquiry_feed from public, anon, authenticated;
  grant select on own_studio_bridge.enquiry_feed to own_studio_enquiry_reader;

  execute format('set local role %I', operator);
  if not operator_had_set_role then
    execute format('revoke set option for own_studio_enquiry_view_owner from %I', operator);
  end if;
end;
$$;

revoke create on schema own_studio_bridge from own_studio_enquiry_view_owner;

commit;

-- Give own_studio_enquiry_reader a unique password and enable LOGIN using the
-- database administration channel. Its only data grant should be the view above.
