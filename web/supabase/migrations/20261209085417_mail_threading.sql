alter table public.studio_tasks add column inbound_message_id text, add column inbound_references text;
alter table public.studio_outbox add column in_reply_to text, add column thread_references text;

create function studio_private.copy_mail_thread()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  select case when lower(t.source_email) = lower(new.recipient) then t.inbound_message_id end,
         case when lower(t.source_email) = lower(new.recipient) then t.inbound_references end
  into new.in_reply_to, new.thread_references
  from public.studio_tasks t where t.id = new.task_id;
  return new;
end;
$$;
revoke all on function studio_private.copy_mail_thread() from public, anon, authenticated;
create trigger studio_outbox_thread before insert on public.studio_outbox
  for each row execute function studio_private.copy_mail_thread();
