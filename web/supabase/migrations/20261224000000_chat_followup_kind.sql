-- Mark a Robin Banks message that asks John for an important follow-up:
-- an action, a blocker, a decision or a question. Older rows keep null.

alter table public.studio_chat_messages
  add column if not exists follow_up_kind text;

alter table public.studio_chat_messages
  drop constraint if exists studio_chat_messages_follow_up_kind_check;
alter table public.studio_chat_messages
  add constraint studio_chat_messages_follow_up_kind_check
  check (
    follow_up_kind is null
    or (author = 'michael' and follow_up_kind in ('action', 'blocker', 'decision', 'question'))
  );

comment on column public.studio_chat_messages.follow_up_kind is
  'Robin Banks marked this message as an important follow-up: action, blocker, decision or question.';
