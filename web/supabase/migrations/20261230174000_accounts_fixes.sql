-- Account management follow-up fixes.
-- 1. A parked or disabled studio member cannot use client access: eligibility
--    excludes every studio_members row (enabled or not), and parking clears any
--    client project grants. Unparking does not restore client grants.
-- 2. Account email bodies reject control characters other than newline.
-- 3. Owner-recorded account events are stored against the target member with
--    the owner as actor, so member histories and anomaly rule E work.
-- 4. Bounded owner reads for the accounts page: member session summary and a
--    4001-row failure cap sentinel for truncation notices.
-- 5. The client portal payment label is derived from Finance ledger invoices
--    instead of the manual studio_projects.payment_status note.

create or replace function studio_private.client_project_member(p_project uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select studio_private.client_auth_session_active() and exists (
    select 1 from public.studio_client_memberships m
    join public.studio_client_views v on v.project_id=m.project_id and v.published_at is not null
    where m.project_id=p_project and m.user_id=(select auth.uid()) and m.revoked_at is null
      and m.expires_at > statement_timestamp()
      and m.user_id=studio_private.client_verified_email_identity(m.email)
      and not exists (select 1 from public.studio_members s where s.user_id=m.user_id)
  )
$$;

create or replace function public.studio_client_access_request_allowed(p_email text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.studio_client_memberships m
    join public.studio_client_views v on v.project_id=m.project_id and v.published_at is not null
    where m.email=lower(btrim(p_email)) and m.revoked_at is null and m.expires_at>statement_timestamp()
      and m.user_id=studio_private.client_verified_email_identity(m.email)
      and not exists(select 1 from public.studio_members s where s.user_id=m.user_id)
  )
$$;

-- Park an account: disable sign-in, clear client project grants, record the
-- reason and end every session. Requires a live aal2 owner session.
create or replace function public.studio_owner_park_member(p_user uuid, p_reason text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_enabled boolean;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if v_uid is null or coalesce(auth.jwt() ->> 'aal', '') <> 'aal2'
    or not coalesce(public.studio_auth_session_active(), false) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.studio_members m
    where m.user_id = v_uid and m.enabled and m.role = 'owner'
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_user is null or p_user = v_uid then return false; end if;
  if char_length(v_reason) not between 3 and 300 then return false; end if;

  select m.role, m.enabled into v_role, v_enabled
  from public.studio_members m where m.user_id = p_user for update;
  if v_role is null then return false; end if;

  if v_enabled and v_role = 'owner' then
    if (select count(*) from public.studio_members m
        where m.enabled and m.role = 'owner') <= 1 then
      return false;
    end if;
  end if;

  update public.studio_members m
  set enabled = false, parked_at = now(), park_reason = v_reason
  where m.user_id = p_user;
  delete from public.studio_client_memberships c where c.user_id = p_user;
  delete from auth.sessions s where s.user_id = p_user;
  return true;
end;
$$;

-- Queue one account email through the approved outbox. p_request makes the
-- queue row one-shot, so a double submit never queues twice. The body rejects
-- control characters except newline.
create or replace function public.studio_owner_queue_account_email(
  p_user uuid,
  p_kind text,
  p_subject text,
  p_body text,
  p_request uuid
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_subject text := btrim(coalesce(p_subject, ''));
  v_body text := btrim(coalesce(p_body, ''));
  v_task uuid;
  v_mail uuid;
begin
  if v_uid is null or coalesce(auth.jwt() ->> 'aal', '') <> 'aal2'
    or not coalesce(public.studio_auth_session_active(), false) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.studio_members m
    where m.user_id = v_uid and m.enabled and m.role = 'owner'
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_user is null or p_request is null or p_kind is null or p_kind not in ('access', 'urgent') then
    return null;
  end if;
  if char_length(v_subject) not between 1 and 160 or v_subject ~ '[[:cntrl:]]' then return null; end if;
  if char_length(v_body) not between 1 and 8000 then return null; end if;
  if replace(v_body, E'\n', '') ~ '[[:cntrl:]]' then return null; end if;

  select lower(coalesce(to_jsonb(u)->>'email', '')) into v_email
  from auth.users u where u.id = p_user;
  if v_email is null or char_length(v_email) not between 3 and 254
    or v_email !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$' then return null; end if;

  insert into public.studio_tasks
    (title, detail, lane, agent, status, source_email, source_event)
  values (
    left((case p_kind when 'access' then 'Account access email — ' else 'Urgent account alert — ' end) || v_email, 160),
    v_body, 'Studio', 'pam', 'review', v_email, 'account-mail:' || p_request::text
  ) returning id into v_task;

  insert into public.studio_outbox (task_id, recipient, subject, body, approved_by)
  values (v_task, v_email, v_subject, v_body, v_uid)
  returning id into v_mail;

  return v_mail;
exception when unique_violation then
  return null;
end;
$$;

-- Owner action recorded against a target member: user_id is the member the
-- change applies to, actor_id is the owner who made it. Detail is rebuilt from
-- an allowlist so no secrets or raw addresses are stored.
create function public.studio_owner_record_security_event(
  p_user uuid,
  p_event text,
  p_detail jsonb default '{}'::jsonb
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_detail jsonb;
  v_reason text;
begin
  if v_uid is null or coalesce(auth.jwt() ->> 'aal', '') <> 'aal2'
    or not coalesce(public.studio_auth_session_active(), false) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.studio_members m
    where m.user_id = v_uid and m.enabled and m.role = 'owner'
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_user is null or p_event is null then return false; end if;
  if p_event not in (
    'account_added', 'account_parked', 'account_unparked', 'account_deleted',
    'access_email_queued', 'urgent_alert_queued', 'client_access_granted',
    'client_access_revoked', 'session_revoked'
  ) then return false; end if;
  if not exists (select 1 from auth.users u where u.id = p_user) then return false; end if;

  v_reason := nullif(left(btrim(regexp_replace(coalesce(p_detail->>'reason', ''), '[[:cntrl:]]', '', 'g')), 80), '');
  v_detail := jsonb_strip_nulls(jsonb_build_object(
    'target', p_user::text,
    'role', case when p_detail->>'role' in ('owner', 'staff') then p_detail->>'role' end,
    'kind', case when p_detail->>'kind' in ('access', 'urgent', 'client', 'member') then p_detail->>'kind' end,
    'reason', v_reason,
    'count', case when jsonb_typeof(p_detail->'count') = 'number'
      then least(greatest((p_detail->>'count')::int, 0), 100000) end
  ));

  insert into public.studio_security_events (user_id, actor_id, event, detail)
  values (p_user, v_uid, p_event, v_detail);
  return true;
end;
$$;

revoke all on function public.studio_owner_record_security_event(uuid, text, jsonb) from public, anon;
grant execute on function public.studio_owner_record_security_event(uuid, text, jsonb) to authenticated;

-- Failed access attempts in the recent window, newest first. Returns at most
-- 4001 rows so the owner page can show a truncation notice past 4000.
create or replace function public.studio_owner_access_failures(p_days int default 14)
returns table (
  email_hash text,
  kind text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_days int := least(greatest(coalesce(p_days, 14), 1), 180);
begin
  if v_uid is null or coalesce(auth.jwt() ->> 'aal', '') <> 'aal2'
    or not coalesce(public.studio_auth_session_active(), false) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.studio_members m
    where m.user_id = v_uid and m.enabled and m.role = 'owner'
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return query
  select f.email_hash, f.kind, f.created_at
  from public.studio_access_failures f
  where f.created_at >= now() - make_interval(days => v_days)
  order by f.created_at desc
  limit 4001;
end;
$$;

-- Recent session locations for every member in one bounded read, used only for
-- the owner's anomaly checks (new-country rule). No per-member fan-out.
create function public.studio_owner_member_session_summary(p_limit int default 500)
returns table (
  user_id uuid,
  session_id uuid,
  country text,
  created_at timestamptz,
  last_active_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_limit int := least(greatest(coalesce(p_limit, 500), 1), 1001);
begin
  if v_uid is null or coalesce(auth.jwt() ->> 'aal', '') <> 'aal2'
    or not coalesce(public.studio_auth_session_active(), false) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.studio_members m
    where m.user_id = v_uid and m.enabled and m.role = 'owner'
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return query
  select s.user_id, s.id, d.country, s.created_at,
    coalesce((s.refreshed_at at time zone 'UTC'), s.updated_at, s.created_at)
  from auth.sessions s
  left join public.studio_auth_session_meta d on d.session_id = s.id
  order by s.created_at desc, s.id
  limit v_limit;
end;
$$;

revoke all on function public.studio_owner_member_session_summary(int) from public, anon;
grant execute on function public.studio_owner_member_session_summary(int) to authenticated;

-- Ledger-backed payment status for the client portal. Only invoices that are
-- not voided count. No invoices means no client-facing payment claim.
create function studio_private.portal_payment_status(p_project uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when count(*) = 0 then 'not_set'
    when coalesce(sum(paid_pence), 0) >= coalesce(sum(amount_pence), 0) then 'paid_in_full'
    when coalesce(sum(paid_pence), 0) > 0 then 'part_paid'
    else 'payment_due'
  end
  from public.studio_income i
  where i.project_id = p_project and i.kind = 'invoice'
    and i.voided_at is null and i.status <> 'void'
$$;

revoke all on function studio_private.portal_payment_status(uuid) from public, anon, authenticated;

-- Staff-callable read used by project and account client-link previews so the
-- preview shows the same ledger-derived payment line as the live client page.
create function public.studio_project_client_payment(p_project uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or coalesce(auth.jwt() ->> 'aal', '') <> 'aal2'
    or not coalesce(public.studio_auth_session_active(), false)
    or not coalesce(studio_private.project_staff(), false) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_project is null or not exists (select 1 from public.studio_projects p where p.id = p_project) then
    return null;
  end if;
  return studio_private.portal_payment_status(p_project);
end;
$$;

revoke all on function public.studio_project_client_payment(uuid) from public, anon;
grant execute on function public.studio_project_client_payment(uuid) to authenticated;

create or replace function public.studio_client_portal(link_hash text)
returns table (portal jsonb)
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_portal jsonb;
begin
  if link_hash is null then return; end if;
  select p.id, jsonb_build_object(
    'project', jsonb_build_object(
      'title', p.title,
      'current_stage', p.current_stage,
      'progress', p.progress,
      'next_step', l.next_step,
      'payment_status', studio_private.portal_payment_status(p.id),
      'payment_summary', (
        select case when count(*) = 0 then null else jsonb_build_object(
          'source', 'ledger',
          'total_pence', coalesce(sum(i.amount_pence), 0)::integer,
          'settled_pence', coalesce(sum(greatest(i.paid_pence, 0)), 0)::integer,
          'outstanding_pence', greatest(coalesce(sum(i.amount_pence), 0) - coalesce(sum(greatest(i.paid_pence, 0)), 0), 0)::integer
        ) end
        from public.studio_income i
        where i.project_id = p.id and i.kind = 'invoice'
          and i.voided_at is null and i.status <> 'void'
      ),
      'signoff_status', p.signoff_status,
      'can_sign', coalesce(p.signoff_status = 'pending' and p.open_snags = 0, false),
      'signoff_revision', p.version,
      'completed_on', case when p.signoff_status = 'signed' then p.completed_on else null end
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
  into v_project, v_portal
  from public.studio_client_links l
  join public.studio_projects p on p.id = l.project_id
  where l.token_hash = link_hash and l.expires_at > now() and l.revoked_at is null;
  if not found then return; end if;
  insert into public.studio_link_access_audit (link_kind, project_id, action)
  values ('client', v_project, 'view');
  return query select v_portal;
end;
$$;

-- A studio member (enabled or parked) cannot be granted named client access,
-- matching the eligibility checks above.
create or replace function public.studio_client_viewer_grant(p_project uuid, p_email text, p_name text, p_expires timestamptz)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  who uuid;
  address text := lower(btrim(coalesce(p_email, '')));
  observed_rotation timestamptz;
begin
  if not coalesce(studio_private.project_staff(true), false) or p_project is null
    or char_length(address) not between 3 and 254
    or char_length(btrim(coalesce(p_name, ''))) not between 1 and 120
    or p_expires is null or not isfinite(p_expires) or p_expires <= now() or p_expires > now() + interval '370 days'
    then return false; end if;
  who := studio_private.client_verified_email_identity(address);
  if who is null then return false; end if;
  observed_rotation := studio_private.last_client_viewer_rotation(p_project, who);
  perform studio_private.lock_client_viewer_grant_account(who);
  if observed_rotation is distinct from studio_private.last_client_viewer_rotation(p_project, who) then return false; end if;
  perform 1 from public.studio_client_views v where v.project_id = p_project for update;
  if not found or p_expires <= clock_timestamp() or not coalesce(studio_private.project_staff(true), false)
    or who is distinct from studio_private.client_verified_email_identity(address)
    or exists (select 1 from public.studio_members s where s.user_id = who)
  then return false; end if;
  insert into public.studio_client_memberships(project_id, user_id, email, display_name, expires_at, granted_by)
  values(p_project, who, address, btrim(p_name), p_expires, (select auth.uid()))
  on conflict(project_id, user_id) do update set email = excluded.email, display_name = excluded.display_name,
    expires_at = excluded.expires_at, revoked_at = null, granted_at = now(), granted_by = excluded.granted_by;
  return true;
end;
$$;
