-- J-03: client decisions, review replies, handover acceptance and link sign-off
-- write one owner notice and one project activity row. Notices use the
-- `client_decision` kind and open the project. Token-scoped writes also require
-- a live, non-revoked link.

alter table public.studio_notifications drop constraint studio_notifications_kind_check;
alter table public.studio_notifications add constraint studio_notifications_kind_check check (kind in
  ('task_review', 'task_failed', 'mail_attention', 'daily_summary', 'worker_failed',
   'usage_near_cap', 'usage_cap', 'site_preview', 'new_enquiry', 'weekly_brief', 'security_alert',
   'response_alert', 'client_decision'));

-- One notice and one activity row per response. The event key makes a replay a
-- no-op, so a retried client request cannot send a second notice.
create function studio_private.record_client_response(
  p_project uuid, p_action text, p_actor text, p_activity text, p_event_key text
) returns void language plpgsql security definer set search_path = '' as $$
declare
  title text;
  who text := nullif(btrim(coalesce(p_actor, '')), '');
begin
  select p.title into title from public.studio_projects p where p.id = p_project;
  if title is null then return; end if;
  insert into public.studio_notifications (event_key, kind, payload)
  values (p_event_key, 'client_decision', jsonb_build_object(
    'project_id', p_project, 'project_title', title, 'action', p_action, 'name', who))
  on conflict (event_key) do nothing;
  if not found then return; end if;
  insert into public.studio_project_activity (project_id, actor, text)
  values (p_project, coalesce(who, 'Client'), p_activity);
end;
$$;
revoke all on function studio_private.record_client_response(uuid, text, text, text, text)
  from public, anon, authenticated;

create or replace function public.studio_client_decide(
  link_hash text, decision uuid, decision_outcome text, client_name text, note text
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  target_project uuid;
  decision_title text;
  clean_name text := btrim(coalesce(client_name, ''));
  clean_note text := btrim(coalesce(note, ''));
  action text;
begin
  if link_hash is null or decision is null then return false; end if;
  select l.project_id into target_project
  from public.studio_client_links l
  where l.token_hash = link_hash and l.expires_at > now() and l.revoked_at is null;
  if target_project is null then return false; end if;
  if decision_outcome is null or decision_outcome not in ('approved', 'declined') then return false; end if;
  if char_length(clean_name) not between 1 and 120 or char_length(clean_note) > 500 then return false; end if;

  update public.studio_project_decisions d
  set status = decision_outcome,
      outcome_evidence = case decision_outcome
        when 'approved' then 'Client approved via project link'
        else 'Client declined via project link'
      end || ' — ' || clean_name || case when clean_note = '' then '' else '. ' || clean_note end,
      outcome_on = (now() at time zone 'Europe/London')::date,
      resolved_at = now(),
      resolved_by = null
  where d.project_id = target_project and d.id = decision
    and d.status = 'open' and d.client_visible
  returning d.title into decision_title;
  if not found then return false; end if;

  action := case decision_outcome when 'approved' then 'decision_approved' else 'decision_declined' end;
  perform studio_private.record_client_response(target_project, action, clean_name,
    'Client ' || decision_outcome || ' a decision via project link: ' || coalesce(decision_title, 'project decision') || '.',
    'client-decision:' || decision::text);
  insert into public.studio_link_access_audit (link_kind, project_id, action, actor, subject_id)
  values ('client', target_project, action, clean_name, decision);
  return true;
end;
$$;
revoke all on function public.studio_client_decide(text, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.studio_client_decide(text, uuid, text, text, text) to service_role;

create or replace function public.studio_client_respond_review(
  p_project uuid, p_review uuid, p_revision integer, p_outcome text
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  request_id uuid;
  who text;
  review_title text;
  action text;
begin
  if p_outcome is null or p_outcome not in ('accepted','declined') then return false; end if;
  who := studio_private.lock_client_project_member(p_project);
  if who is null then return false; end if;
  select r.variation_id into request_id from public.studio_client_reviews r where r.id=p_review and r.project_id=p_project;
  if not found then return false; end if;
  if request_id is not null then
    perform 1 from public.studio_client_variations x where x.id=request_id and x.status='quoted'
      and x.requested_by=(select auth.uid()) for update;
    if not found then return false; end if;
  end if;
  perform 1 from public.studio_client_reviews r join public.studio_client_review_revisions e
    on e.review_id=r.id and e.revision=r.current_revision
    where r.id=p_review and r.project_id=p_project and r.current_revision=p_revision
      and (e.response_by is null or e.response_by >= (now() at time zone 'Europe/London')::date)
    for update of r;
  if not found then return false; end if;
  select e.title into review_title from public.studio_client_review_revisions e
    where e.review_id=p_review and e.revision=p_revision;
  insert into public.studio_client_review_receipts(review_id,revision,outcome,client_user,client_name)
    values(p_review,p_revision,p_outcome,(select auth.uid()),who) on conflict (review_id,revision) do nothing;
  if not found then return false; end if;
  if request_id is not null then update public.studio_client_variations set status=p_outcome where id=request_id; end if;
  action := case when request_id is not null then 'variation_' || p_outcome else 'review_' || p_outcome end;
  perform studio_private.record_client_response(p_project, action, who,
    'Client ' || p_outcome || ' revision ' || p_revision::text || coalesce(': ' || review_title, '') || '.',
    'client-review:' || p_review::text || ':' || p_revision::text);
  return true;
end;
$$;
revoke all on function public.studio_client_respond_review(uuid, uuid, integer, text) from public, anon, authenticated;
grant execute on function public.studio_client_respond_review(uuid, uuid, integer, text) to authenticated;

create or replace function public.studio_client_accept_handover(p_project uuid, p_revision integer)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  handover public.studio_client_handover%rowtype;
  sign_name text;
  completed date := (now() at time zone 'Europe/London')::date;
begin
  sign_name := studio_private.lock_client_project_member(p_project);
  if sign_name is null or not studio_private.client_handover_ready(p_project) then return false; end if;
  select * into handover from public.studio_client_handover h where h.project_id=p_project order by revision desc limit 1;
  if not found or handover.revision is distinct from p_revision
    or handover.contact_user is distinct from (select auth.uid())
    or not studio_private.client_handover_snapshot_current(p_project,handover.issued_at) then return false; end if;
  insert into public.studio_client_handover_receipts(project_id,revision,client_user,client_name,completed_on)
    values(p_project,p_revision,(select auth.uid()),sign_name,completed) on conflict (project_id) do nothing;
  if not found then return false; end if;
  insert into public.studio_client_aftercare_drafts(project_id,purpose,due_on,contact_user)
    values (p_project,'check_in',completed+42,handover.contact_user),(p_project,'review_request',completed+56,handover.contact_user)
    on conflict (project_id,purpose) do nothing;
  perform studio_private.record_client_response(p_project, 'handover_accepted', sign_name,
    'Client accepted handover revision ' || p_revision::text || '.',
    'client-handover:' || p_project::text || ':' || p_revision::text);
  return true;
end;
$$;
revoke all on function public.studio_client_accept_handover(uuid, integer) from public, anon, authenticated;
grant execute on function public.studio_client_accept_handover(uuid, integer) to authenticated;

create or replace function public.studio_client_sign(link_hash text, client_name text, expected_revision integer)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  target_project uuid;
  clean_name text := btrim(coalesce(client_name, ''));
begin
  if char_length(clean_name) not between 1 and 120 then return false; end if;
  select l.project_id into target_project from public.studio_client_links l
  where l.token_hash = link_hash and l.expires_at > now() and l.revoked_at is null for share;
  if target_project is null then return false; end if;

  update public.studio_projects p
  set signoff_status = 'signed',
      signoff_note = 'Client sign-off via project link — ' || clean_name,
      status = 'completed', progress = 100, current_stage = 6,
      completed_on = (now() at time zone 'Europe/London')::date
  where p.id = target_project and p.signoff_status = 'pending' and p.open_snags = 0
    and p.version = expected_revision;
  if not found then return false; end if;

  perform studio_private.record_client_response(target_project, 'signed_off', clean_name,
    'Client sign-off via project link.', 'client-signoff:' || target_project::text);
  insert into public.studio_link_access_audit (link_kind, project_id, action, actor)
  values ('client', target_project, 'signed_off', clean_name);
  return true;
end;
$$;
revoke all on function public.studio_client_sign(text, text, integer) from public, anon, authenticated;
grant execute on function public.studio_client_sign(text, text, integer) to service_role;

create or replace function studio_private.record_sourcing_decision(
  target_project uuid, item uuid, expected_revision integer, choice text,
  signer text, message text, decision_source text, studio_user uuid
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  row_now public.studio_sourcing_items;
  action text;
begin
  if choice is null or choice not in ('approved', 'declined')
    or char_length(btrim(coalesce(signer, ''))) not between 1 and 120
    or char_length(coalesce(message, '')) > 500 then return false; end if;

  select i.* into row_now from public.studio_sourcing_items i
  where i.project_id = target_project and i.id = item and i.voided_at is null
    and i.terms_revision = expected_revision
    and (i.status in ('proposed', 'sample_ordered') or (i.status = 'approved' and i.decision_revision is null))
  for update;
  if not found then return false; end if;

  insert into public.studio_sourcing_decisions
    (item_id, revision, outcome, source, actor, actor_id, note, shown_terms)
  values (item, row_now.terms_revision, choice, decision_source, btrim(signer), studio_user,
    nullif(btrim(message), ''), studio_private.sourcing_terms(row_now));

  update public.studio_sourcing_items
  set status = choice, decision_revision = row_now.terms_revision,
    decided_at = now(), decided_by_name = btrim(signer), client_note = nullif(btrim(message), ''),
    legacy_decision = case when row_now.status = 'approved' and row_now.decision_revision is null
      and row_now.legacy_decision is null then jsonb_build_object('recorded_status', row_now.status,
        'decided_by_name', row_now.decided_by_name, 'decided_at', row_now.decided_at, 'client_note', row_now.client_note)
      else row_now.legacy_decision end,
    updated_at = now()
  where id = item;

  if decision_source = 'client_link' then
    action := case choice when 'approved' then 'sourcing_approved' else 'sourcing_declined' end;
    perform studio_private.record_client_response(target_project, action, btrim(signer),
      'Client ' || choice || ' a sourcing item: ' || row_now.title || '.',
      'client-sourcing:' || item::text || ':' || row_now.terms_revision::text);
    insert into public.studio_link_access_audit (link_kind, project_id, action, actor, subject_id)
    values ('sourcing', target_project, action, btrim(signer), item);
  end if;
  return true;
end;
$$;
revoke all on function studio_private.record_sourcing_decision(uuid, uuid, integer, text, text, text, text, uuid)
  from public, anon, authenticated;

create or replace function public.studio_sourcing_decide(
  link_hash text, item uuid, decision text, client_name text, client_message text, expected_revision integer
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  target_project uuid;
begin
  select l.project_id into target_project from public.studio_sourcing_links l
  where l.token_hash = link_hash and l.expires_at > now() and l.revoked_at is null for share;
  if target_project is null then return false; end if;
  return studio_private.record_sourcing_decision(target_project, item, expected_revision, decision,
    client_name, client_message, 'client_link', null);
end;
$$;
revoke all on function public.studio_sourcing_decide(text, uuid, text, text, text, integer)
  from public, anon, authenticated;
grant execute on function public.studio_sourcing_decide(text, uuid, text, text, text, integer) to service_role;
