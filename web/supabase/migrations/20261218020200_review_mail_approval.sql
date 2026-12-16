-- Freeze the reviewed version and exact mail payload for explicit task-email
-- approvals. Existing records remain readable and retain their existing flow.
alter table public.studio_tasks add column approval_revision uuid not null default gen_random_uuid();
alter table public.studio_outbox add column approval_snapshot jsonb;

create function studio_private.advance_task_approval_revision()
returns trigger language plpgsql set search_path = '' as $$
begin
  if row(new.title,new.detail,new.result,new.draft_sections,new.agent,new.mailbox_id,new.source_email,new.source_ref)
    is distinct from row(old.title,old.detail,old.result,old.draft_sections,old.agent,old.mailbox_id,old.source_email,old.source_ref) then
    new.approval_revision := gen_random_uuid();
  end if;
  if row(new.title,new.detail,new.agent) is distinct from row(old.title,old.detail,old.agent) then
    new.resume_question_id := null;
  end if;
  return new;
end;
$$;
create trigger studio_task_approval_revision before update on public.studio_tasks
for each row execute function studio_private.advance_task_approval_revision();

-- A newly recorded answer may change the work behind an earlier approval.
-- The question's task is already locked by the answer path; invalidate the
-- revision in the same transaction so it cannot quietly release stale mail.
create function studio_private.invalidate_review_after_task_answer()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.studio_tasks set approval_revision = gen_random_uuid() where id = new.task_id;
  return new;
end;
$$;
create trigger studio_answer_requires_new_review after update of status on public.studio_task_questions
for each row when (old.status = 'waiting' and new.status = 'answered')
  execute function studio_private.invalidate_review_after_task_answer();

create function studio_private.review_facts_pending(sections jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(sections->'heldForVerification' = 'true'::jsonb, false)
    or (case when jsonb_typeof(sections->'missing') = 'array' then jsonb_array_length(sections->'missing') > 0
        else sections ? 'missing' end) is true
    or (case when jsonb_typeof(sections->'assumptions') = 'array' then jsonb_array_length(sections->'assumptions') > 0
        else sections ? 'assumptions' end) is true
$$;

create function studio_private.prevent_unverified_task_mail()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.task_id is not null and exists (
    select 1 from public.studio_tasks t where t.id = new.task_id and studio_private.review_facts_pending(t.draft_sections)
  ) then raise exception 'Review unresolved facts before approving mail' using errcode = '23514'; end if;
  return new;
end;
$$;
create trigger studio_review_mail_facts before insert on public.studio_outbox
for each row execute function studio_private.prevent_unverified_task_mail();

create function studio_private.guard_review_mail_payload()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.approval_snapshot is not null and
    row(new.approval_snapshot,new.recipient,new.subject,new.body,new.approved_by,new.task_id,new.mailbox_id,
      new.in_reply_to,new.thread_references,new.template_id,new.template_version,new.quote_document_id,new.document_id)
    is distinct from
    row(old.approval_snapshot,old.recipient,old.subject,old.body,old.approved_by,old.task_id,old.mailbox_id,
      old.in_reply_to,old.thread_references,old.template_id,old.template_version,old.quote_document_id,old.document_id) then
    raise exception 'The approved payload is immutable';
  end if;
  return new;
end;
$$;
create trigger studio_approved_mail_payload before update on public.studio_outbox
for each row execute function studio_private.guard_review_mail_payload();

create function public.studio_approve_review_email(
  target uuid, revision uuid, recipient text, subject text, body text, mailbox text, sender text
) returns text language plpgsql security definer set search_path = '' as $$
declare
  current_task public.studio_tasks%rowtype;
begin
  if studio_private.project_staff(true) is distinct from true then return 'denied'; end if;
  if recipient is null or char_length(btrim(recipient)) not between 3 and 254
    or btrim(recipient) !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$'
    or subject is null or char_length(btrim(subject)) not between 1 and 160 or subject ~ '[[:cntrl:]]'
    or body is null or char_length(btrim(body)) not between 1 and 10000
    or sender is null or char_length(btrim(sender)) not between 3 and 400 or sender ~ '[[:cntrl:]]'
    then return 'invalid'; end if;
  select * into current_task from public.studio_tasks t where t.id = target for update;
  if not found or current_task.status <> 'review' or current_task.approval_revision is distinct from revision then
    return 'stale';
  end if;
  if exists (select 1 from public.studio_outbox o where o.task_id = target) then return 'duplicate'; end if;
  if studio_private.task_is_waiting(target) or studio_private.review_facts_pending(current_task.draft_sections)
     or (current_task.agent = 'michael' and nullif(btrim(current_task.source_email), '') is null
         and (current_task.source_ref in ('feed','handoff') or current_task.source_ref like 'chat:%' or current_task.source_ref like 'team:%'))
     or (current_task.mailbox_id is not null and mailbox is null) then
    return 'blocked';
  end if;
  insert into public.studio_outbox(task_id, recipient, subject, body, mailbox_id, approved_by, approval_snapshot)
  values (target, lower(btrim(recipient)), btrim(subject), btrim(body), mailbox, (select auth.uid()),
    jsonb_build_object('revision', revision, 'recipient', lower(btrim(recipient)), 'subject', btrim(subject),
      'body', btrim(body), 'mailbox', mailbox, 'sender', btrim(sender)));
  return 'queued';
exception when unique_violation then return 'duplicate';
end;
$$;

revoke all on function studio_private.advance_task_approval_revision(), studio_private.invalidate_review_after_task_answer(), studio_private.review_facts_pending(jsonb),
  studio_private.prevent_unverified_task_mail(), studio_private.guard_review_mail_payload(),
  public.studio_approve_review_email(uuid,uuid,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.studio_approve_review_email(uuid,uuid,text,text,text,text,text) to authenticated;
notify pgrst, 'reload schema';
