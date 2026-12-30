-- Contact-only first email. A missing previous address can never identify
-- Viewer grants: the existing snapshot matches m.email = p_old, and apply
-- rechecks the exact nullable address using IS DISTINCT FROM under lock.
alter table public.studio_robin_client_email_changes
  alter column old_email drop not null,
  add constraint studio_robin_first_email_is_contact_only
    check (old_email is not null or (projects = '[]'::jsonb and snapshot->'grants' is not distinct from '[]'::jsonb));

-- '[none]' is an explicit precondition for an Add request, not an email.
-- Null still means an owner identified the client without specifying the old
-- address. Older deployments cannot match the marker against a real email.
create or replace function public.studio_stage_robin_client_email_change(p_reply uuid,p_client uuid,p_client_name text,p_old_email text,p_new_email text)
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
    or (p_client is null and nullif(previous_email,'[none]') is null and requested_name is null)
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
      and (nullif(previous_email,'[none]') is null or c.email=previous_email)
    order by c.id limit 2) into matched_ids;
  if cardinality(matched_ids)<>1 then
    status:=case when cardinality(matched_ids)>1 then 'client_ambiguous' else 'client_missing' end;
    return next; return;
  end if;
  select c.* into person from public.studio_clients c where c.id=matched_ids[1] for share;
  if not found or (requested_name is not null and studio_private.robin_intake_title(person.display_name) is distinct from requested_name)
    or (previous_email is not null and person.email is distinct from nullif(previous_email,'[none]'))
  then status:='stale'; return next; return; end if;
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
      and d.old_email is not distinct from person.email and d.new_email=requested_email and d.snapshot=state;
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
