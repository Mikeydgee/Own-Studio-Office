-- Round 2: fail closed on ambiguous verified Auth identities, ended
-- sessions and queued client writes after a membership revocation.
-- Read proofs and client write locks are shared by the named Viewer only.
create function studio_private.client_verified_email_identity(p_email text)
returns uuid language sql stable security definer set search_path = '' as $$
  select (array_agg(candidate.id))[1]
  from (
    select u.id from auth.users u
    where lower(btrim(to_jsonb(u)->>'email')) = lower(btrim(p_email))
      and nullif(to_jsonb(u)->>'email_confirmed_at','') is not null
      and nullif(to_jsonb(u)->>'deleted_at','') is null
      and coalesce(nullif(to_jsonb(u)->>'banned_until','')::timestamptz <= statement_timestamp(),true)
    limit 2
  ) candidate
  having count(*)=1
$$;
revoke all on function studio_private.client_verified_email_identity(text) from public,anon,authenticated;

create function studio_private.client_auth_session_active()
returns boolean language sql stable security definer set search_path = '' as $$
  select case when (auth.jwt()->>'session_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then coalesce(public.studio_auth_session_active(),false)
    else false end
$$;
revoke all on function studio_private.client_auth_session_active() from public,anon,authenticated;

create or replace function studio_private.client_project_member(p_project uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select studio_private.client_auth_session_active() and exists (
    select 1 from public.studio_client_memberships m
    join public.studio_client_views v on v.project_id=m.project_id and v.published_at is not null
    where m.project_id=p_project and m.user_id=(select auth.uid()) and m.revoked_at is null
      and m.expires_at > statement_timestamp()
      and m.user_id=studio_private.client_verified_email_identity(m.email)
      and not exists (select 1 from public.studio_members s where s.user_id=m.user_id and s.enabled)
  )
$$;

-- Service-only bootstrap checks eligibility before an OTP is requested or
-- verified. A first login has no session yet; do not require one here.
create or replace function public.studio_client_access_request_allowed(p_email text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.studio_client_memberships m
    join public.studio_client_views v on v.project_id=m.project_id and v.published_at is not null
    where m.email=lower(btrim(p_email)) and m.revoked_at is null and m.expires_at>statement_timestamp()
      and m.user_id=studio_private.client_verified_email_identity(m.email)
      and not exists(select 1 from public.studio_members s where s.user_id=m.user_id and s.enabled)
  )
$$;

-- The cheap first check avoids queuing an unrelated caller on the project.
-- It isn't sufficient to authorize a write: reacquire the complete proof
-- after both project and membership locks. Grant/revoke use the same order.
create function studio_private.lock_client_project_member(p_project uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare member_row public.studio_client_memberships%rowtype;
begin
  if not studio_private.client_project_member(p_project) then return null; end if;
  perform 1 from public.studio_client_views v
    where v.project_id=p_project and v.published_at is not null for update;
  if not found then return null; end if;
  select m.* into member_row from public.studio_client_memberships m
    where m.project_id=p_project and m.user_id=(select auth.uid()) for share;
  if not found or member_row.revoked_at is not null or member_row.expires_at<=clock_timestamp()
    or not studio_private.client_project_member(p_project) then return null; end if;
  return member_row.display_name;
end;
$$;
revoke all on function studio_private.lock_client_project_member(uuid) from public,anon,authenticated;

create or replace function public.studio_client_viewer_grant(p_project uuid, p_email text, p_name text, p_expires timestamptz)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  who uuid;
  address text := lower(btrim(coalesce(p_email, '')));
begin
  if not coalesce(studio_private.project_staff(true), false) or p_project is null
    or char_length(address) not between 3 and 254
    or char_length(btrim(coalesce(p_name, ''))) not between 1 and 120
    or p_expires is null or not isfinite(p_expires) or p_expires <= now() or p_expires > now() + interval '370 days'
    then return false; end if;
  perform 1 from public.studio_client_views v where v.project_id=p_project for update;
  if not found or p_expires <= clock_timestamp() then return false; end if;
  who := studio_private.client_verified_email_identity(address);
  if who is null or exists (select 1 from public.studio_members s where s.user_id=who and s.enabled)
    then return false; end if;
  insert into public.studio_client_memberships (project_id, user_id, email, display_name, expires_at, granted_by)
  values (p_project, who, address, btrim(p_name), p_expires, (select auth.uid()))
  on conflict (project_id, user_id) do update set email = excluded.email, display_name = excluded.display_name,
    expires_at = excluded.expires_at, revoked_at = null, granted_at = now(), granted_by = excluded.granted_by;
  return true;
end;
$$;

create or replace function public.studio_client_viewer_revoke(p_project uuid, p_user uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true), false) then return false; end if;
  perform 1 from public.studio_client_views v where v.project_id=p_project for update;
  if not found then return false; end if;
  update public.studio_client_memberships set revoked_at = now()
    where project_id = p_project and user_id = p_user and revoked_at is null;
  return found;
end;
$$;

create or replace function public.studio_client_request_variation(p_project uuid,p_review uuid,p_revision integer,p_note text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare created uuid;
begin
  if char_length(btrim(coalesce(p_note,''))) not between 1 and 1200
    or studio_private.lock_client_project_member(p_project) is null then return null; end if;
  perform 1 from public.studio_client_reviews r
    where r.id=p_review and r.project_id=p_project and r.current_revision=p_revision and r.variation_id is null
    for share;
  if not found then return null; end if;
  select v.id into created from public.studio_client_variations v
    where v.project_id=p_project and v.source_review_id=p_review and v.source_revision=p_revision
      and v.requested_by=(select auth.uid()) and v.request_text=btrim(p_note)
      and v.status in ('requested','quoted','accepted') order by v.requested_at limit 1;
  if found then return created; end if;
  insert into public.studio_client_variations(project_id,source_review_id,source_revision,requested_by,request_text)
  values(p_project,p_review,p_revision,(select auth.uid()),btrim(p_note)) returning id into created;
  return created;
end;
$$;

create or replace function public.studio_client_respond_review(
  p_project uuid,p_review uuid,p_revision integer,p_outcome text
) returns boolean language plpgsql security definer set search_path = '' as $$
declare request_id uuid; who text;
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
  insert into public.studio_client_review_receipts(review_id,revision,outcome,client_user,client_name)
    values(p_review,p_revision,p_outcome,(select auth.uid()),who) on conflict (review_id,revision) do nothing;
  if not found then return false; end if;
  if request_id is not null then update public.studio_client_variations set status=p_outcome where id=request_id; end if;
  return true;
end;
$$;

create or replace function public.studio_client_accept_handover(p_project uuid,p_revision integer)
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
  return true;
end;
$$;

create or replace function public.studio_client_submit_feedback(p_project uuid,p_body text)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  if char_length(btrim(coalesce(p_body,''))) not between 1 and 1200
    or studio_private.lock_client_project_member(p_project) is null then return null; end if;
  return studio_private.record_client_feedback(p_project,p_body,'client_view');
end;
$$;
revoke all on function public.studio_client_submit_feedback(uuid,text) from public,anon,authenticated;
grant execute on function public.studio_client_submit_feedback(uuid,text) to authenticated;
