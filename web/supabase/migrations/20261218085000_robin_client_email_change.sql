-- The service can prepare one immutable preview for a typed Robin reply.
-- Only the active studio owner of that exact reply can apply it.
create table public.studio_robin_client_email_changes (
  reply_id uuid primary key references public.studio_chat_messages(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  client_id uuid not null references public.studio_clients(id) on delete restrict,
  client_name text not null,
  old_email text not null,
  new_email text not null,
  projects jsonb not null,
  legacy_project_links integer not null,
  legacy_sourcing_links integer not null,
  snapshot jsonb not null,
  created_at timestamptz not null default now(),
  applied_at timestamptz
);
create index studio_robin_email_client_applied on public.studio_robin_client_email_changes (client_id)
  where applied_at is not null;
alter table public.studio_robin_client_email_changes enable row level security;
revoke all on public.studio_robin_client_email_changes from public, anon, authenticated, service_role;
grant select (reply_id,client_id,client_name,old_email,new_email,projects,legacy_project_links,legacy_sourcing_links,applied_at)
  on public.studio_robin_client_email_changes to authenticated;
create policy studio_robin_email_exact_owner_read on public.studio_robin_client_email_changes for select to authenticated
  using (owner_id = (select auth.uid()) and
    (select studio_private.project_staff(true) and public.studio_auth_session_active()));

-- Read only the internally linked contact's actual grants. Existing shared
-- link counts are warnings, not credentials or authority to revoke them.
create function studio_private.robin_email_snapshot(p_client uuid,p_old text,p_new text)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  grants jsonb;
  projects jsonb;
  old_identity uuid;
  new_identity uuid;
  legacy_project integer;
  legacy_sourcing integer;
begin
  if exists (select 1 from public.studio_clients c where c.email = p_new and c.id <> p_client) then
    return jsonb_build_object('status','email_collision');
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
      'project_id',p.id,'user_id',m.user_id,'name',m.display_name,
      'expiry',m.expires_at,'granted_at',m.granted_at
    ) order by p.id,m.user_id),'[]'::jsonb),
    coalesce(jsonb_agg(jsonb_build_object(
      'project_id',p.id,'title',p.title,'published',v.published_at is not null,'expires_at',m.expires_at
    ) order by p.id,m.user_id),'[]'::jsonb)
  into grants, projects
  from public.studio_projects p
  join public.studio_client_memberships m on m.project_id=p.id
  join public.studio_client_views v on v.project_id=p.id
  where p.intake_client_id=p_client and m.email=p_old
    and m.revoked_at is null and m.expires_at>statement_timestamp();

  if jsonb_array_length(grants)>0 then
    old_identity := studio_private.client_verified_email_identity(p_old);
    new_identity := studio_private.client_verified_email_identity(p_new);
    if new_identity is null then return jsonb_build_object('status','new_email_unverified'); end if;
    if old_identity is null or old_identity = new_identity
      or exists(select 1 from public.studio_members s where s.user_id=old_identity and s.enabled)
      or exists(select 1 from jsonb_array_elements(grants) g where (g->>'user_id')::uuid<>old_identity or not isfinite((g->>'expiry')::timestamptz))
    then return jsonb_build_object('status','shared_access'); end if;
    if exists(select 1 from public.studio_members s where s.user_id=new_identity and s.enabled) then
      return jsonb_build_object('status','email_collision');
    end if;
    if exists(select 1 from public.studio_client_memberships m where m.user_id=new_identity
        and (exists(select 1 from jsonb_array_elements(grants) g where (g->>'project_id')::uuid=m.project_id)
          or (m.revoked_at is null and m.expires_at>statement_timestamp())))
    then return jsonb_build_object('status','email_collision'); end if;
  end if;

  select count(*)::integer into legacy_project
    from public.studio_client_links l join public.studio_projects p on p.id=l.project_id
    where p.intake_client_id=p_client and l.expires_at>statement_timestamp();
  select count(*)::integer into legacy_sourcing
    from public.studio_sourcing_links l join public.studio_projects p on p.id=l.project_id
    where p.intake_client_id=p_client and l.expires_at>statement_timestamp();
  return jsonb_build_object('status','ready','old_identity',old_identity,'new_identity',new_identity,
    'grants',grants,'projects',projects,'legacy_project_links',legacy_project,'legacy_sourcing_links',legacy_sourcing);
end;
$$;
revoke all on function studio_private.robin_email_snapshot(uuid,text,text) from public,anon,authenticated,service_role;

create function public.studio_stage_robin_client_email_change(p_reply uuid,p_client uuid,p_client_name text,p_old_email text,p_new_email text)
returns table(status text,client_id uuid,client_name text,old_email text,new_email text,projects jsonb,applied boolean,
  applied_at timestamptz,legacy_project_links integer,legacy_sourcing_links integer)
language plpgsql security definer set search_path = '' as $$
declare
  who uuid;
  matched_ids uuid[];
  person public.studio_clients;
  saved public.studio_robin_client_email_changes;
  state jsonb;
  requested_email text := lower(btrim(p_new_email));
  previous_email text := nullif(lower(btrim(p_old_email)), '');
  requested_name text := studio_private.robin_intake_title(p_client_name);
begin
  status:='invalid'; projects:='[]'::jsonb; applied:=false; legacy_project_links:=0; legacy_sourcing_links:=0;
  if p_reply is null or requested_email is null or length(requested_email) not between 3 and 254
    or requested_email !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$'
    or (p_client is null and previous_email is null and requested_name is null)
  then return next; return; end if;
  select r.owner_user_id into who
    from public.studio_chat_messages r join public.studio_chat_messages m on m.id=r.reply_to_owner_id
    join public.studio_members s on s.user_id=m.owner_user_id and s.enabled and s.role='owner'
    where r.id=p_reply and r.author='michael' and r.state in ('thinking','sent')
      and m.author='owner' and m.state='sent' and r.owner_user_id=m.owner_user_id
      and r.studio_project_id is null and m.studio_project_id is null
      and r.context_room_id is null and m.context_room_id is null;
  if not found then return next; return; end if;

  select array(select c.id from public.studio_clients c
    where (p_client is null or c.id=p_client)
      and (requested_name is null or studio_private.robin_intake_title(c.display_name)=requested_name)
      and (previous_email is null or c.email=previous_email)
    order by c.id limit 2) into matched_ids;
  if cardinality(matched_ids)<>1 then
    status:=case when cardinality(matched_ids)>1 then 'client_ambiguous' else 'client_missing' end;
    return next; return;
  end if;
  select c.* into strict person from public.studio_clients c where c.id=matched_ids[1];
  if person.email is null then return next; return; end if;
  if person.email=requested_email then status:='no_change'; return next; return; end if;

  state:=studio_private.robin_email_snapshot(person.id,person.email,requested_email);
  status:=state->>'status';
  if status<>'ready' then return next; return; end if;
  insert into public.studio_robin_client_email_changes
    (reply_id,owner_id,client_id,client_name,old_email,new_email,projects,legacy_project_links,legacy_sourcing_links,snapshot)
  values(p_reply,who,person.id,person.display_name,person.email,requested_email,state->'projects',
    (state->>'legacy_project_links')::integer,(state->>'legacy_sourcing_links')::integer,state)
  on conflict (reply_id) do nothing;
  select d.* into saved from public.studio_robin_client_email_changes d
    where d.reply_id=p_reply and d.owner_id=who and d.client_id=person.id
      and d.old_email=person.email and d.new_email=requested_email and d.snapshot=state;
  if not found or (saved.applied_at is null and saved.created_at+interval '24 hours'<=clock_timestamp()) then
    status:='stale'; return next; return;
  end if;

  client_id:=saved.client_id; client_name:=saved.client_name; old_email:=saved.old_email; new_email:=saved.new_email;
  projects:=saved.projects; applied_at:=saved.applied_at; applied:=applied_at is not null;
  legacy_project_links:=saved.legacy_project_links; legacy_sourcing_links:=saved.legacy_sourcing_links;
  return next;
end;
$$;
revoke all on function public.studio_stage_robin_client_email_change(uuid,uuid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.studio_stage_robin_client_email_change(uuid,uuid,text,text,text) to service_role;

-- Keep eventual re-grants from racing an account rotation. This key is only
-- for grant authority, never supplied by a model or a caller.
create function studio_private.lock_client_viewer_grant_account(p_user uuid) returns void
language sql security invoker set search_path = '' as $$
  select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('studio-client-viewer-grants:' || p_user::text, 0))
$$;
revoke all on function studio_private.lock_client_viewer_grant_account(uuid) from public,anon,authenticated,service_role;

create function studio_private.apply_robin_client_email_change(p_reply uuid)
returns table(status text,client_id uuid,client_name text,old_email text,new_email text,projects jsonb,applied boolean,
  applied_at timestamptz,legacy_project_links integer,legacy_sourcing_links integer)
language plpgsql security definer set search_path = '' as $$
declare
  who uuid := (select auth.uid());
  draft public.studio_robin_client_email_changes;
  person public.studio_clients;
  state jsonb;
  old_identity uuid;
  new_identity uuid;
  changed_at timestamptz;
  affected integer;
  moved integer;
begin
  if who is null or studio_private.project_staff(true) is distinct from true
    or public.studio_auth_session_active() is distinct from true then
    raise exception 'Active owner access required' using errcode='42501';
  end if;
  status:='invalid'; projects:='[]'::jsonb; applied:=false; legacy_project_links:=0; legacy_sourcing_links:=0;
  select d.* into draft from public.studio_robin_client_email_changes d
    join public.studio_chat_messages r on r.id=d.reply_id
    join public.studio_chat_messages m on m.id=r.reply_to_owner_id
    where d.reply_id=p_reply and d.owner_id=who and r.owner_user_id=who and m.owner_user_id=who
      and r.author='michael' and r.state='sent' and m.author='owner' and m.state='sent'
      and r.studio_project_id is null and m.studio_project_id is null
      and r.context_room_id is null and m.context_room_id is null
    for update of d;
  if not found then return next; return; end if;
  client_id:=draft.client_id; client_name:=draft.client_name; old_email:=draft.old_email; new_email:=draft.new_email;
  projects:=draft.projects; legacy_project_links:=draft.legacy_project_links; legacy_sourcing_links:=draft.legacy_sourcing_links;
  if draft.applied_at is not null then
    status:='applied'; applied:=true; applied_at:=draft.applied_at; return next; return;
  end if;
  if draft.created_at+interval '24 hours'<=clock_timestamp() then status:='stale'; return next; return; end if;

  select c.* into person from public.studio_clients c where c.id=draft.client_id for update;
  if not found or person.email is distinct from draft.old_email or person.display_name is distinct from draft.client_name then
    status:='stale'; return next; return;
  end if;
  old_identity:=(draft.snapshot->>'old_identity')::uuid;
  new_identity:=(draft.snapshot->>'new_identity')::uuid;
  affected:=jsonb_array_length(draft.projects);
  if affected>0 then
    perform studio_private.lock_client_viewer_grant_account(least(old_identity,new_identity));
    perform studio_private.lock_client_viewer_grant_account(greatest(old_identity,new_identity));
    perform 1 from auth.users u where u.id in (old_identity,new_identity) order by u.id for no key update;
  end if;
  -- All related view locks, including a currently unpublished one, precede
  -- membership writes. This matches the named Viewer's grant/write ordering.
  perform 1 from public.studio_client_views v join public.studio_projects p on p.id=v.project_id
    where p.intake_client_id=draft.client_id order by v.project_id for update of v;
  if studio_private.project_staff(true) is distinct from true
    or public.studio_auth_session_active() is distinct from true then
    raise exception 'Active owner access required' using errcode='42501';
  end if;
  state:=studio_private.robin_email_snapshot(draft.client_id,draft.old_email,draft.new_email);
  status:=state->>'status';
  if status<>'ready' then return next; return; end if;
  if state is distinct from draft.snapshot then status:='stale'; return next; return; end if;
  changed_at:=clock_timestamp();
  if draft.created_at+interval '24 hours'<=changed_at then status:='stale'; return next; return; end if;
  if exists(select 1 from jsonb_array_elements(draft.snapshot->'grants') g where (g->>'expiry')::timestamptz<=changed_at) then
    status:='stale'; return next; return;
  end if;

  begin
    update public.studio_clients c set email=draft.new_email where c.id=draft.client_id;
    if affected>0 then
      insert into public.studio_client_memberships(project_id,user_id,email,display_name,expires_at,granted_at,granted_by)
      select (g->>'project_id')::uuid,new_identity,draft.new_email,g->>'name',(g->>'expiry')::timestamptz,changed_at,who
      from jsonb_array_elements(draft.snapshot->'grants') g;
      update public.studio_client_memberships m set revoked_at=changed_at
      where m.user_id=old_identity and m.email=draft.old_email and m.revoked_at is null
        and exists(select 1 from jsonb_array_elements(draft.snapshot->'grants') g where m.project_id=(g->>'project_id')::uuid);
      get diagnostics moved = row_count;
      if moved<>affected then raise exception 'Named grants changed during approval' using errcode='40001'; end if;
      -- Existing sessions lose only these authorizations on their next
      -- Viewer request. Auth users, sessions and unrelated grants stay valid.
    end if;
    update public.studio_robin_client_email_changes d set applied_at=changed_at where d.reply_id=p_reply;
  exception when unique_violation then
    status:='email_collision'; return next; return;
  end;
  status:='applied'; applied:=true; applied_at:=changed_at;
  return next;
end;
$$;
revoke all on function studio_private.apply_robin_client_email_change(uuid) from public,anon,authenticated,service_role;
grant execute on function studio_private.apply_robin_client_email_change(uuid) to authenticated;

create function public.studio_apply_robin_client_email_change(p_reply uuid)
returns table(status text,client_id uuid,client_name text,old_email text,new_email text,projects jsonb,applied boolean,
  applied_at timestamptz,legacy_project_links integer,legacy_sourcing_links integer)
language sql security invoker set search_path = '' as $$
  select * from studio_private.apply_robin_client_email_change(p_reply)
$$;
revoke all on function public.studio_apply_robin_client_email_change(uuid) from public,anon,authenticated,service_role;
grant execute on function public.studio_apply_robin_client_email_change(uuid) to authenticated;

create function studio_private.last_client_viewer_rotation(p_project uuid,p_user uuid) returns timestamptz
language sql stable security invoker set search_path = '' as $$
  select max(d.applied_at) from public.studio_robin_client_email_changes d
  join public.studio_projects p on p.intake_client_id=d.client_id
  where p.id=p_project and d.applied_at is not null and (d.snapshot->>'old_identity')::uuid=p_user
    and exists(select 1 from jsonb_array_elements(d.projects) item where (item->>'project_id')::uuid=p.id)
$$;
revoke all on function studio_private.last_client_viewer_rotation(uuid,uuid) from public,anon,authenticated,service_role;

create or replace function public.studio_client_viewer_grant(p_project uuid,p_email text,p_name text,p_expires timestamptz)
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
  who:=studio_private.client_verified_email_identity(address);
  if who is null then return false; end if;
  observed_rotation:=studio_private.last_client_viewer_rotation(p_project,who);
  perform studio_private.lock_client_viewer_grant_account(who);
  -- Refuse a stale grant queued across a rotation commit, not a new and
  -- independently authorised grant against the post-rotation state.
  if observed_rotation is distinct from studio_private.last_client_viewer_rotation(p_project,who) then return false; end if;
  perform 1 from public.studio_client_views v where v.project_id=p_project for update;
  if not found or p_expires<=clock_timestamp() or not coalesce(studio_private.project_staff(true), false)
    or who is distinct from studio_private.client_verified_email_identity(address)
    or exists(select 1 from public.studio_members s where s.user_id=who and s.enabled)
  then return false; end if;
  insert into public.studio_client_memberships(project_id,user_id,email,display_name,expires_at,granted_by)
  values(p_project,who,address,btrim(p_name),p_expires,(select auth.uid()))
  on conflict(project_id,user_id) do update set email=excluded.email,display_name=excluded.display_name,
    expires_at=excluded.expires_at,revoked_at=null,granted_at=now(),granted_by=excluded.granted_by;
  return true;
end;
$$;
