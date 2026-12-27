-- One-time backfill: outcome notes saved before the next-step card existed
-- get the card now. An outcome note whose task has confirmed facts and no
-- project record offers the link to the pre-filled new-project form. The
-- owner is found the same way stage_chat_task_outcome finds it. A card that
-- already exists for the note is left as it is.

do $$
declare
  candidate record;
  reply_text text;
  resolved_owner uuid;
begin
  for candidate in
    select o.task_id, o.message_id, t.title, t.source_ref, t.created_by
    from public.studio_chat_task_outcomes o
    join public.studio_tasks t on t.id = o.task_id
    where t.project_id is null
      and jsonb_typeof(t.confirmed_facts) = 'array'
      and jsonb_array_length(t.confirmed_facts) > 0
      and not exists (
        select 1 from public.studio_robin_chat_requests n
        where n.reply_id = o.message_id and n.kind = 'next'
      )
    order by o.created_at
  loop
    resolved_owner := null;
    reply_text := case when candidate.source_ref like 'chat:%' then substr(candidate.source_ref, 6) end;
    if reply_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      select r.owner_id into resolved_owner from public.studio_robin_chat_requests r
        where r.reply_id = reply_text::uuid;
      if resolved_owner is null then
        select m.owner_user_id into resolved_owner from public.studio_chat_messages m
          where m.id = reply_text::uuid;
      end if;
    end if;
    if resolved_owner is null then resolved_owner := candidate.created_by; end if;
    if resolved_owner is not null
       and candidate.title is not null
       and btrim(candidate.title) <> ''
       and exists (
         select 1 from public.studio_members m
         where m.user_id = resolved_owner and m.role = 'owner' and m.enabled
       ) then
      insert into public.studio_robin_chat_requests
        (reply_id, owner_id, kind, agent, title, detail, lane, fields, state, resolution,
         task_id, question_id, client_id, project_id)
      values
        (candidate.message_id, resolved_owner, 'next', null, left(btrim(candidate.title), 160),
         null, null, '[]'::jsonb, 'done', null,
         candidate.task_id, null, null, null)
      on conflict (reply_id) do nothing;
    end if;
  end loop;
end
$$;

notify pgrst, 'reload schema';
