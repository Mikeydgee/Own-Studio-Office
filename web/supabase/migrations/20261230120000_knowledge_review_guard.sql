-- Knowledge review hardening.
-- 1. A document or revision body must contain real text (not only whitespace).
-- 2. A rejection must record a reason (3 to 800 characters). Approvals keep
--    the note optional. Only an enabled MFA-verified owner can decide.

create or replace function public.studio_create_document(
  doc_title text, doc_kind text, doc_body text, doc_note text, doc_task uuid default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  created uuid;
begin
  if (select auth.uid()) is null or (select auth.jwt() ->> 'aal') is distinct from 'aal2' then return null; end if;
  if not exists (
    select 1 from public.studio_members m where m.user_id = (select auth.uid()) and m.enabled
  ) then return null; end if;
  if doc_title is null or char_length(btrim(doc_title)) not between 1 and 160 then return null; end if;
  if doc_kind is null or doc_kind not in ('policy', 'terms', 'process', 'template', 'guide') then return null; end if;
  if doc_body is null or char_length(doc_body) > 20000 or regexp_replace(doc_body, '[[:space:]]', '', 'g') = '' then return null; end if;
  if doc_note is null or char_length(btrim(doc_note)) not between 3 and 400 then return null; end if;
  if doc_task is not null and not exists (select 1 from public.studio_tasks t where t.id = doc_task) then return null; end if;

  insert into public.studio_documents (title, kind, source_task, submitted_by)
  values (btrim(doc_title), doc_kind, doc_task, (select auth.uid()))
  returning id into created;

  insert into public.studio_document_revisions (document_id, revision, body, change_note, status, submitted_by)
  values (created, 1, doc_body, btrim(doc_note), 'needs_review', (select auth.uid()));
  return created;
end;
$$;

create or replace function public.studio_revise_document(doc uuid, doc_body text, doc_note text)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  member_role text;
  doc_owner uuid;
  doc_version integer;
  next_revision integer;
begin
  if (select auth.uid()) is null or (select auth.jwt() ->> 'aal') is distinct from 'aal2' then return null; end if;
  select m.role into member_role from public.studio_members m
    where m.user_id = (select auth.uid()) and m.enabled;
  if member_role is null then return null; end if;

  select d.submitted_by, d.version into doc_owner, doc_version
    from public.studio_documents d where d.id = doc for update;
  if not found then return null; end if;
  if doc_version = 0 and doc_owner is distinct from (select auth.uid()) and member_role <> 'owner' then return null; end if;
  if doc_body is null or char_length(doc_body) > 20000 or regexp_replace(doc_body, '[[:space:]]', '', 'g') = '' then return null; end if;
  if doc_note is null or char_length(btrim(doc_note)) not between 3 and 400 then return null; end if;
  if exists (
    select 1 from public.studio_document_revisions r
    where r.document_id = doc and r.status = 'needs_review'
  ) then return null; end if;

  select coalesce(max(r.revision), 0) + 1 into next_revision
    from public.studio_document_revisions r where r.document_id = doc;
  insert into public.studio_document_revisions
    (document_id, revision, body, change_note, status, submitted_by)
  values (doc, next_revision, doc_body, btrim(doc_note), 'needs_review', (select auth.uid()));
  update public.studio_documents d
    set status = case when d.version = 0 then 'needs_review' else d.status end,
        review_note = null, updated_at = now()
    where d.id = doc;
  return next_revision;
end;
$$;

create or replace function studio_private.review_document(doc uuid, rev integer, decision text, note text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  target public.studio_document_revisions%rowtype;
  clean_note text := nullif(regexp_replace(coalesce(note, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
begin
  if (select auth.uid()) is null or (select auth.jwt() ->> 'aal') is distinct from 'aal2' then return false; end if;
  if not exists (
    select 1 from public.studio_members m
    where m.user_id = (select auth.uid()) and m.enabled and m.role = 'owner'
  ) then return false; end if;
  if decision is null or decision not in ('approve', 'reject') then return false; end if;
  if char_length(coalesce(note, '')) > 800 then return false; end if;
  if decision = 'reject' and (clean_note is null or char_length(clean_note) < 3) then return false; end if;

  select r.* into target from public.studio_document_revisions r
    where r.document_id = doc and r.revision = rev and r.status = 'needs_review'
    for update;
  if not found then return false; end if;

  if decision = 'approve' then
    update public.studio_document_revisions r set status = 'superseded'
      where r.document_id = doc and r.status = 'approved';
    update public.studio_document_revisions r
      set status = 'approved', approved_by = (select auth.uid()), approved_at = now(), review_note = clean_note
      where r.id = target.id;
    update public.studio_documents d
      set status = 'approved', version = rev, review_note = clean_note, updated_at = now()
      where d.id = doc;
  else
    update public.studio_document_revisions r
      set status = 'rejected', review_note = clean_note where r.id = target.id;
    update public.studio_documents d
      set status = case when d.version = 0 then 'rejected' else 'approved' end,
          review_note = clean_note, updated_at = now()
      where d.id = doc;
  end if;
  return true;
end;
$$;

revoke all on function public.studio_create_document(text, text, text, text, uuid),
  public.studio_revise_document(uuid, text, text),
  studio_private.review_document(uuid, integer, text, text)
  from public, anon, authenticated;
grant execute on function public.studio_create_document(text, text, text, text, uuid),
  public.studio_revise_document(uuid, text, text),
  studio_private.review_document(uuid, integer, text, text)
  to authenticated;
