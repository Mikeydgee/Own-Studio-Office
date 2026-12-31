-- Named handover owns the canonical completion and aftercare path only when
-- a new, current signed receipt can be completed atomically. No historical
-- receipt, project, follow-up or provider outcome is copied or reclassified.
alter table public.studio_client_handover_receipts
  add constraint studio_client_receipt_project_revision unique (project_id, revision);

alter table public.studio_projects
  add column completion_handover_revision integer,
  add constraint studio_project_named_completion_receipt
    foreign key (id, completion_handover_revision)
    references public.studio_client_handover_receipts(project_id, revision),
  add constraint studio_project_named_completion_shape check (
    completion_handover_revision is null or (
      status = 'completed' and signoff_status is not distinct from 'signed'
      and completed_on is not null and open_snags is not distinct from 0
      and progress = 100 and current_stage = 6
    )
  );

create function studio_private.legacy_completion_followup_exists(p_project uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  -- Closed or unsent rows are evidence too. Any existing old route must be
  -- considered by the owner; history is not moved or deleted to make room.
  select exists (
    select 1 from public.studio_followups f where f.source = 'project'
      and f.source_id = p_project and f.reason in ('check_in', 'referral')
  )
$$;
revoke all on function studio_private.legacy_completion_followup_exists(uuid) from public, anon, authenticated;

create or replace function studio_private.client_handover_ready(p_project uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.studio_projects p where p.id = p_project
    and p.open_snags = 0 and p.status <> 'completed' and p.signoff_status is distinct from 'signed'
    and p.completed_on is null and p.completion_handover_revision is null)
    and not studio_private.legacy_completion_followup_exists(p_project)
    and not exists (select 1 from public.studio_client_snags s where s.project_id=p_project and s.closed_at is null)
    and not exists (select 1 from public.studio_client_variations x where x.project_id=p_project
      and x.status in ('requested','quoted','accepted'))
    and not exists (
      select 1 from public.studio_client_reviews r left join public.studio_client_review_receipts e
        on e.review_id=r.id and e.revision=r.current_revision
      where r.project_id=p_project and e.review_id is null
    )
$$;

-- Serialise a new publication with the legacy signer too. A pack cannot
-- look actionable if legacy closure won while the owner was publishing it.
create function studio_private.fence_handover_publication()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.studio_projects p where p.id = new.project_id for update;
  if not found or not studio_private.client_handover_ready(new.project_id) then
    raise exception 'Named handover is on hold; review project sign-off, known snags and earlier aftercare'
      using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function studio_private.fence_handover_publication() from public, anon, authenticated;
create trigger studio_client_pack_publish_project_lock before insert on public.studio_client_handover
  for each row execute function studio_private.fence_handover_publication();

-- Keep the existing named-client UI and receipt writer. This AFTER trigger
-- takes the project row lock, rechecks current eligibility under that lock,
-- and completes the project in the same transaction as receipt + drafts.
-- Any failed check rolls the new receipt back, rather than showing success.
create function studio_private.complete_project_from_handover()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.studio_projects p where p.id = new.project_id for update;
  if not found
    or new.client_user is distinct from (select auth.uid())
    or not coalesce(studio_private.client_project_member(new.project_id), false)
    or new.completed_on is distinct from (new.signed_at at time zone 'Europe/London')::date
    or not studio_private.client_handover_ready(new.project_id)
    or not exists (
      select 1 from public.studio_client_handover h
      where h.project_id = new.project_id and h.revision = new.revision and h.contact_user = new.client_user
        and not exists (select 1 from public.studio_client_handover newer
          where newer.project_id = h.project_id and newer.revision > h.revision)
        and studio_private.client_handover_snapshot_current(h.project_id, h.issued_at)
    ) then
    raise exception 'Named handover cannot complete this project; ask the studio owner to review sign-off, known snags and earlier aftercare'
      using errcode = '23514';
  end if;

  update public.studio_projects p
  set status = 'completed', signoff_status = 'signed', completed_on = new.completed_on,
      progress = 100, current_stage = 6,
      signoff_note = 'Named client handover acknowledged — ' || new.client_name,
      completion_handover_revision = new.revision
  where p.id = new.project_id;
  return new;
end;
$$;
revoke all on function studio_private.complete_project_from_handover() from public, anon, authenticated;
create trigger studio_client_receipt_completes_project after insert on public.studio_client_handover_receipts
  for each row execute function studio_private.complete_project_from_handover();

-- The record carries the selected completion route. Project updates already
-- lock the target row. Do not lock the viewer row here: the named signer may
-- hold it while waiting for the project row. For an unsigned named pack,
-- the owner may explicitly unpublish the viewer before using legacy sign-off.
create function studio_private.fence_project_completion_route()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.completion_handover_revision is not null then
    if new.completion_handover_revision is distinct from old.completion_handover_revision
      or new.completed_on is distinct from old.completed_on
      or new.status is distinct from old.status or new.signoff_status is distinct from old.signoff_status then
      raise exception 'Named handover completion cannot be replaced' using errcode = '23514';
    end if;
    return new;
  end if;

  if new.completion_handover_revision is not null then
    if old.status = 'completed' or old.signoff_status = 'signed' or old.completed_on is not null or not exists (
      select 1 from public.studio_client_handover_receipts r where r.project_id = old.id
        and r.revision = new.completion_handover_revision and r.completed_on = new.completed_on
        and r.client_user = (select auth.uid())
    ) then raise exception 'Exact named handover receipt required' using errcode = '23514'; end if;
    return new;
  end if;

  if ((new.status = 'completed' and old.status is distinct from 'completed')
      or (new.signoff_status = 'signed' and old.signoff_status is distinct from 'signed')
      or (new.completed_on is not null and new.completed_on is distinct from old.completed_on))
    and (exists (select 1 from public.studio_client_handover_receipts r where r.project_id = old.id)
      or exists (select 1 from public.studio_client_handover h
        join public.studio_client_views v on v.project_id = h.project_id and v.published_at is not null
        where h.project_id = old.id)) then
    raise exception 'Named handover already owns sign-off for this project; owner review required'
      using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function studio_private.fence_project_completion_route() from public, anon, authenticated;
create trigger studio_project_completion_route before update of completion_handover_revision,status,signoff_status,completed_on
  on public.studio_projects for each row execute function studio_private.fence_project_completion_route();

-- The reader skips named completions, but a worker using an earlier read (or
-- a future entry point) could still try a legacy insert. Use the SAME project
-- lock as the receipt bridge, and report a deduplicated aftercare key (23505:
-- the existing worker treats a concurrent winning route as idempotent).
create function studio_private.fence_project_aftercare_route()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.source <> 'project' or new.source_id is null or new.reason not in ('check_in', 'referral') then return new; end if;
  if tg_op = 'UPDATE' and (new.source,new.source_id,new.reason) is not distinct from (old.source,old.source_id,old.reason) then return new; end if;
  perform 1 from public.studio_projects p where p.id = new.source_id for update;
  if exists (select 1 from public.studio_client_handover_receipts r where r.project_id = new.source_id) then
    raise exception 'Named handover already owns this aftercare route' using errcode = '23505';
  end if;
  return new;
end;
$$;
revoke all on function studio_private.fence_project_aftercare_route() from public, anon, authenticated;
create trigger studio_followup_project_completion_route before insert or update of source,source_id,reason
  on public.studio_followups for each row execute function studio_private.fence_project_aftercare_route();

-- Cases which predate the bridge can contain both records. Preserve provider
-- outcomes and sent history, but refuse new/requeued mail on the old route.
-- Already sending rows are not rewritten; the owner must reconcile those.
create function studio_private.fence_legacy_aftercare_mail()
returns trigger language plpgsql security definer set search_path = '' as $$
declare linked_project uuid;
begin
  if new.followup_id is null or new.status <> 'queued' then return new; end if;
  if tg_op = 'UPDATE' and old.status = 'queued' and old.followup_id = new.followup_id then return new; end if;
  select f.source_id into linked_project from public.studio_followups f where f.id = new.followup_id
    and f.source = 'project' and f.reason in ('check_in', 'referral');
  if linked_project is not null then
    perform 1 from public.studio_projects p where p.id = linked_project for update;
    if exists (select 1 from public.studio_client_handover_receipts r where r.project_id = linked_project) then
      raise exception 'Named handover requires owner review before legacy aftercare contact' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function studio_private.fence_legacy_aftercare_mail() from public, anon, authenticated;
create trigger studio_outbox_named_aftercare before insert or update of status,followup_id
  on public.studio_outbox for each row execute function studio_private.fence_legacy_aftercare_mail();

-- Migration-time overlap: hold legacy mail that has not started, or would
-- otherwise be retried after the worker's existing lease expires. Retain the
-- same rows and all provider IDs/timestamps; do not touch a live send lease.
update public.studio_outbox o
set status = 'attention', claim_token = null,
    failure_reason = 'Named handover and legacy aftercare both exist. Review the existing provider evidence before any client contact.'
where (o.status = 'queued' or (o.status = 'sending' and o.claimed_at < now() - interval '4 minutes'))
  and exists (
    select 1 from public.studio_followups f
    join public.studio_client_handover_receipts r on r.project_id = f.source_id
    where f.id = o.followup_id and f.source = 'project' and f.reason in ('check_in', 'referral')
  );
