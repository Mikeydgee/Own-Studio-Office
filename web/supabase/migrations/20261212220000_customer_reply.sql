-- Staff can answer a client from the customer conversation. The reply becomes a
-- review task plus one approved queue row, with the inbound message as parent.
create function public.studio_queue_customer_reply(
  recipient text, subject text, body text,
  parent_message text default null, parent_references text default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  clean_recipient text := lower(btrim(recipient));
  created_task uuid;
  created_mail uuid;
begin
  if not coalesce(studio_private.project_staff(true), false) then return null; end if;
  if clean_recipient is null or char_length(clean_recipient) not between 3 and 254
    or clean_recipient !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$' then return null; end if;
  if subject is null or char_length(btrim(subject)) not between 1 and 160
    or btrim(subject) ~ '[[:cntrl:]]' then return null; end if;
  if body is null or char_length(btrim(body)) not between 1 and 8000 then return null; end if;
  if parent_message is not null and (char_length(btrim(parent_message)) not between 3 and 500
    or btrim(parent_message) ~ '[[:cntrl:]]') then return null; end if;
  if parent_references is not null and char_length(btrim(parent_references)) > 2000 then return null; end if;

  insert into public.studio_tasks
    (title, detail, lane, agent, status, source_email, inbound_message_id, inbound_references)
  values (left('Reply to ' || clean_recipient, 160), btrim(body), 'Studio', 'pam', 'review',
    clean_recipient, nullif(btrim(parent_message), ''), nullif(btrim(parent_references), ''))
  returning id into created_task;

  insert into public.studio_outbox (task_id, recipient, subject, body, approved_by)
  values (created_task, clean_recipient, btrim(subject), btrim(body), (select auth.uid()))
  returning id into created_mail;

  return created_mail;
end;
$$;

revoke all on function public.studio_queue_customer_reply(text, text, text, text, text) from public, anon;
grant execute on function public.studio_queue_customer_reply(text, text, text, text, text) to authenticated;
