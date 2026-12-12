-- Add the reschedule-request write scope to owner-issued API tokens. The route
-- uses the existing client reschedule RPC, so its notice window, offered-slot
-- rules and webhook trigger stay identical to the self-service link.
--
-- This migration changes no table data. It widens the token scope constraint
-- and the shared validator used by studio_api_token_create. The owner-only and
-- MFA-verified style of the existing token functions is unchanged.

alter table public.studio_api_tokens
  drop constraint studio_api_tokens_scopes_check;

alter table public.studio_api_tokens
  add constraint studio_api_tokens_scopes_check check (
    cardinality(scopes) between 1 and 6
    and scopes <@ array[
      'bookings:read', 'bookings:create', 'bookings:cancel',
      'bookings:reschedule', 'services:read', 'availability:read'
    ]::text[]
  );

create or replace function studio_private.api_scopes_valid(p_scopes text[])
returns boolean language sql immutable security invoker set search_path = '' as $$
  select p_scopes is not null
    and cardinality(p_scopes) between 1 and 6
    and not exists (select 1 from unnest(p_scopes) item where item is null)
    and p_scopes <@ array[
      'bookings:read', 'bookings:create', 'bookings:cancel',
      'bookings:reschedule', 'services:read', 'availability:read'
    ]::text[]
$$;

revoke all on function studio_private.api_scopes_valid(text[]) from public, anon, authenticated;

comment on function studio_private.api_scopes_valid(text[]) is
  'One to six distinct known API scopes, including booking reschedule and discovery reads.';
