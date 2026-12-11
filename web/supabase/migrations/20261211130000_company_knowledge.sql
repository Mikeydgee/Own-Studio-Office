-- Company policy, terms and process documents live in the Desk database, never
-- in the website repository. Every new document and every revision needs the
-- owner's approval before agents may use it.

alter table public.studio_tasks drop constraint studio_tasks_agent_check;
alter table public.studio_tasks add constraint studio_tasks_agent_check
  check (agent in ('michael', 'pam', 'meredith', 'oscar', 'nick', 'iris'));

create table public.studio_documents (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 160),
  kind text not null check (kind in ('policy', 'terms', 'process', 'template', 'guide')),
  status text not null default 'needs_review' check (status in ('needs_review', 'approved', 'rejected')),
  version integer not null default 0 check (version >= 0),
  review_note text check (char_length(review_note) <= 800),
  source_task uuid references public.studio_tasks(id) on delete set null,
  submitted_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.studio_document_revisions (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.studio_documents(id) on delete cascade,
  revision integer not null check (revision > 0),
  body text not null check (char_length(body) between 1 and 20000),
  change_note text not null check (char_length(btrim(change_note)) between 3 and 400),
  status text not null default 'needs_review' check (status in ('needs_review', 'approved', 'rejected', 'superseded')),
  submitted_by uuid default auth.uid() references auth.users(id) on delete set null,
  submitted_at timestamptz not null default now(),
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  review_note text check (char_length(review_note) <= 800),
  unique (document_id, revision)
);

create index studio_documents_review_idx on public.studio_documents (status, updated_at desc);
create index studio_document_revisions_doc_idx on public.studio_document_revisions (document_id, revision desc);

alter table public.studio_documents enable row level security;
alter table public.studio_document_revisions enable row level security;
revoke all on public.studio_documents, public.studio_document_revisions from public, anon, authenticated;
grant select on public.studio_documents, public.studio_document_revisions to authenticated;
grant all on public.studio_documents, public.studio_document_revisions to service_role;

-- Staff see approved documents and their own submissions. Owners see everything.
create policy studio_documents_read on public.studio_documents for select to authenticated
using (
  (select auth.jwt() ->> 'aal') = 'aal2'
  and (
    status = 'approved' or submitted_by = (select auth.uid())
    or exists (
      select 1 from public.studio_members m
      where m.user_id = (select auth.uid()) and m.enabled and m.role = 'owner'
    )
  )
);

create policy studio_document_revisions_read on public.studio_document_revisions for select to authenticated
using (
  (select auth.jwt() ->> 'aal') = 'aal2'
  and (
    status = 'approved' or submitted_by = (select auth.uid())
    or exists (
      select 1 from public.studio_members m
      where m.user_id = (select auth.uid()) and m.enabled and m.role = 'owner'
    )
  )
);

-- A new document starts as revision 1, needs review, and is hidden from agents.
create function public.studio_create_document(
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
  if doc_body is null or char_length(doc_body) not between 1 and 20000 then return null; end if;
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

-- A revision keeps the approved copy in use while the new text waits for review.
create function public.studio_revise_document(doc uuid, doc_body text, doc_note text)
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
  if doc_body is null or char_length(doc_body) not between 1 and 20000 then return null; end if;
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

-- Only an owner approves or rejects. Approval moves the document to general use.
create function studio_private.review_document(doc uuid, rev integer, decision text, note text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  target public.studio_document_revisions%rowtype;
begin
  if (select auth.uid()) is null or (select auth.jwt() ->> 'aal') is distinct from 'aal2' then return false; end if;
  if not exists (
    select 1 from public.studio_members m
    where m.user_id = (select auth.uid()) and m.enabled and m.role = 'owner'
  ) then return false; end if;
  if decision is null or decision not in ('approve', 'reject') then return false; end if;
  if note is not null and char_length(note) > 800 then return false; end if;

  select r.* into target from public.studio_document_revisions r
    where r.document_id = doc and r.revision = rev and r.status = 'needs_review'
    for update;
  if not found then return false; end if;

  if decision = 'approve' then
    update public.studio_document_revisions r set status = 'superseded'
      where r.document_id = doc and r.status = 'approved';
    update public.studio_document_revisions r
      set status = 'approved', approved_by = (select auth.uid()), approved_at = now(), review_note = note
      where r.id = target.id;
    update public.studio_documents d
      set status = 'approved', version = rev, review_note = note, updated_at = now()
      where d.id = doc;
  else
    update public.studio_document_revisions r
      set status = 'rejected', review_note = note where r.id = target.id;
    update public.studio_documents d
      set status = case when d.version = 0 then 'rejected' else 'approved' end,
          review_note = note, updated_at = now()
      where d.id = doc;
  end if;
  return true;
end;
$$;

create function public.studio_review_document(doc uuid, rev integer, decision text, note text)
returns boolean language sql security invoker set search_path = '' as $$
  select studio_private.review_document(doc, rev, decision, note);
$$;

-- Agents search approved documents only.
create function public.studio_search_documents(term text)
returns table (id uuid, title text, kind text, revision integer, body text, approved_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  select d.id, d.title, d.kind, r.revision, r.body, r.approved_at
  from public.studio_documents d
  join public.studio_document_revisions r
    on r.document_id = d.id and r.revision = d.version and r.status = 'approved'
  where d.status = 'approved'
    and (
      coalesce(btrim(term), '') = ''
      or d.title ilike '%' || btrim(term) || '%'
      or r.body ilike '%' || btrim(term) || '%'
    )
  order by d.updated_at desc
  limit 20;
$$;

revoke all on function public.studio_create_document(text, text, text, text, uuid),
  public.studio_revise_document(uuid, text, text),
  studio_private.review_document(uuid, integer, text, text),
  public.studio_review_document(uuid, integer, text, text),
  public.studio_search_documents(text)
  from public, anon, authenticated;
grant execute on function public.studio_create_document(text, text, text, text, uuid),
  public.studio_revise_document(uuid, text, text),
  studio_private.review_document(uuid, integer, text, text),
  public.studio_review_document(uuid, integer, text, text),
  public.studio_search_documents(text)
  to authenticated;
grant execute on function public.studio_search_documents(text) to service_role;

-- A decision can be forwarded to the documentation writer as a normal task.
create function public.studio_queue_document_task(source uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  created uuid;
  source_task public.studio_tasks%rowtype;
begin
  if (select auth.uid()) is null or (select auth.jwt() ->> 'aal') is distinct from 'aal2' then return null; end if;
  if not exists (
    select 1 from public.studio_members m where m.user_id = (select auth.uid()) and m.enabled
  ) then return null; end if;
  select t.* into source_task from public.studio_tasks t
    where t.id = source and t.status in ('review', 'done');
  if not found then return null; end if;
  insert into public.studio_tasks (title, detail, lane, agent, source_ref, created_by)
  values (
    left('Document the decision: ' || source_task.title, 160),
    left('Source task ' || source_task.id || E'\n\nResult:\n' || coalesce(source_task.result, source_task.detail), 8000),
    'Studio', 'iris', 'knowledge', (select auth.uid())
  ) returning id into created;
  return created;
end;
$$;

revoke all on function public.studio_queue_document_task(uuid) from public, anon, authenticated;
grant execute on function public.studio_queue_document_task(uuid) to authenticated;
