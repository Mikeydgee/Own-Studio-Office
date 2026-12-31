-- Next-task pills that Robin Banks offers with a reply. Each entry holds a
-- short label and the detailed message John sends when he clicks the pill.
-- Older rows and owner messages keep an empty list.

alter table public.studio_chat_messages
  add column if not exists suggestions jsonb not null default '[]'::jsonb;

alter table public.studio_chat_messages
  drop constraint if exists studio_chat_messages_suggestions_check;
alter table public.studio_chat_messages
  add constraint studio_chat_messages_suggestions_check
  check (
    jsonb_typeof(suggestions) = 'array'
    and jsonb_array_length(suggestions) <= 3
    and (author = 'michael' or suggestions = '[]'::jsonb)
  );

comment on column public.studio_chat_messages.suggestions is
  'Robin Banks next-task pills: label and detailed prompt pairs, at most three.';
