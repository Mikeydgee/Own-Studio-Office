-- BQ-24 / SEC-06: the mail API now uses owner-issued, hashed, revocable API
-- tokens with explicit scopes on the shared API token table. Add the two mail
-- scopes to the allowed scope list. The legacy STUDIO_MAIL_API_TOKEN secret
-- keeps working in the route handler with the same limits and audit rows.

alter table public.studio_api_tokens drop constraint studio_api_tokens_scopes_check;
alter table public.studio_api_tokens
  add constraint studio_api_tokens_scopes_check check (
    cardinality(scopes) between 1 and 13
    and scopes <@ array[
      'bookings:read', 'bookings:create', 'bookings:cancel', 'bookings:reschedule',
      'bookings:reconcile', 'webhooks:read', 'services:read', 'availability:read',
      'events:write', 'events:read', 'deliveries:redeliver', 'mail:read', 'mail:retry'
    ]::text[]
  );

create or replace function studio_private.api_scopes_valid(p_scopes text[])
returns boolean language sql immutable security invoker set search_path = '' as $$
  select p_scopes is not null
    and cardinality(p_scopes) between 1 and 13
    and cardinality(p_scopes) = (select count(distinct item) from unnest(p_scopes) item)
    and not exists (select 1 from unnest(p_scopes) item where item is null)
    and p_scopes <@ array[
      'bookings:read', 'bookings:create', 'bookings:cancel', 'bookings:reschedule',
      'bookings:reconcile', 'webhooks:read', 'services:read', 'availability:read',
      'events:write', 'events:read', 'deliveries:redeliver', 'mail:read', 'mail:retry'
    ]::text[]
$$;

revoke all on function studio_private.api_scopes_valid(text[]) from public, anon, authenticated;

comment on table public.studio_api_tokens is
  'Owner-issued API token hashes. Plaintext is returned once by studio_api_token_create and never stored. Mail API tokens use mail:read and mail:retry.';
