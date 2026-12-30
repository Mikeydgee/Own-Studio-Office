-- The individual client record is internal. Email/access changes use a separate reviewed action.
alter table public.studio_clients
  add column phone text check (phone is null or (char_length(phone) between 3 and 40 and phone ~ '^[0-9+(). /xX-]+$' and phone ~ '[0-9]')),
  add column contact_preference text check (contact_preference in ('email','phone')),
  add column private_notes text check (char_length(private_notes) <= 2000),
  add column contact_version integer not null default 1;

create function studio_private.studio_client_contact_bump()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  new.contact_version := old.contact_version + 1;
  return new;
end;
$$;
revoke all on function studio_private.studio_client_contact_bump() from public,anon,authenticated,service_role;
create trigger studio_client_contact_bump before update on public.studio_clients
  for each row execute function studio_private.studio_client_contact_bump();

create function studio_private.client_contact_valid(p_name text,p_company text,p_phone text,p_preference text,p_notes text,p_email text)
returns boolean language sql immutable security invoker set search_path = '' as $$
  select coalesce(char_length(p_name) between 1 and 160 and p_name ~ '[^[:space:]]'
    and p_name !~ '[[:cntrl:]]'
    and (p_company is null or (char_length(p_company) between 1 and 160 and p_company ~ '[^[:space:]]' and p_company !~ '[[:cntrl:]]'))
    and (p_phone is null or (char_length(p_phone) between 3 and 40 and p_phone ~ '^[0-9+(). /xX-]+$' and p_phone ~ '[0-9]'))
    and (p_notes is null or (char_length(p_notes) <= 2000 and regexp_replace(p_notes,E'[\\n\\r\\t]','','g') !~ '[[:cntrl:]]'))
    and (p_email is null or (char_length(p_email) <= 254 and p_email ~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$'))
    and (p_preference is null or (p_preference='email' and p_email is not null) or (p_preference='phone' and p_phone is not null)), false);
$$;
revoke all on function studio_private.client_contact_valid(text,text,text,text,text,text) from public,anon,authenticated,service_role;

create function studio_private.update_client_contact(
  p_client uuid,p_expected_version integer,p_display_name text,p_company text,p_phone text,p_contact_preference text,p_private_notes text)
returns table(status text,contact_version integer) language plpgsql security definer set search_path = '' as $$
declare
  contact public.studio_clients%rowtype;
  v_name text := nullif(btrim(p_display_name),'');
  v_company text := nullif(btrim(p_company),'');
  v_phone text := nullif(btrim(p_phone),'');
  v_preference text := nullif(btrim(p_contact_preference),'');
  v_notes text := nullif(btrim(p_private_notes,E' \\t\\n\\r'),'');
begin
  if not coalesce(studio_private.project_staff(true) and public.studio_auth_session_active(), false) then
    raise exception 'Active owner session required' using errcode='42501';
  end if;
  if p_client is null or p_expected_version is null or p_expected_version<1 then
    return query select 'invalid'::text,null::integer; return;
  end if;
  select c.* into contact from public.studio_clients c where c.id=p_client for update;
  if not coalesce(studio_private.project_staff(true) and public.studio_auth_session_active(), false) then
    raise exception 'Active owner session required' using errcode='42501';
  end if;
  if contact.id is null then return query select 'missing'::text,null::integer; return; end if;
  if contact.contact_version<>p_expected_version then return query select 'stale'::text,null::integer; return; end if;
  if not studio_private.client_contact_valid(v_name,v_company,v_phone,v_preference,v_notes,contact.email) then
    return query select 'invalid'::text,null::integer; return;
  end if;
  if (contact.display_name,contact.company,contact.phone,contact.contact_preference,contact.private_notes)
    is not distinct from (v_name,v_company,v_phone,v_preference,v_notes) then
    return query select 'unchanged'::text,contact.contact_version; return;
  end if;
  update public.studio_clients c set display_name=v_name,company=v_company,phone=v_phone,contact_preference=v_preference,private_notes=v_notes
   where c.id=p_client returning c.contact_version into contact.contact_version;
  return query select 'updated'::text,contact.contact_version;
end;
$$;
revoke all on function studio_private.update_client_contact(uuid,integer,text,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function studio_private.update_client_contact(uuid,integer,text,text,text,text,text) to authenticated;

create function public.studio_update_client_contact(
  p_client uuid,p_expected_version integer,p_display_name text,p_company text,p_phone text,p_contact_preference text,p_private_notes text)
returns table(status text,contact_version integer) language sql security invoker set search_path = '' as $$
  select * from studio_private.update_client_contact(p_client,p_expected_version,p_display_name,p_company,p_phone,p_contact_preference,p_private_notes)
$$;
revoke all on function public.studio_update_client_contact(uuid,integer,text,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.studio_update_client_contact(uuid,integer,text,text,text,text,text) to authenticated;

create function studio_private.create_client_contact(
  p_request uuid,p_display_name text,p_email text,p_company text,p_phone text,p_contact_preference text,p_private_notes text)
returns table(status text,client_id uuid) language plpgsql security definer set search_path = '' as $$
declare
  contact public.studio_clients%rowtype;
  actor uuid := auth.uid();
  v_name text := nullif(btrim(p_display_name),'');
  v_email text := nullif(lower(btrim(p_email)),'');
  v_company text := nullif(btrim(p_company),'');
  v_phone text := nullif(btrim(p_phone),'');
  v_preference text := nullif(btrim(p_contact_preference),'');
  v_notes text := nullif(btrim(p_private_notes,E' \\t\\n\\r'),'');
begin
  if not coalesce(studio_private.project_staff(true) and public.studio_auth_session_active(), false) then
    raise exception 'Active owner session required' using errcode='42501';
  end if;
  if p_request is null or not studio_private.client_contact_valid(v_name,v_company,v_phone,v_preference,v_notes,v_email) then
    return query select 'invalid'::text,null::uuid; return;
  end if;
  insert into public.studio_clients(id,display_name,email,company,phone,contact_preference,private_notes,created_by)
    values(p_request,v_name,v_email,v_company,v_phone,v_preference,v_notes,actor)
    on conflict do nothing returning * into contact;
  if not coalesce(studio_private.project_staff(true) and public.studio_auth_session_active(), false) then
    raise exception 'Active owner session required' using errcode='42501';
  end if;
  if contact.id is not null then return query select 'created'::text,contact.id; return; end if;
  select c.* into contact from public.studio_clients c where c.id=p_request;
  if contact.id is not null then
    if contact.created_by=actor and (contact.display_name,contact.email,contact.company,contact.phone,contact.contact_preference,contact.private_notes)
        is not distinct from (v_name,v_email,v_company,v_phone,v_preference,v_notes) then
      return query select 'existing'::text,contact.id; return;
    end if;
    return query select 'conflict'::text,null::uuid; return;
  end if;
  return query select 'duplicate_email'::text,null::uuid;
end;
$$;
revoke all on function studio_private.create_client_contact(uuid,text,text,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function studio_private.create_client_contact(uuid,text,text,text,text,text,text) to authenticated;

create function public.studio_create_client_contact(
  p_request uuid,p_display_name text,p_email text,p_company text,p_phone text,p_contact_preference text,p_private_notes text)
returns table(status text,client_id uuid) language sql security invoker set search_path = '' as $$
  select * from studio_private.create_client_contact(p_request,p_display_name,p_email,p_company,p_phone,p_contact_preference,p_private_notes)
$$;
revoke all on function public.studio_create_client_contact(uuid,text,text,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.studio_create_client_contact(uuid,text,text,text,text,text,text) to authenticated;
