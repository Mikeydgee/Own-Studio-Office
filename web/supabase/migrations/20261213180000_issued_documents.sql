-- Issued documents: every filled studio template becomes a numbered row with
-- the exact PDF bytes that were filed. The queue carries the same document, so
-- a client email can never leave without a stored copy, and the portal can
-- show only the copies the studio actually sent.

create table public.studio_issued_documents (
  id uuid primary key,
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  template_key text not null check (template_key ~ '^[a-z][a-z0-9_]{1,60}$'),
  template_title text not null check (char_length(btrim(template_title)) between 1 and 120),
  number text not null unique check (number ~ '^OWN-DOC-[0-9]{4}-[0-9]{5}$'),
  version integer not null check (version between 1 and 999),
  client_name text not null check (char_length(btrim(client_name)) between 1 and 160),
  client_email text not null check (
    client_email = lower(client_email) and char_length(client_email) between 3 and 254
    and client_email ~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$'
  ),
  issued_on date not null check (isfinite(issued_on) and issued_on <= (now() at time zone 'Europe/London')::date),
  storage_path text not null unique check (storage_path ~ '^documents/[a-f0-9-]{36}/[a-f0-9-]{36}\.pdf$'),
  sha256 text not null check (sha256 ~ '^[a-f0-9]{64}$'),
  bytes integer not null check (bytes between 1 and 16777216),
  status text not null default 'queued' check (status in ('queued', 'sent', 'attention')),
  queued_at timestamptz not null default now(),
  sent_at timestamptz,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (project_id, template_key, version)
);
create index studio_issued_documents_project_idx
  on public.studio_issued_documents (project_id, issued_on desc, created_at desc);
create index studio_issued_documents_number_idx on public.studio_issued_documents (number);

-- A single global series. The number is the register number, so two projects
-- can never share it.
create sequence public.studio_issued_document_number_seq;

alter table public.studio_issued_documents enable row level security;
revoke all on public.studio_issued_documents from public, anon, authenticated;
revoke all on sequence public.studio_issued_document_number_seq from public, anon, authenticated;
grant select on public.studio_issued_documents to authenticated;
grant all on public.studio_issued_documents to service_role;

-- Money and client documents are owner-only on the studio side.
create policy studio_issued_documents_read on public.studio_issued_documents
  for select to authenticated using ((select studio_private.project_staff(true)));

-- The queue gains a fifth source. One document is sent once.
alter table public.studio_outbox
  add column document_id uuid references public.studio_issued_documents(id) on delete cascade;
alter table public.studio_outbox drop constraint studio_outbox_one_subject;
alter table public.studio_outbox add constraint studio_outbox_one_subject check (
  (task_id is not null)::integer + (question_id is not null)::integer
  + (followup_id is not null)::integer + (quote_document_id is not null)::integer
  + (document_id is not null)::integer = 1
);
create unique index studio_outbox_document_once on public.studio_outbox (document_id)
  where document_id is not null;

-- A send result flows back to the document, so the portal and the project page
-- show the same state as the queue.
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
  elsif new.document_id is not null and new.status in ('sent', 'attention') then
    update public.studio_issued_documents
    set status = case new.status when 'sent' then 'sent' else 'attention' end,
        sent_at = case when new.status = 'sent' then coalesce(new.sent_at, now()) else sent_at end
    where id = new.document_id;
  end if;
  return new;
end;
$$;
revoke all on function studio_private.sync_outreach_state() from public, anon, authenticated;

-- The app renders and uploads the PDF first, then records this row and its
-- queue row together. Either both exist or neither does.
create function public.studio_issue_document(
  p_doc uuid, p_project uuid, p_key text, p_title text, p_client text, p_recipient text,
  p_issued date, p_path text, p_digest text, p_bytes integer,
  p_subject text, p_body text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  created_number text;
  created_version integer;
begin
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then return null; end if;
  if not coalesce(studio_private.project_staff(true), false) then return null; end if;
  if p_doc is null or p_project is null then return null; end if;
  if p_key is null or p_key !~ '^[a-z][a-z0-9_]{1,60}$' then return null; end if;
  if p_title is null or char_length(btrim(p_title)) not between 1 and 120 then return null; end if;
  if p_client is null or char_length(btrim(p_client)) not between 1 and 160 then return null; end if;
  if p_recipient is null or char_length(btrim(p_recipient)) not between 3 and 254
    or lower(btrim(p_recipient)) !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$' then return null; end if;
  if p_issued is null or not isfinite(p_issued)
    or p_issued > (now() at time zone 'Europe/London')::date then return null; end if;
  if p_path is null or p_path !~ '^documents/[a-f0-9-]{36}/[a-f0-9-]{36}\.pdf$' then return null; end if;
  if p_digest is null or p_digest !~ '^[a-f0-9]{64}$'
    or p_bytes is null or p_bytes not between 1 and 16777216 then return null; end if;
  if p_subject is null or char_length(btrim(p_subject)) not between 1 and 160
    or btrim(p_subject) ~ '[[:cntrl:]]' then return null; end if;
  if p_body is null or char_length(btrim(p_body)) not between 1 and 10000 then return null; end if;
  if not exists (select 1 from public.studio_projects where id = p_project) then return null; end if;

  -- One writer per project and template picks the version, so two saves in the
  -- same moment cannot both take version 2.
  perform pg_advisory_xact_lock(hashtext(p_project::text || ':' || p_key));

  select coalesce(max(d.version), 0) + 1 into created_version
  from public.studio_issued_documents d
  where d.project_id = p_project and d.template_key = p_key;
  if created_version is null or created_version > 999 then return null; end if;

  created_number := 'OWN-DOC-' || to_char(p_issued, 'YYYY') || '-'
    || lpad(nextval('public.studio_issued_document_number_seq')::text, 5, '0');

  insert into public.studio_issued_documents
    (id, project_id, template_key, template_title, number, version, client_name, client_email,
     issued_on, storage_path, sha256, bytes, created_by)
  values (p_doc, p_project, p_key, btrim(p_title), created_number, created_version,
    btrim(p_client), lower(btrim(p_recipient)), p_issued, p_path, p_digest, p_bytes, (select auth.uid()));

  insert into public.studio_outbox (document_id, recipient, subject, body, approved_by)
  values (p_doc, lower(btrim(p_recipient)), btrim(p_subject), btrim(p_body), (select auth.uid()));

  return jsonb_build_object(
    'id', p_doc, 'number', created_number, 'version', created_version
  );
end;
$$;

-- The portal sees only sent copies for its own project.
create or replace function public.studio_client_portal(link_hash text)
returns table (portal jsonb)
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'project', jsonb_build_object(
      'title', p.title,
      'current_stage', p.current_stage,
      'progress', p.progress,
      'next_step', l.next_step,
      'payment_status', p.payment_status,
      'signoff_status', p.signoff_status,
      'can_sign', (p.signoff_status = 'pending' and coalesce(p.open_snags, 0) = 0)
    ),
    'updates', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', u.id, 'title', u.title, 'note', u.note, 'image_url', u.image_url, 'created_at', u.created_at
      ) order by u.created_at desc, u.id desc)
      from public.studio_project_updates u
      where u.project_id = p.id and u.visible
    ), '[]'::jsonb),
    'decisions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id, 'title', d.title, 'detail', d.detail, 'needed_by', d.needed_by
      ) order by d.needed_by nulls last, d.created_at desc, d.id desc)
      from public.studio_project_decisions d
      where d.project_id = p.id and d.status = 'open' and d.client_visible
    ), '[]'::jsonb),
    'quote', (
      select jsonb_build_object('version', q.version, 'status', q.status, 'sent_at', q.sent_at)
      from public.studio_quote_documents q
      where p.source_enquiry_id is not null and q.enquiry_id = p.source_enquiry_id
      order by q.version desc
      limit 1
    ),
    'documents', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'number', s.number, 'title', s.template_title, 'version', s.version,
        'issued_on', s.issued_on, 'sent_at', s.sent_at
      ) order by s.sent_at desc nulls last, s.created_at desc)
      from public.studio_issued_documents s
      where s.project_id = p.id and s.status = 'sent'
    ), '[]'::jsonb)
  )
  from public.studio_client_links l
  join public.studio_projects p on p.id = l.project_id
  where l.token_hash = link_hash and l.expires_at > now();
$$;

-- A portal download is only for the link's own project, and only after the
-- studio sent that copy.
create function public.studio_client_document(link_hash text, doc uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('storage_path', s.storage_path, 'number', s.number)
  from public.studio_client_links l
  join public.studio_issued_documents s on s.project_id = l.project_id
  where l.token_hash = link_hash and l.expires_at > now()
    and s.id = doc and s.status = 'sent'
  limit 1;
$$;

revoke all on function public.studio_issue_document(uuid, uuid, text, text, text, text, date, text, text, integer, text, text),
  public.studio_client_document(text, uuid)
  from public, anon, authenticated;
grant execute on function public.studio_issue_document(uuid, uuid, text, text, text, text, date, text, text, integer, text, text)
  to authenticated, service_role;
grant execute on function public.studio_client_document(text, uuid) to service_role;
