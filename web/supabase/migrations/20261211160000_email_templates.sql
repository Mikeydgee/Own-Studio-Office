-- Reusable email templates for studio communication. A template and every
-- revision need the owner's approval before it can send from a task. The
-- rendered text and template version are recorded on the approved email.

create table public.studio_email_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  use_case text not null check (use_case in ('enquiry_reply', 'consultation', 'quote',
    'project_update', 'payment', 'handover', 'general')),
  status text not null default 'needs_review' check (status in ('needs_review', 'approved', 'rejected')),
  version integer not null default 0 check (version >= 0),
  review_note text check (char_length(review_note) <= 800),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.studio_email_template_revisions (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null references public.studio_email_templates(id) on delete cascade,
  revision integer not null check (revision > 0),
  subject text not null check (char_length(subject) between 1 and 160 and subject !~ '[[:cntrl:]]'),
  body text not null check (char_length(body) between 1 and 10000),
  change_note text not null check (char_length(btrim(change_note)) between 3 and 400),
  status text not null default 'needs_review' check (status in ('needs_review', 'approved', 'rejected', 'superseded')),
  submitted_by uuid default auth.uid() references auth.users(id) on delete set null,
  submitted_at timestamptz not null default now(),
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  review_note text check (char_length(review_note) <= 800),
  unique (template_id, revision)
);

create index studio_email_templates_review_idx on public.studio_email_templates (status, updated_at desc);
create index studio_email_template_revisions_doc_idx on public.studio_email_template_revisions (template_id, revision desc);

alter table public.studio_email_templates enable row level security;
alter table public.studio_email_template_revisions enable row level security;
revoke all on public.studio_email_templates, public.studio_email_template_revisions from public, anon, authenticated;
grant select on public.studio_email_templates, public.studio_email_template_revisions to authenticated;
grant all on public.studio_email_templates, public.studio_email_template_revisions to service_role;

-- Staff see approved templates and their own drafts. Owners see everything.
create policy studio_email_templates_read on public.studio_email_templates for select to authenticated
using (
  (select auth.jwt() ->> 'aal') = 'aal2'
  and (
    status = 'approved' or created_by = (select auth.uid())
    or exists (
      select 1 from public.studio_members m
      where m.user_id = (select auth.uid()) and m.enabled and m.role = 'owner'
    )
  )
);

create policy studio_email_template_revisions_read on public.studio_email_template_revisions for select to authenticated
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

-- A new template starts as revision 1 and needs review.
create function public.studio_create_email_template(
  tpl_name text, tpl_use_case text, tpl_subject text, tpl_body text, tpl_note text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  created uuid;
begin
  if (select auth.uid()) is null or (select auth.jwt() ->> 'aal') is distinct from 'aal2' then return null; end if;
  if not exists (
    select 1 from public.studio_members m where m.user_id = (select auth.uid()) and m.enabled
  ) then return null; end if;
  if tpl_name is null or char_length(btrim(tpl_name)) not between 1 and 120 then return null; end if;
  if tpl_use_case is null or tpl_use_case not in ('enquiry_reply', 'consultation', 'quote',
    'project_update', 'payment', 'handover', 'general') then return null; end if;
  if tpl_subject is null or char_length(tpl_subject) not between 1 and 160
    or tpl_subject ~ '[[:cntrl:]]' then return null; end if;
  if tpl_body is null or char_length(tpl_body) not between 1 and 10000 then return null; end if;
  if tpl_note is null or char_length(btrim(tpl_note)) not between 3 and 400 then return null; end if;
  if position('{{' in regexp_replace(tpl_subject, '\{\{[a-z][a-z0-9_]{0,39}\}\}', '', 'g')) > 0 then return null; end if;
  if position('{{' in regexp_replace(tpl_body, '\{\{[a-z][a-z0-9_]{0,39}\}\}', '', 'g')) > 0 then return null; end if;
  if (select count(distinct t.token[1]) from regexp_matches(
    tpl_subject || E'\n' || tpl_body, '\{\{([a-z][a-z0-9_]{0,39})\}\}', 'g') as t(token)) > 20 then return null; end if;

  insert into public.studio_email_templates (name, use_case, created_by)
  values (btrim(tpl_name), tpl_use_case, (select auth.uid()))
  returning id into created;

  insert into public.studio_email_template_revisions
    (template_id, revision, subject, body, change_note, status, submitted_by)
  values (created, 1, tpl_subject, tpl_body, btrim(tpl_note), 'needs_review', (select auth.uid()));
  return created;
end;
$$;

-- The approved copy stays available to send while a revision waits for review.
create function public.studio_revise_email_template(
  tpl uuid, tpl_subject text, tpl_body text, tpl_note text
) returns integer language plpgsql security definer set search_path = '' as $$
declare
  member_role text;
  tpl_owner uuid;
  tpl_version integer;
  next_revision integer;
begin
  if (select auth.uid()) is null or (select auth.jwt() ->> 'aal') is distinct from 'aal2' then return null; end if;
  select m.role into member_role from public.studio_members m
    where m.user_id = (select auth.uid()) and m.enabled;
  if member_role is null then return null; end if;

  select d.created_by, d.version into tpl_owner, tpl_version
    from public.studio_email_templates d where d.id = tpl for update;
  if not found then return null; end if;
  if tpl_version = 0 and tpl_owner is distinct from (select auth.uid()) and member_role <> 'owner' then return null; end if;
  if tpl_subject is null or char_length(tpl_subject) not between 1 and 160
    or tpl_subject ~ '[[:cntrl:]]' then return null; end if;
  if tpl_body is null or char_length(tpl_body) not between 1 and 10000 then return null; end if;
  if tpl_note is null or char_length(btrim(tpl_note)) not between 3 and 400 then return null; end if;
  if position('{{' in regexp_replace(tpl_subject, '\{\{[a-z][a-z0-9_]{0,39}\}\}', '', 'g')) > 0 then return null; end if;
  if position('{{' in regexp_replace(tpl_body, '\{\{[a-z][a-z0-9_]{0,39}\}\}', '', 'g')) > 0 then return null; end if;
  if (select count(distinct t.token[1]) from regexp_matches(
    tpl_subject || E'\n' || tpl_body, '\{\{([a-z][a-z0-9_]{0,39})\}\}', 'g') as t(token)) > 20 then return null; end if;
  if exists (
    select 1 from public.studio_email_template_revisions r
    where r.template_id = tpl and r.status = 'needs_review'
  ) then return null; end if;

  select coalesce(max(r.revision), 0) + 1 into next_revision
    from public.studio_email_template_revisions r where r.template_id = tpl;
  insert into public.studio_email_template_revisions
    (template_id, revision, subject, body, change_note, status, submitted_by)
  values (tpl, next_revision, tpl_subject, tpl_body, btrim(tpl_note), 'needs_review', (select auth.uid()));
  update public.studio_email_templates d
    set status = case when d.version = 0 then 'needs_review' else d.status end,
        review_note = null, updated_at = now()
    where d.id = tpl;
  return next_revision;
end;
$$;

-- Only an owner approves or rejects a template revision.
create function studio_private.review_email_template(tpl uuid, rev integer, decision text, note text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  target public.studio_email_template_revisions%rowtype;
begin
  if (select auth.uid()) is null or (select auth.jwt() ->> 'aal') is distinct from 'aal2' then return false; end if;
  if not exists (
    select 1 from public.studio_members m
    where m.user_id = (select auth.uid()) and m.enabled and m.role = 'owner'
  ) then return false; end if;
  if decision is null or decision not in ('approve', 'reject') then return false; end if;
  if note is not null and char_length(note) > 800 then return false; end if;

  select r.* into target from public.studio_email_template_revisions r
    where r.template_id = tpl and r.revision = rev and r.status = 'needs_review'
    for update;
  if not found then return false; end if;

  if decision = 'approve' then
    update public.studio_email_template_revisions r set status = 'superseded'
      where r.template_id = tpl and r.status = 'approved';
    update public.studio_email_template_revisions r
      set status = 'approved', approved_by = (select auth.uid()), approved_at = now(), review_note = note
      where r.id = target.id;
    update public.studio_email_templates d
      set status = 'approved', version = rev, review_note = note, updated_at = now()
      where d.id = tpl;
  else
    update public.studio_email_template_revisions r
      set status = 'rejected', review_note = note where r.id = target.id;
    update public.studio_email_templates d
      set status = case when d.version = 0 then 'rejected' else 'approved' end,
          review_note = note, updated_at = now()
      where d.id = tpl;
  end if;
  return true;
end;
$$;

create function public.studio_review_email_template(tpl uuid, rev integer, decision text, note text)
returns boolean language sql security invoker set search_path = '' as $$
  select studio_private.review_email_template(tpl, rev, decision, note);
$$;

-- Record which approved template produced an email.
alter table public.studio_outbox
  add column template_id uuid references public.studio_email_templates(id) on delete set null,
  add column template_version integer check (template_version > 0);

-- The owner approves the exact rendered message. Every field must be filled,
-- and the stored text is rendered again from the approved revision.
create function public.studio_queue_template_mail(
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

revoke all on function public.studio_create_email_template(text, text, text, text, text),
  public.studio_revise_email_template(uuid, text, text, text),
  studio_private.review_email_template(uuid, integer, text, text),
  public.studio_review_email_template(uuid, integer, text, text),
  public.studio_queue_template_mail(uuid, uuid, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.studio_create_email_template(text, text, text, text, text),
  public.studio_revise_email_template(uuid, text, text, text),
  studio_private.review_email_template(uuid, integer, text, text),
  public.studio_review_email_template(uuid, integer, text, text),
  public.studio_queue_template_mail(uuid, uuid, text, jsonb)
  to authenticated;
