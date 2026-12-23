-- F06: make the approval inbox point at real pending revisions and let an
-- owner approval advance the named source once. Non-approval decisions remain
-- record-only notes. Stale revisions are refused and leave the item pending.

-- The index reads client variations for the pending list. Staff may read them
-- under the live-session gate; the existing RPCs stay the write path.
grant select on public.studio_client_variations to authenticated;
drop policy if exists studio_client_variations_staff_read on public.studio_client_variations;
create policy studio_client_variations_staff_read on public.studio_client_variations
  for select to authenticated using ((select studio_private.rollout_staff()));

create or replace view public.studio_approval_index with (security_invoker = true) as
select 'task:' || t.id::text as source_key, 'task'::text as kind, t.id as source_id,
  1 as version, t.due_at, t.owner_only, t.status as state, t.created_at
from public.studio_tasks t
where t.status = 'review'
union all
select 'document:' || d.id::text, 'document', d.id, r.revision, null::timestamptz, false, d.status, d.created_at
from public.studio_documents d
join lateral (
  select max(revision) as revision from public.studio_document_revisions r
  where r.document_id = d.id and r.status = 'needs_review'
) r on r.revision is not null
union all
select 'email_template:' || e.id::text, 'email_template', e.id, r.revision, null::timestamptz, false, e.status, e.created_at
from public.studio_email_templates e
join lateral (
  select max(revision) as revision from public.studio_email_template_revisions r
  where r.template_id = e.id and r.status = 'needs_review'
) r on r.revision is not null
union all
select 'variation:' || v.id::text, 'variation', v.id, 1, null::timestamptz, false, v.status, v.requested_at
from public.studio_client_variations v
where v.status in ('requested', 'quoted')
union all
select 'sourcing:' || s.id::text, 'sourcing', s.id, s.terms_revision, null::timestamptz, false, s.status, s.created_at
from public.studio_sourcing_items s
where s.status = 'proposed' and s.voided_at is null;

-- Apply the source transition for an accepted owner approval. The caller still
-- records the approval receipt and consumes the confirmation. Returns
-- 'applied' when the named live revision moved, or 'stale' when it changed.
create function public.studio_approval_apply_source(
  p_subject text, p_version integer, p_decision text
) returns text language plpgsql security definer set search_path = '' as $$
declare
  kind text;
  target_id uuid;
  revision integer;
  target_project uuid;
  applied boolean;
begin
  if (select auth.uid()) is null then return 'stale'; end if;
  if not coalesce(studio_private.rollout_owner(), false) then
    raise exception 'Owner approval required' using errcode = '42501';
  end if;
  if p_decision is distinct from 'approve' then return 'unsupported'; end if;
  kind := split_part(coalesce(p_subject, ''), ':', 1);
  begin
    target_id := substr(p_subject, length(kind) + 2)::uuid;
  exception when others then
    return 'stale';
  end;

  if kind = 'task' then
    update public.studio_tasks set status = 'done'
      where id = target_id and status = 'review' and p_version = 1;
    return case when found then 'applied' else 'stale' end;
  end if;

  if kind = 'document' then
    select max(r.revision) into revision from public.studio_document_revisions r
      where r.document_id = target_id and r.status = 'needs_review';
    if revision is null or revision <> p_version then return 'stale'; end if;
    applied := studio_private.review_document(target_id, p_version, 'approve', 'Approved in the owner approvals inbox.');
    return case when applied then 'applied' else 'stale' end;
  end if;

  if kind = 'email_template' then
    select max(r.revision) into revision from public.studio_email_template_revisions r
      where r.template_id = target_id and r.status = 'needs_review';
    if revision is null or revision <> p_version then return 'stale'; end if;
    applied := studio_private.review_email_template(target_id, p_version, 'approve', 'Approved in the owner approvals inbox.');
    return case when applied then 'applied' else 'stale' end;
  end if;

  if kind = 'variation' then
    update public.studio_client_variations set status = 'accepted'
      where id = target_id and status in ('requested', 'quoted') and p_version = 1;
    return case when found then 'applied' else 'stale' end;
  end if;

  if kind = 'sourcing' then
    select i.project_id into target_project from public.studio_sourcing_items i
      where i.id = target_id and i.terms_revision = p_version and i.status = 'proposed' and i.voided_at is null
      for update;
    if not found then return 'stale'; end if;
    applied := studio_private.record_sourcing_decision(
      target_project, target_id, p_version, 'approved', 'Studio Desk owner',
      'Approved in the owner approvals inbox.', 'studio', (select auth.uid())
    );
    return case when applied then 'applied' else 'stale' end;
  end if;

  return 'unsupported';
end;
$$;

revoke all on function public.studio_approval_apply_source(text, integer, text) from public, anon, authenticated;
grant execute on function public.studio_approval_apply_source(text, integer, text) to authenticated;
