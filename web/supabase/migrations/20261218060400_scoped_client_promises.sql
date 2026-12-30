-- A studio promise is an exact project record, not a queue event or a cron log.
create table public.studio_client_promises (
  id uuid primary key,
  project_id uuid not null references public.studio_projects(id) on delete restrict,
  title text not null check (char_length(btrim(title)) between 1 and 160),
  next_step text not null check (char_length(btrim(next_step)) between 1 and 600),
  due_on date not null check (isfinite(due_on)),
  assignee_agent text check (assignee_agent in ('michael','pam','meredith','oscar','nick','iris','angela')),
  assignee_person uuid references auth.users(id) on delete restrict,
  email_task_id uuid references public.studio_tasks(id) on delete restrict,
  expected_recipient text check (expected_recipient is null or (
    char_length(expected_recipient) <= 254 and expected_recipient ~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$'
  )),
  handover_revision integer,
  evidence_planned_at timestamptz not null default now(),
  client_title text check (char_length(btrim(client_title)) between 1 and 160),
  client_next_step text check (char_length(btrim(client_next_step)) between 1 and 360),
  state text not null default 'open' check (state in ('open','blocked','unknown','delivered')),
  state_note text check (state_note is null or char_length(btrim(state_note)) between 1 and 500),
  evidence jsonb,
  revision integer not null default 1 check (revision > 0),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint studio_promise_handover foreign key (project_id,handover_revision)
    references public.studio_client_handover(project_id,revision),
  check ((assignee_person is null) <> (assignee_agent is null)),
  check (email_task_id is null or handover_revision is null),
  check ((email_task_id is null) = (expected_recipient is null)),
  check ((client_title is null) = (client_next_step is null)),
  check ((state='delivered') = (evidence is not null)),
  check (state not in ('blocked','unknown') or state_note is not null)
);
create index studio_promise_by_project on public.studio_client_promises(project_id,due_on,id);
create index studio_promise_pending on public.studio_client_promises(due_on,id) where state <> 'delivered';

create table public.studio_client_promise_events (
  id uuid primary key,
  promise_id uuid not null references public.studio_client_promises(id) on delete restrict,
  revision integer not null check (revision > 0),
  kind text not null check (kind in ('created','details','state','unshared')),
  actor uuid references auth.users(id) on delete set null,
  recorded_at timestamptz not null default now(),
  snapshot jsonb not null,
  unique(promise_id,revision)
);
alter table public.studio_client_promises enable row level security;
alter table public.studio_client_promise_events enable row level security;
revoke all on public.studio_client_promises, public.studio_client_promise_events from public, anon, authenticated;
grant select on public.studio_client_promises, public.studio_client_promise_events to authenticated;
create policy studio_promises_staff_read on public.studio_client_promises for select to authenticated
  using ((select studio_private.project_staff()));
create policy studio_promise_events_owner_read on public.studio_client_promise_events for select to authenticated
  using ((select studio_private.project_staff(true)));

create function studio_private.promise_task_scope(p_project uuid,p_task uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.studio_tasks t where t.id=p_task
    and (t.project_id=p_project or t.context_project_id=p_project)
    and (t.project_id is null or t.project_id=p_project)
    and (t.context_project_id is null or t.context_project_id=p_project)
    and not t.owner_only and t.agent <> 'oscar')
$$;
revoke all on function studio_private.promise_task_scope(uuid,uuid) from public, anon, authenticated;

create function public.studio_save_client_promise(
  p_project uuid,p_id uuid,p_event uuid,p_prior integer,p_title text,p_step text,p_due date,
  p_agent text,p_person uuid,p_task uuid,p_expected_recipient text,p_handover integer,p_client_title text,p_client_step text
) returns boolean language plpgsql security definer set search_path='' as $$
declare saved public.studio_client_promises;
begin
  if not coalesce(studio_private.project_staff(true),false) or p_project is null or p_id is null or p_event is null
    or p_prior is null or p_prior < 0 then return false; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('studio-promise:'||p_id::text,0));
  if exists (select 1 from public.studio_client_promise_events e where e.id=p_event) then
    return exists (select 1 from public.studio_client_promise_events e
      join public.studio_client_promises p on p.id=e.promise_id
      where e.id=p_event and p.id=p_id and p.project_id=p_project and e.kind in ('created','details')
        and e.actor=(select auth.uid()));
  end if;
  if char_length(btrim(coalesce(p_title,''))) not between 1 and 160
    or char_length(btrim(coalesce(p_step,''))) not between 1 and 600 or p_due is null or not isfinite(p_due)
    or (p_agent is null) = (p_person is null)
    or (p_agent is not null and p_agent not in ('michael','pam','meredith','oscar','nick','iris','angela'))
    or (p_person is not null and not exists (select 1 from public.studio_members m where m.user_id=p_person and m.enabled))
    or (p_task is not null and (p_handover is not null or not studio_private.promise_task_scope(p_project,p_task)))
    or (p_task is null) <> (p_expected_recipient is null)
    or (p_expected_recipient is not null and (
      char_length(btrim(p_expected_recipient))>254 or btrim(p_expected_recipient) !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$'
    ))
    or (p_handover is not null and not exists (
      select 1 from public.studio_client_handover h where h.project_id=p_project and h.revision=p_handover
    ))
    or (p_client_title is null) <> (p_client_step is null)
    or (p_client_title is not null and char_length(btrim(p_client_title)) not between 1 and 160)
    or (p_client_step is not null and char_length(btrim(p_client_step)) not between 1 and 360)
    or not exists (select 1 from public.studio_projects p where p.id=p_project)
  then return false; end if;
  if p_prior=0 then
    insert into public.studio_client_promises(id,project_id,title,next_step,due_on,assignee_agent,assignee_person,email_task_id,expected_recipient,
      handover_revision,client_title,client_next_step,created_by,updated_by)
    values(p_id,p_project,btrim(p_title),btrim(p_step),p_due,p_agent,p_person,p_task,lower(btrim(p_expected_recipient)),p_handover,
      btrim(p_client_title),btrim(p_client_step),(select auth.uid()),(select auth.uid()))
    on conflict (id) do nothing returning * into saved;
  else
    update public.studio_client_promises p
    set title=btrim(p_title),next_step=btrim(p_step),due_on=p_due,assignee_agent=p_agent,assignee_person=p_person,
      email_task_id=p_task,expected_recipient=lower(btrim(p_expected_recipient)),handover_revision=p_handover,
      evidence_planned_at=case when (p.email_task_id,p.expected_recipient,p.handover_revision)
        is distinct from (p_task,lower(btrim(p_expected_recipient)),p_handover) then now() else p.evidence_planned_at end,
      client_title=btrim(p_client_title),client_next_step=btrim(p_client_step),
      revision=p.revision+1,updated_by=(select auth.uid()),updated_at=now()
    where p.id=p_id and p.project_id=p_project and p.revision=p_prior and p.state <> 'delivered' returning * into saved;
  end if;
  if saved.id is null then return false; end if;
  insert into public.studio_client_promise_events(id,promise_id,revision,kind,actor,snapshot)
  values(p_event,saved.id,saved.revision,case when p_prior=0 then 'created' else 'details' end,(select auth.uid()),to_jsonb(saved));
  return true;
end;
$$;

create function studio_private.client_promise_mail_proof(p public.studio_client_promises,p_mail uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('kind','provider_delivery','id',o.id,'actor',o.approved_by,'occurred_at',o.delivery_event_at,
    'provider_ref',o.provider_id,'subject',o.subject,'recipient',o.recipient,'task',o.task_id)
  from public.studio_outbox o
  where o.id=p_mail and o.task_id=p.email_task_id and studio_private.promise_task_scope(p.project_id,o.task_id)
    and o.status='sent' and o.delivery_status='delivered' and o.delivery_event_at >= p.evidence_planned_at and o.delivery_event_at <= now()
    and o.approved_at >= p.evidence_planned_at and o.sent_at is not null
    and nullif(btrim(o.provider_id),'') is not null and o.approved_by is not null
    and o.recipient=p.expected_recipient and o.approval_snapshot->>'recipient'=o.recipient and o.approval_snapshot->>'subject'=o.subject
    and o.approval_snapshot->>'body'=o.body
$$;
revoke all on function studio_private.client_promise_mail_proof(public.studio_client_promises,uuid) from public, anon, authenticated;

create function public.studio_update_client_promise_state(
  p_project uuid,p_id uuid,p_event uuid,p_prior integer,p_state text,p_note text,p_mail uuid
) returns boolean language plpgsql security definer set search_path='' as $$
declare current_promise public.studio_client_promises; proof jsonb; is_owner boolean;
begin
  if not coalesce(studio_private.project_staff(),false) or p_project is null or p_id is null or p_event is null
    or p_prior is null or (p_state in ('open','blocked','unknown','delivered')) is not true
    or char_length(coalesce(p_note,'')) > 500 then return false; end if;
  is_owner := coalesce(studio_private.project_staff(true),false);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('studio-promise:'||p_id::text,0));
  select p.* into current_promise from public.studio_client_promises p
    where p.id=p_id and p.project_id=p_project for update;
  if not found or (not is_owner and (current_promise.assignee_person is distinct from (select auth.uid()) or p_state='delivered'))
  then return false; end if;
  if exists (select 1 from public.studio_client_promise_events e where e.id=p_event) then
    return exists (select 1 from public.studio_client_promise_events e where e.id=p_event and e.promise_id=p_id
      and e.kind='state' and e.actor=(select auth.uid()) and e.snapshot->>'state'=p_state);
  end if;
  if current_promise.revision<>p_prior or current_promise.state='delivered'
    or (p_state in ('blocked','unknown') and nullif(btrim(p_note),'') is null) then return false; end if;

  if p_state='delivered' then
    if p_mail is not null and current_promise.email_task_id is not null then
      proof := studio_private.client_promise_mail_proof(current_promise,p_mail);
    elsif p_mail is null and current_promise.handover_revision is not null then
      select jsonb_build_object('kind','named_handover','id',r.project_id,'revision',r.revision,
        'actor',r.client_user,'actor_label',r.client_name,'occurred_at',r.signed_at) into proof
      from public.studio_client_handover_receipts r
      where r.project_id=p_project and r.revision=current_promise.handover_revision
        and r.signed_at>=current_promise.evidence_planned_at and r.signed_at<=now();
    end if;
    if proof is null then return false; end if;
  elsif p_mail is not null then return false;
  end if;

  update public.studio_client_promises p set state=p_state,state_note=nullif(btrim(p_note),''),
    evidence=proof,revision=p.revision+1,updated_by=(select auth.uid()),updated_at=now()
  where p.id=p_id and p.project_id=p_project returning * into current_promise;
  insert into public.studio_client_promise_events(id,promise_id,revision,kind,actor,snapshot)
  values(p_event,p_id,current_promise.revision,'state',(select auth.uid()),to_jsonb(current_promise));
  return true;
end;
$$;

-- Stop showing a shared summary without changing a delivered promise or proof.
create function public.studio_unshare_client_promise(p_project uuid,p_id uuid,p_event uuid,p_prior integer)
returns boolean language plpgsql security definer set search_path='' as $$
declare saved public.studio_client_promises;
begin
  if not coalesce(studio_private.project_staff(true),false) or p_project is null or p_id is null or p_event is null then return false; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('studio-promise:'||p_id::text,0));
  if exists(select 1 from public.studio_client_promise_events e where e.id=p_event) then
    return exists(select 1 from public.studio_client_promise_events e
      join public.studio_client_promises p on p.id=e.promise_id where e.id=p_event and p.id=p_id
      and p.project_id=p_project and e.kind='unshared' and e.actor=(select auth.uid()));
  end if;
  update public.studio_client_promises p set client_title=null,client_next_step=null,revision=p.revision+1,
    updated_at=now(),updated_by=(select auth.uid())
  where p.id=p_id and p.project_id=p_project and p.revision=p_prior and p.client_title is not null
  returning * into saved;
  if not found then return false; end if;
  insert into public.studio_client_promise_events(id,promise_id,revision,kind,actor,snapshot)
  values(p_event,p_id,saved.revision,'unshared',(select auth.uid()),to_jsonb(saved));
  return true;
end;
$$;

create function public.studio_client_promise_choices(p_project uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not coalesce(studio_private.project_staff(true),false)
    or not exists(select 1 from public.studio_projects p where p.id=p_project) then return null; end if;
  return jsonb_build_object(
    'people',(select coalesce(jsonb_agg(jsonb_build_object('id',m.user_id,'label',
      coalesce(nullif(btrim(to_jsonb(u)->>'email'),''),'Studio member')) order by to_jsonb(u)->>'email'),'[]'::jsonb)
      from public.studio_members m join auth.users u on u.id=m.user_id where m.enabled),
    'tasks',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title) order by created_at desc),'[]'::jsonb)
      from (select t.id,t.title,t.created_at from public.studio_tasks t where
        (t.project_id=p_project or t.context_project_id=p_project) and studio_private.promise_task_scope(p_project,t.id)
        order by t.created_at desc limit 100) q),
    'handover',(select coalesce(jsonb_agg(h.revision order by h.revision desc),'[]'::jsonb)
      from public.studio_client_handover h where h.project_id=p_project),
    'mail',(select coalesce(jsonb_agg(proofs.value || jsonb_build_object('promise',p.id)),'[]'::jsonb)
      from public.studio_client_promises p join public.studio_outbox o on o.task_id=p.email_task_id
      cross join lateral (select studio_private.client_promise_mail_proof(p,o.id) as value) proofs
      where p.project_id=p_project and p.state<>'delivered' and proofs.value is not null)
  );
end;
$$;

create function public.studio_client_promise_due(p_offset integer default 0)
returns table(id uuid,project_id uuid,project_title text,title text,next_step text,due_on date,state text,
  state_note text,assignee_agent text,assignee_label text,assignee_unavailable boolean,total bigint)
language sql stable security definer set search_path='' as $$
  select p.id,p.project_id,j.title,p.title,p.next_step,p.due_on,p.state,p.state_note,p.assignee_agent,
    nullif(btrim(to_jsonb(u)->>'email'),''),p.assignee_person is not null and not coalesce(m.enabled,false),count(*) over()
  from public.studio_client_promises p join public.studio_projects j on j.id=p.project_id
  left join public.studio_members m on m.user_id=p.assignee_person
  left join auth.users u on u.id=p.assignee_person
  where studio_private.project_staff(true) and p.state <> 'delivered'
    and (p.due_on <= (now() at time zone 'Europe/London')::date or p.state in ('blocked','unknown')
      or (p.assignee_person is not null and not coalesce(m.enabled,false)))
  order by p.due_on,p.id limit 25 offset greatest(coalesce(p_offset,0),0)
$$;

-- Named client scope is rechecked at the source, and the DTO intentionally has
-- no IDs, proof, addresses, staff names, task titles, private text or notes.
create function public.studio_client_viewer_promises(p_project uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not coalesce(studio_private.client_project_member(p_project),false) then return null; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('title',client_title,'next_step',client_next_step,'due_on',due_on,'state',state)
    order by due_on,id),'[]'::jsonb)
    from (select p.id,p.client_title,p.client_next_step,p.due_on,p.state
      from public.studio_client_promises p where p.project_id=p_project and p.client_title is not null
      order by (p.state='delivered'),p.due_on,p.id limit 30) shared);
end;
$$;

revoke all on function public.studio_save_client_promise(uuid,uuid,uuid,integer,text,text,date,text,uuid,uuid,text,integer,text,text),
  public.studio_update_client_promise_state(uuid,uuid,uuid,integer,text,text,uuid),
  public.studio_unshare_client_promise(uuid,uuid,uuid,integer),public.studio_client_promise_choices(uuid),public.studio_client_promise_due(integer),public.studio_client_viewer_promises(uuid)
  from public,anon,authenticated;
grant execute on function public.studio_save_client_promise(uuid,uuid,uuid,integer,text,text,date,text,uuid,uuid,text,integer,text,text),
  public.studio_update_client_promise_state(uuid,uuid,uuid,integer,text,text,uuid),
  public.studio_unshare_client_promise(uuid,uuid,uuid,integer),public.studio_client_promise_choices(uuid),public.studio_client_promise_due(integer),public.studio_client_viewer_promises(uuid)
  to authenticated;
