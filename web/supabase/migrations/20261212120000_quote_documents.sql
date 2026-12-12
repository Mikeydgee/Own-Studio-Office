-- Quote documents: a stored, versioned PDF for the quote on an enquiry.
-- A quote email becomes a fourth source on the approved-email queue. Every
-- change is additive, so existing rows stay valid.

create table public.studio_quote_documents (
  id uuid primary key,
  enquiry_id uuid not null references public.studio_enquiries(enquiry_id) on delete cascade,
  version integer not null check (version between 1 and 999),
  client_name text not null check (char_length(btrim(client_name)) between 1 and 120),
  project_title text not null check (char_length(btrim(project_title)) between 1 and 160),
  scope text not null check (char_length(btrim(scope)) between 1 and 2000),
  line_items jsonb not null check (jsonb_typeof(line_items) = 'array'
    and jsonb_array_length(line_items) between 1 and 12),
  total_pence integer not null check (total_pence between 0 and 100000000),
  sent_on date not null check (isfinite(sent_on)),
  valid_until date not null check (isfinite(valid_until)),
  storage_path text not null unique check (storage_path ~ '^quotes/[a-f0-9-]{36}/[a-f0-9-]{36}\.pdf$'),
  sha256 text not null check (sha256 ~ '^[a-f0-9]{64}$'),
  bytes integer not null check (bytes between 1 and 1048576),
  status text not null default 'draft' check (status in ('draft', 'queued', 'sent', 'attention')),
  queued_at timestamptz,
  sent_at timestamptz,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (enquiry_id, version),
  check (valid_until >= sent_on)
);
create index studio_quote_documents_enquiry_idx on public.studio_quote_documents (enquiry_id, version desc);

alter table public.studio_quote_documents enable row level security;
revoke all on public.studio_quote_documents from public, anon, authenticated;
grant select on public.studio_quote_documents to authenticated;
grant all on public.studio_quote_documents to service_role;
create policy studio_quote_documents_owner on public.studio_quote_documents
  for select to authenticated using ((select studio_private.project_staff(true)));

-- The queue now has four possible sources. A quote version is sent once.
alter table public.studio_outbox
  add column quote_document_id uuid references public.studio_quote_documents(id) on delete cascade;
alter table public.studio_outbox drop constraint studio_outbox_one_subject;
alter table public.studio_outbox add constraint studio_outbox_one_subject check (
  (task_id is not null)::integer + (question_id is not null)::integer
  + (followup_id is not null)::integer + (quote_document_id is not null)::integer = 1
);
create unique index studio_outbox_quote_once on public.studio_outbox (quote_document_id)
  where quote_document_id is not null;

create or replace function studio_private.sync_outreach_state()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.question_id is not null and new.status in ('sent', 'attention') then
    update public.studio_questions
    set reply_status = case new.status when 'sent' then 'sent' else 'attention' end,
        reply_sent_at = case when new.status = 'sent' then coalesce(new.sent_at, now()) else reply_sent_at end,
        updated_at = now()
    where id = new.question_id;
  elsif new.followup_id is not null and new.status in ('sent', 'attention') then
    update public.studio_followups
    set message_status = case new.status when 'sent' then 'sent' else 'attention' end,
        message_sent_at = case when new.status = 'sent' then coalesce(new.sent_at, now()) else message_sent_at end,
        updated_at = now()
    where id = new.followup_id;
  elsif new.quote_document_id is not null and new.status in ('sent', 'attention') then
    update public.studio_quote_documents
    set status = case new.status when 'sent' then 'sent' else 'attention' end,
        sent_at = case when new.status = 'sent' then coalesce(new.sent_at, now()) else sent_at end
    where id = new.quote_document_id;
  end if;
  return new;
end;
$$;
revoke all on function studio_private.sync_outreach_state() from public, anon, authenticated;

-- The app renders the PDF, uploads it, then records this row. The app picks
-- the next version so the PDF carries the same number; the unique rule below
-- rejects a collision from two saves at the same moment.
create function public.studio_create_quote_document(
  doc uuid, doc_version integer, e uuid, doc_client text, doc_title text, doc_scope text,
  doc_items jsonb, doc_sent date, doc_valid date, doc_path text, doc_digest text, doc_bytes integer
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  computed_total integer;
begin
  if not coalesce(studio_private.project_staff(true), false) then return null; end if;
  if doc is null or e is null then return null; end if;
  if doc_version is null or doc_version not between 1 and 999 then return null; end if;
  if doc_client is null or char_length(btrim(doc_client)) not between 1 and 120 then return null; end if;
  if doc_title is null or char_length(btrim(doc_title)) not between 1 and 160 then return null; end if;
  if doc_scope is null or char_length(btrim(doc_scope)) not between 1 and 2000 then return null; end if;
  if doc_items is null or jsonb_typeof(doc_items) <> 'array'
    or jsonb_array_length(doc_items) not between 1 and 12 then return null; end if;
  if doc_sent is null or not isfinite(doc_sent) or doc_valid is null or not isfinite(doc_valid)
    or doc_valid < doc_sent then return null; end if;
  if doc_path is null or doc_path !~ '^quotes/[a-f0-9-]{36}/[a-f0-9-]{36}\.pdf$' then return null; end if;
  if doc_digest is null or doc_digest !~ '^[a-f0-9]{64}$'
    or doc_bytes is null or doc_bytes not between 1 and 1048576 then return null; end if;

  if exists (
    select 1 from jsonb_array_elements(doc_items) item
    where jsonb_typeof(item) <> 'object'
      or jsonb_typeof(item -> 'description') is distinct from 'string'
      or char_length(btrim(item ->> 'description')) not between 1 and 200
      or jsonb_typeof(item -> 'amount_pence') is distinct from 'number'
      or (item ->> 'amount_pence')::numeric not between 0 and 100000000
  ) then return null; end if;

  select sum((item ->> 'amount_pence')::integer) into computed_total
  from jsonb_array_elements(doc_items) item;
  if computed_total is null or computed_total not between 0 and 100000000 then return null; end if;

  if not exists (select 1 from public.studio_enquiries where enquiry_id = e) then return null; end if;

  -- The version comes from the app so the PDF can carry the same number. The
  -- unique (enquiry_id, version) rule rejects a collision.
  insert into public.studio_quote_documents
    (id, enquiry_id, version, client_name, project_title, scope, line_items, total_pence,
     sent_on, valid_until, storage_path, sha256, bytes, created_by)
  values (doc, e, doc_version, btrim(doc_client), btrim(doc_title), btrim(doc_scope), doc_items,
    computed_total, doc_sent, doc_valid, doc_path, doc_digest, doc_bytes, (select auth.uid()));

  return jsonb_build_object('id', doc, 'version', doc_version, 'total_pence', computed_total);
end;
$$;

create function public.studio_queue_quote_document(
  doc uuid, q_recipient text, q_subject text, q_body text
) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  if doc is null then return false; end if;
  if q_recipient is null or char_length(btrim(q_recipient)) not between 3 and 254
    or btrim(q_recipient) !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$' then return false; end if;
  if q_subject is null or char_length(btrim(q_subject)) not between 1 and 160
    or btrim(q_subject) ~ '[[:cntrl:]]' then return false; end if;
  if q_body is null or char_length(btrim(q_body)) not between 1 and 10000 then return false; end if;

  perform 1 from public.studio_quote_documents d
  where d.id = doc and d.status <> 'sent' for update;
  if not found then return false; end if;

  insert into public.studio_outbox (quote_document_id, recipient, subject, body, approved_by)
  values (doc, lower(btrim(q_recipient)), btrim(q_subject), btrim(q_body), (select auth.uid()));

  update public.studio_quote_documents
  set status = 'queued', queued_at = now()
  where id = doc;
  return true;
exception when unique_violation then
  return false;
end;
$$;

revoke all on function public.studio_create_quote_document(uuid, integer, uuid, text, text, text, jsonb, date, date, text, text, integer),
  public.studio_queue_quote_document(uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.studio_create_quote_document(uuid, integer, uuid, text, text, text, jsonb, date, date, text, text, integer),
  public.studio_queue_quote_document(uuid, text, text, text)
  to authenticated, service_role;

-- Short studio notes, added from the quick-add box on any screen.
create table public.studio_notes (
  id uuid primary key default gen_random_uuid(),
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  project_id uuid references public.studio_projects(id) on delete cascade,
  customer_name text check (char_length(btrim(customer_name)) between 1 and 120),
  customer_email text check (customer_email ~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$'),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index studio_notes_recent_idx on public.studio_notes (created_at desc);
create index studio_notes_project_idx on public.studio_notes (project_id) where project_id is not null;

alter table public.studio_notes enable row level security;
revoke all on public.studio_notes from public, anon, authenticated;
grant select on public.studio_notes to authenticated;
grant all on public.studio_notes to service_role;
create policy studio_notes_read on public.studio_notes
  for select to authenticated using ((select studio_private.project_staff()));

create function public.studio_add_note(
  note_body text, note_project uuid, note_name text, note_email text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  created uuid;
begin
  if not coalesce(studio_private.project_staff(), false) then return null; end if;
  if note_body is null or char_length(btrim(note_body)) not between 1 and 2000 then return null; end if;
  if note_name is not null and char_length(btrim(note_name)) not between 1 and 120 then return null; end if;
  if note_email is not null and (char_length(btrim(note_email)) > 254
    or btrim(note_email) !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$') then return null; end if;
  if note_project is not null and not exists (select 1 from public.studio_projects p where p.id = note_project) then
    return null;
  end if;

  insert into public.studio_notes (body, project_id, customer_name, customer_email, created_by)
  values (btrim(note_body), note_project, nullif(btrim(note_name), ''), nullif(btrim(note_email), ''),
    (select auth.uid()))
  returning id into created;
  return created;
end;
$$;

revoke all on function public.studio_add_note(text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.studio_add_note(text, uuid, text, text) to authenticated, service_role;
