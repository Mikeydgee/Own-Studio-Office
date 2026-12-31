-- Immutable client-facing design/variation revisions. Legacy token approvals
-- are not copied or reinterpreted. A request or estimate cannot authorise spend.
create table public.studio_client_variations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_client_views(project_id) on delete cascade,
  source_review_id uuid not null,
  source_revision integer not null check (source_revision > 0),
  requested_by uuid not null references auth.users(id),
  request_text text not null check (char_length(btrim(request_text)) between 1 and 1200),
  requested_at timestamptz not null default now(),
  estimate_pence integer check (estimate_pence between 0 and 100000000),
  estimate_basis text check (char_length(estimate_basis) <= 500),
  estimate_at timestamptz,
  status text not null default 'requested' check (status in ('requested','quoted','accepted','declined','committed')),
  committed_at timestamptz,
  committed_by uuid references auth.users(id),
  unique (project_id, id)
);

create table public.studio_client_reviews (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_client_views(project_id) on delete cascade,
  variation_id uuid unique,
  current_revision integer not null default 1 check (current_revision > 0),
  created_at timestamptz not null default now(),
  unique(project_id,id),
  foreign key (project_id, variation_id) references public.studio_client_variations(project_id,id)
);

create table public.studio_client_review_revisions (
  review_id uuid not null references public.studio_client_reviews(id) on delete cascade,
  revision integer not null check (revision > 0),
  title text not null check (char_length(btrim(title)) between 1 and 160),
  scope text not null check (char_length(btrim(scope)) between 1 and 2000),
  drawing_ref text not null check (char_length(btrim(drawing_ref)) between 1 and 160),
  schedule_effect text not null check (char_length(btrim(schedule_effect)) between 1 and 400),
  amount_pence integer check (amount_pence between 0 and 100000000),
  vat_basis text check (vat_basis in ('included','excluded','not_applicable')),
  response_by date check (response_by is null or isfinite(response_by)),
  verification_ref text not null check (char_length(btrim(verification_ref)) between 1 and 300),
  issued_by uuid not null references auth.users(id),
  issued_at timestamptz not null default now(),
  primary key (review_id,revision),
  check ((amount_pence is null and vat_basis is null) or (amount_pence is not null and vat_basis is not null))
);

alter table public.studio_client_variations add foreign key (project_id, source_review_id)
  references public.studio_client_reviews(project_id,id);
alter table public.studio_client_variations add foreign key (source_review_id, source_revision)
  references public.studio_client_review_revisions(review_id,revision);

create table public.studio_client_review_receipts (
  review_id uuid not null,
  revision integer not null,
  outcome text not null check (outcome in ('accepted','declined')),
  client_user uuid not null references auth.users(id),
  client_name text not null check (char_length(btrim(client_name)) between 1 and 120),
  responded_at timestamptz not null default now(),
  primary key (review_id, revision),
  foreign key (review_id, revision) references public.studio_client_review_revisions(review_id,revision)
);

create index studio_client_reviews_by_project on public.studio_client_reviews(project_id);
create index studio_client_variations_by_project on public.studio_client_variations(project_id,requested_at desc);
alter table public.studio_client_variations enable row level security;
alter table public.studio_client_reviews enable row level security;
alter table public.studio_client_review_revisions enable row level security;
alter table public.studio_client_review_receipts enable row level security;
revoke all on public.studio_client_variations,public.studio_client_reviews,public.studio_client_review_revisions,
  public.studio_client_review_receipts from public, anon, authenticated;

create function public.studio_client_request_variation(p_project uuid,p_review uuid,p_revision integer,p_note text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare created uuid;
begin
  if not studio_private.client_project_member(p_project)
    or char_length(btrim(coalesce(p_note,''))) not between 1 and 1200 then return null; end if;
  perform 1 from public.studio_client_views v where v.project_id=p_project and v.published_at is not null for update;
  if not found then return null; end if;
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

create function public.studio_client_record_estimate(
  p_project uuid,p_request uuid,p_amount integer,p_evidence text
) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true),false) or p_amount is null or p_amount not between 0 and 100000000
    or char_length(btrim(coalesce(p_evidence,''))) not between 1 and 500 then return false; end if;
  update public.studio_client_variations set estimate_pence=p_amount, estimate_basis=btrim(p_evidence), estimate_at=now()
    where id=p_request and project_id=p_project and status='requested';
  return found;
end;
$$;

create function public.studio_client_issue_review(
  p_project uuid,p_review uuid,p_prior integer,p_request uuid,p_title text,p_scope text,p_drawing text,
  p_schedule text,p_amount integer,p_vat text,p_response_by date,p_evidence text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare r public.studio_client_reviews%rowtype;
  new_id uuid;
  next_revision integer;
begin
  if not coalesce(studio_private.project_staff(true),false) or not exists (
      select 1 from public.studio_client_views v where v.project_id=p_project)
    or char_length(btrim(coalesce(p_title,''))) not between 1 and 160
    or char_length(btrim(coalesce(p_scope,''))) not between 1 and 2000
    or char_length(btrim(coalesce(p_drawing,''))) not between 1 and 160
    or char_length(btrim(coalesce(p_schedule,''))) not between 1 and 400
    or char_length(btrim(coalesce(p_evidence,''))) not between 1 and 300
    or (p_amount is not null and p_amount not between 0 and 100000000)
    or ((p_amount is null) <> (p_vat is null))
    or (p_vat is not null and p_vat not in ('included','excluded','not_applicable'))
    or (p_response_by is not null and (not isfinite(p_response_by)
      or p_response_by < (now() at time zone 'Europe/London')::date))
    or (p_request is not null and (p_amount is null or p_response_by is null)) then return null; end if;

  perform 1 from public.studio_client_views v where v.project_id=p_project for update;
  if not found then return null; end if;
  if p_request is not null then
    perform 1 from public.studio_client_variations v
      where v.id=p_request and v.project_id=p_project and v.status in ('requested','quoted','declined') for update;
    if not found then return null; end if;
  end if;

  if p_review is null then
    if p_prior is not null or (p_request is not null and exists (
      select 1 from public.studio_client_reviews x where x.variation_id=p_request)) then return null; end if;
    insert into public.studio_client_reviews(project_id,variation_id) values(p_project,p_request) returning id into new_id;
    next_revision:=1;
  else
    select * into r from public.studio_client_reviews x where x.id=p_review and x.project_id=p_project
      and x.variation_id is not distinct from p_request and x.current_revision=p_prior for update;
    if not found then return null; end if;
    new_id:=r.id;
    next_revision:=r.current_revision+1;
    update public.studio_client_reviews set current_revision=next_revision where id=r.id;
  end if;
  insert into public.studio_client_review_revisions
    (review_id,revision,title,scope,drawing_ref,schedule_effect,amount_pence,vat_basis,response_by,verification_ref,issued_by)
  values(new_id,next_revision,btrim(p_title),btrim(p_scope),btrim(p_drawing),btrim(p_schedule),p_amount,p_vat,
    p_response_by,btrim(p_evidence),(select auth.uid()));
  if p_request is not null then update public.studio_client_variations set status='quoted' where id=p_request; end if;
  return new_id;
end;
$$;

create function public.studio_client_respond_review(
  p_project uuid,p_review uuid,p_revision integer,p_outcome text
) returns boolean language plpgsql security definer set search_path = '' as $$
declare request_id uuid; who text;
begin
  if not studio_private.client_project_member(p_project) or p_outcome is null or p_outcome not in ('accepted','declined')
    then return false; end if;
  perform 1 from public.studio_client_views v where v.project_id=p_project and v.published_at is not null for update;
  if not found then return false; end if;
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
  select m.display_name into who from public.studio_client_memberships m
    where m.project_id=p_project and m.user_id=(select auth.uid()) and m.revoked_at is null and m.expires_at>now() for share;
  if who is null then return false; end if;
  insert into public.studio_client_review_receipts(review_id,revision,outcome,client_user,client_name)
    values(p_review,p_revision,p_outcome,(select auth.uid()),who) on conflict (review_id,revision) do nothing;
  if not found then return false; end if;
  if request_id is not null then update public.studio_client_variations set status=p_outcome where id=request_id; end if;
  return true;
end;
$$;

-- Records the studio's permission to proceed in this workflow, not an external
-- order, payment, or message. The current exact accepted firm quote is mandatory.
create function public.studio_client_confirm_variation(p_project uuid,p_request uuid,p_revision integer)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true),false) then return false; end if;
  perform 1 from public.studio_client_views v where v.project_id=p_project for update;
  if not found then return false; end if;
  update public.studio_client_variations x set status='committed', committed_at=now(), committed_by=(select auth.uid())
    where x.project_id=p_project and x.id=p_request and x.status='accepted' and exists (
      select 1 from public.studio_client_reviews r join public.studio_client_review_receipts q
        on q.review_id=r.id and q.revision=r.current_revision
      join public.studio_client_review_revisions e on e.review_id=q.review_id and e.revision=q.revision
      where r.project_id=p_project and r.variation_id=x.id and r.current_revision=p_revision
        and q.outcome='accepted' and q.client_user=x.requested_by and e.amount_pence is not null
    );
  return found;
end;
$$;

create function public.studio_client_review_bundle(p_project uuid,p_owner boolean default false)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare payload jsonb;
begin
  if p_owner is true then
    if not coalesce(studio_private.project_staff(true),false) then return null; end if;
  elsif not studio_private.client_project_member(p_project) then return null; end if;
  select jsonb_build_object(
    'reviews',coalesce((
      select jsonb_agg(jsonb_build_object('id',r.id,'variation_id',r.variation_id,'revision',e.revision,'title',e.title,
        'scope',e.scope,'drawing_ref',e.drawing_ref,'schedule_effect',e.schedule_effect,'amount_pence',e.amount_pence,
        'vat_basis',e.vat_basis,'response_by',e.response_by,'outcome',q.outcome) order by e.issued_at desc)
      from public.studio_client_reviews r join public.studio_client_review_revisions e on e.review_id=r.id and e.revision=r.current_revision
      left join public.studio_client_review_receipts q on q.review_id=e.review_id and q.revision=e.revision
      left join public.studio_client_variations x on x.id=r.variation_id
      where r.project_id=p_project and (p_owner is true or r.variation_id is null or x.requested_by=(select auth.uid()))
    ),'[]'::jsonb),
    'receipts',coalesce((
      select jsonb_agg(jsonb_build_object('id',r.id,'revision',e.revision,'title',e.title,'scope',e.scope,
        'drawing_ref',e.drawing_ref,'schedule_effect',e.schedule_effect,'amount_pence',e.amount_pence,'vat_basis',e.vat_basis,
        'response_by',e.response_by,'client_name',q.client_name,'responded_at',q.responded_at,'outcome',q.outcome)
        order by q.responded_at desc)
      from public.studio_client_reviews r join public.studio_client_review_receipts q on q.review_id=r.id
      join public.studio_client_review_revisions e on e.review_id=q.review_id and e.revision=q.revision
      left join public.studio_client_variations x on x.id=r.variation_id
      where r.project_id=p_project and (p_owner is true or r.variation_id is null or x.requested_by=(select auth.uid()))
    ),'[]'::jsonb),
    'variations',coalesce((
      select jsonb_agg(jsonb_build_object('id',x.id,'note',x.request_text,'status',x.status,'estimate_pence',x.estimate_pence,
        'source_review_id',x.source_review_id,'source_revision',x.source_revision) order by x.requested_at desc)
      from public.studio_client_variations x where x.project_id=p_project
        and (p_owner is true or x.requested_by=(select auth.uid()))
    ),'[]'::jsonb)
  ) into payload;
  return payload;
end;
$$;

revoke all on function public.studio_client_request_variation(uuid,uuid,integer,text),
  public.studio_client_record_estimate(uuid,uuid,integer,text),
  public.studio_client_issue_review(uuid,uuid,integer,uuid,text,text,text,text,integer,text,date,text),
  public.studio_client_respond_review(uuid,uuid,integer,text),
  public.studio_client_confirm_variation(uuid,uuid,integer), public.studio_client_review_bundle(uuid,boolean)
  from public, anon, authenticated;
grant execute on function public.studio_client_request_variation(uuid,uuid,integer,text),
  public.studio_client_record_estimate(uuid,uuid,integer,text),
  public.studio_client_issue_review(uuid,uuid,integer,uuid,text,text,text,text,integer,text,date,text),
  public.studio_client_respond_review(uuid,uuid,integer,text),
  public.studio_client_confirm_variation(uuid,uuid,integer), public.studio_client_review_bundle(uuid,boolean)
  to authenticated;
