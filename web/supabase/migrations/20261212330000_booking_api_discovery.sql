-- Add discovery scopes to owner-issued API tokens. Services and availability
-- are read-only capabilities, so they sit alongside the booking scopes in the
-- same token model and the same service-role route wrapper.
--
-- This migration changes no table data. It widens the token scope constraint
-- and the shared validator used by studio_api_token_create. The owner-only and
-- MFA-verified style of the existing token functions is unchanged.

alter table public.studio_api_tokens
  drop constraint studio_api_tokens_scopes_check;

alter table public.studio_api_tokens
  add constraint studio_api_tokens_scopes_check check (
    cardinality(scopes) between 1 and 5
    and scopes <@ array[
      'bookings:read', 'bookings:create', 'bookings:cancel',
      'services:read', 'availability:read'
    ]::text[]
  );

create or replace function studio_private.api_scopes_valid(p_scopes text[])
returns boolean language sql immutable security invoker set search_path = '' as $$
  select p_scopes is not null
    and cardinality(p_scopes) between 1 and 5
    and not exists (select 1 from unnest(p_scopes) item where item is null)
    and p_scopes <@ array[
      'bookings:read', 'bookings:create', 'bookings:cancel',
      'services:read', 'availability:read'
    ]::text[]
$$;

revoke all on function studio_private.api_scopes_valid(text[]) from public, anon, authenticated;

comment on function studio_private.api_scopes_valid(text[]) is
  'One to five distinct known API scopes, including the services and availability read scopes.';
