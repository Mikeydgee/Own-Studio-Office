-- own.site connection verification record. The owner-only page shows plainly
-- when the GitHub sign-in or Vercel project could not be verified, and when it
-- was last checked. Only a boolean and a short generic note are stored: no
-- tokens, headers, addresses or provider responses.
alter table public.studio_site_scan
  add column if not exists connection_checked_at timestamptz,
  add column if not exists connection_ok boolean,
  add column if not exists connection_note text check (
    connection_note is null or char_length(connection_note) <= 300
  );

comment on column public.studio_site_scan.connection_checked_at is
  'When the owner last asked the Desk to verify the website GitHub and Vercel connection.';
comment on column public.studio_site_scan.connection_ok is
  'True when GitHub access, the repository, the Vercel project and the website domain all matched. Null means not yet checked.';
comment on column public.studio_site_scan.connection_note is
  'Short plain-English reason for a failed connection check. Never holds credentials or provider payloads.';
