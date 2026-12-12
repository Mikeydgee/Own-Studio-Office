-- Record the provider's refusal on the queued email, so the Desk can show the
-- exact reason instead of a generic warning. Every change is additive.

alter table public.studio_outbox
  add column failure_reason text
  check (failure_reason is null or char_length(btrim(failure_reason)) between 1 and 500);

comment on column public.studio_outbox.failure_reason is
  'Short, provider-reported reason for a failed send. Visible to signed-in members.';
