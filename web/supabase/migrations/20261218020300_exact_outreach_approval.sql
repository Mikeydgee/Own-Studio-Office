-- Existing owner routes keep their API. Every new firm quote and follow-up
-- email gets an immutable owner-approved envelope; a quote also binds the
-- version and digest of the exact PDF. Do not invent receipts for old rows.
create function studio_private.freeze_outreach_approval()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  quote public.studio_quote_documents%rowtype;
  source jsonb;
begin
  if new.quote_document_id is null and new.followup_id is null then return new; end if;
  if studio_private.project_staff(true) is distinct from true
    or (select auth.uid()) is null or new.approved_by is distinct from (select auth.uid()) then
    raise exception 'An enabled owner must approve this exact outreach';
  end if;
  if new.quote_document_id is not null then
    select * into quote from public.studio_quote_documents q where q.id = new.quote_document_id for share;
    if not found or quote.status = 'sent' then raise exception 'The quote is not open for approval'; end if;
    source := jsonb_build_object('kind','quote','sourceId',quote.id,'version',quote.version,'artifactSha256',quote.sha256);
  else
    perform 1 from public.studio_followups f where f.id = new.followup_id and f.status <> 'closed' for share;
    if not found then raise exception 'The follow-up is not open for approval'; end if;
    source := jsonb_build_object('kind','followup','sourceId',new.followup_id);
  end if;
  new.approval_snapshot := source || jsonb_build_object('recipient',new.recipient,'subject',new.subject,'body',new.body,'mailbox',new.mailbox_id);
  return new;
end;
$$;
revoke all on function studio_private.freeze_outreach_approval() from public, anon, authenticated;
create trigger studio_freeze_outreach_approval before insert on public.studio_outbox
for each row execute function studio_private.freeze_outreach_approval();

create or replace function studio_private.guard_review_mail_payload()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.approval_snapshot is not null and
    row(new.approval_snapshot,new.recipient,new.subject,new.body,new.approved_by,new.task_id,new.mailbox_id,
      new.in_reply_to,new.thread_references,new.template_id,new.template_version,new.quote_document_id,new.document_id,
      new.question_id,new.followup_id)
    is distinct from
    row(old.approval_snapshot,old.recipient,old.subject,old.body,old.approved_by,old.task_id,old.mailbox_id,
      old.in_reply_to,old.thread_references,old.template_id,old.template_version,old.quote_document_id,old.document_id,
      old.question_id,old.followup_id) then
    raise exception 'The approved payload is immutable';
  end if;
  return new;
end;
$$;
notify pgrst, 'reload schema';

-- Honours scoped work evidence when installed, without making this lane's
-- migration depend on columns from an independently staged migration.
create or replace function studio_private.advance_task_approval_revision()
returns trigger language plpgsql set search_path = '' as $$
declare
  before_context jsonb := to_jsonb(old);
  after_context jsonb := to_jsonb(new);
begin
  if row(new.title,new.detail,new.result,new.draft_sections,new.agent,new.mailbox_id,new.source_email,new.source_ref,
      after_context->'context_draft_dependencies',after_context->'context_evidence_unavailable',
      after_context->'work_goal',after_context->'done_when')
    is distinct from row(old.title,old.detail,old.result,old.draft_sections,old.agent,old.mailbox_id,old.source_email,old.source_ref,
      before_context->'context_draft_dependencies',before_context->'context_evidence_unavailable',
      before_context->'work_goal',before_context->'done_when') then
    new.approval_revision := gen_random_uuid();
  end if;
  if row(new.title,new.detail,new.agent,after_context->'work_goal',after_context->'done_when')
    is distinct from row(old.title,old.detail,old.agent,before_context->'work_goal',before_context->'done_when') then
    new.resume_question_id := null;
  end if;
  return new;
end;
$$;
