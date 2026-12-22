-- Task attention notices link to the exact task. Pending notices created before
-- this migration have no task id, so copy it from their event key.
create or replace function studio_private.note_task_attention()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'review' then
    insert into public.studio_notifications(event_key, kind, payload)
    values ('review:' || new.id, 'task_review', jsonb_build_object('task_id', new.id))
    on conflict (event_key) do nothing;
  elsif new.status = 'failed' and new.attempts >= 3 then
    insert into public.studio_notifications(event_key, kind, payload)
    values ('failed:' || new.id, 'task_failed', jsonb_build_object('task_id', new.id))
    on conflict (event_key) do nothing;
  end if;
  return new;
end;
$$;

update public.studio_notifications
set payload = jsonb_build_object('task_id', split_part(event_key, ':', 2))
where kind in ('task_review', 'task_failed')
  and status in ('queued', 'sending', 'in_app')
  and payload->>'task_id' is null
  and event_key ~ '^(review|failed):[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
