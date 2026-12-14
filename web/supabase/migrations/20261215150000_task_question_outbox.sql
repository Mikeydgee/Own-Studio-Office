-- One predicate owns the pause rule. Every path that could move a task or send
-- mail while Michael holds a question now calls it, so no path can drift.
create function studio_private.task_is_waiting(target uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.studio_task_questions q
    where q.task_id = target and q.status = 'waiting'
  )
$$;
revoke all on function studio_private.task_is_waiting(uuid) from public, anon;
grant execute on function studio_private.task_is_waiting(uuid) to authenticated;

create or replace function studio_private.guard_waiting_task_question()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (new.agent is distinct from old.agent or new.status is distinct from old.status)
    and studio_private.task_is_waiting(new.id) then
    return null;
  end if;
  return new;
end;
$$;

create or replace function studio_private.create_handoff(
  source uuid, recipient text, subject text, message text, payload jsonb,
  reason text, actor uuid, allow_finance boolean
) returns uuid language plpgsql security definer set search_path = '' as $$
begin
  if studio_private.task_is_waiting(source) then return null; end if;
  return studio_private.create_handoff_unchecked(
    source, recipient, subject, message, payload, reason, actor, allow_finance
  );
end;
$$;

create or replace function public.studio_queue_document_task(source uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  created uuid;
  member_role text;
  source_task public.studio_tasks%rowtype;
begin
  if (select auth.uid()) is null or (select auth.jwt() ->> 'aal') is distinct from 'aal2' then return null; end if;
  select m.role into member_role from public.studio_members m
    where m.user_id = (select auth.uid()) and m.enabled;
  if member_role is null or member_role not in ('owner', 'staff') then return null; end if;
  select t.* into source_task from public.studio_tasks t
    where t.id = source and t.status in ('review', 'done')
      and (t.agent <> 'oscar' or member_role = 'owner')
      and (not t.owner_only or member_role = 'owner');
  if not found then return null; end if;
  if studio_private.task_is_waiting(source) then return null; end if;
  insert into public.studio_tasks (title, detail, lane, agent, source_ref, created_by, owner_only)
  values (
    left('Document the decision: ' || source_task.title, 160),
    left('Source task ' || source_task.id || E'\n\nResult:\n' || coalesce(source_task.result, source_task.detail), 8000),
    'Studio', 'iris', 'knowledge', (select auth.uid()), source_task.owner_only
  ) returning id into created;
  return created;
end;
$$;

-- The template send path inserts the outbox row itself, so the function needs
-- the same pause check the plain approve path has.
create or replace function public.studio_queue_template_mail(
  task uuid, tpl uuid, recipient text, merge_values jsonb
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  rev public.studio_email_template_revisions%rowtype;
  rendered_subject text;
  rendered_body text;
  token text;
  created uuid;
begin
  if (select auth.uid()) is null or (select auth.jwt() ->> 'aal') is distinct from 'aal2' then return null; end if;
  if not exists (
    select 1 from public.studio_members m
    where m.user_id = (select auth.uid()) and m.enabled and m.role = 'owner'
  ) then return null; end if;
  if merge_values is null or jsonb_typeof(merge_values) <> 'object' then return null; end if;
  if (select count(*) from jsonb_object_keys(merge_values)) > 20 then return null; end if;
  if exists (
    select 1 from jsonb_each_text(merge_values) v
    where v.value is null
      or v.key !~ '^[a-z][a-z0-9_]{0,39}$'
      or char_length(btrim(v.value)) not between 1 and 500
      or v.value ~ '[[:cntrl:]]'
  ) then return null; end if;
  if recipient is null or char_length(btrim(recipient)) not between 3 and 254
    or btrim(recipient) !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$' then return null; end if;
  if not exists (
    select 1 from public.studio_tasks t where t.id = task and t.status = 'review'
  ) then return null; end if;
  if studio_private.task_is_waiting(task) then return null; end if;
  if exists (select 1 from public.studio_outbox o where o.task_id = task) then return null; end if;

  select r.* into rev
  from public.studio_email_templates d
  join public.studio_email_template_revisions r
    on r.template_id = d.id and r.revision = d.version and r.status = 'approved'
  where d.id = tpl and d.status = 'approved';
  if not found then return null; end if;

  rendered_subject := rev.subject;
  rendered_body := rev.body;
  for token in
    select distinct t.token[1]
    from regexp_matches(rev.subject || E'\n' || rev.body, '\{\{([a-z][a-z0-9_]{0,39})\}\}', 'g') as t(token)
  loop
    if not jsonb_exists(merge_values, token) then return null; end if;
    rendered_subject := replace(rendered_subject, '{{' || token || '}}', btrim(merge_values ->> token));
    rendered_body := replace(rendered_body, '{{' || token || '}}', btrim(merge_values ->> token));
  end loop;

  if position('{{' in rendered_subject) > 0 or position('{{' in rendered_body) > 0 then return null; end if;
  if char_length(rendered_subject) not between 1 and 160 or rendered_subject ~ '[[:cntrl:]]' then return null; end if;
  if char_length(rendered_body) not between 1 and 10000 then return null; end if;

  insert into public.studio_outbox
    (task_id, recipient, subject, body, approved_by, template_id, template_version)
  values (task, lower(btrim(recipient)), rendered_subject, rendered_body,
    (select auth.uid()), tpl, rev.revision)
  returning id into created;
  return created;
exception when unique_violation then
  return null;
end;
$$;

-- A crafted PostgREST insert must not queue mail for a paused task either.
drop policy studio_outbox_approve on public.studio_outbox;
create policy studio_outbox_approve on public.studio_outbox for insert to authenticated
with check (
  (select auth.jwt() ->> 'aal') = 'aal2'
  and approved_by = (select auth.uid())
  and exists (
    select 1 from public.studio_members m
    where m.user_id = (select auth.uid()) and m.enabled and m.role = 'owner'
  )
  and exists (
    select 1 from public.studio_tasks t where t.id = task_id and t.status = 'review'
  )
  and not studio_private.task_is_waiting(task_id)
);

notify pgrst, 'reload schema';
