-- J-19 / GR-06: first-touch source capture, Growth lead link and consent
-- record for public bookings. Existing rows stay valid with null enquiry_id.
alter table public.studio_bookings
  add column enquiry_id uuid unique,
  add column source jsonb not null default '{}'::jsonb
    check (jsonb_typeof(source) = 'object'),
  add column consent_at timestamptz,
  add column consent_version text
    check (consent_version is null or char_length(btrim(consent_version)) between 1 and 40);

comment on column public.studio_bookings.enquiry_id is
  'Growth lead enquiry id created with this booking; links F28 consultations to a source.';
comment on column public.studio_bookings.source is
  'Sanitised first-touch values: UTM fields, referrer host and source channel. No personal data.';
comment on column public.studio_bookings.consent_at is
  'When the visitor agreed to be contacted about this booking.';
comment on column public.studio_bookings.consent_version is
  'Wording version shown with the booking consent checkbox.';
