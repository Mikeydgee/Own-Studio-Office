-- Optional provisional supply-only price range. Internal policies and input
-- attestations are immutable records with no public table grants. This does
-- not issue a quote, place an order, notify anyone, or change project state.
create table public.studio_client_estimate_policies (
  project_id uuid not null references public.studio_client_views(project_id) on delete cascade,
  version integer not null check(version>0),
  low_uplift_bps integer not null check(low_uplift_bps between 1 and 50000),
  high_uplift_bps integer not null check(high_uplift_bps between 2 and 50000 and high_uplift_bps>low_uplift_bps),
  vat_treatment text not null check(vat_treatment in ('included','not_applicable')),
  vat_bps integer not null check(vat_bps between 0 and 10000
    and (vat_treatment='included' or vat_bps=0)),
  effective_on date not null check(isfinite(effective_on)),
  valid_until date not null check(isfinite(valid_until) and valid_until between effective_on and effective_on+365),
  private_basis text not null check(char_length(btrim(private_basis)) between 1 and 500),
  approved_by uuid not null references auth.users(id),
  approved_at timestamptz not null default now(),
  primary key(project_id,version)
);

create table public.studio_client_estimate_inputs (
  variation_id uuid not null references public.studio_client_variations(id) on delete cascade,
  revision integer not null check(revision>0),
  project_id uuid not null,
  design_revision integer not null check(design_revision>0),
  sourcing_item uuid not null,
  sourcing_revision integer not null check(sourcing_revision>0),
  policy_version integer not null,
  quantity integer not null check(quantity between 1 and 10000),
  net_unit_pence integer not null check(net_unit_pence between 1 and 100000000),
  cost_checked_on date not null check(isfinite(cost_checked_on)),
  cost_valid_until date not null check(isfinite(cost_valid_until)
    and cost_valid_until between cost_checked_on and cost_checked_on+90),
  private_evidence text not null check(char_length(btrim(private_evidence)) between 1 and 500),
  verified_by uuid not null references auth.users(id),
  verified_at timestamptz not null default now(),
  primary key(variation_id,revision),
  foreign key(project_id,policy_version) references public.studio_client_estimate_policies(project_id,version),
  foreign key(sourcing_item,sourcing_revision) references public.studio_sourcing_decisions(item_id,revision) on delete restrict
);
alter table public.studio_client_estimate_policies enable row level security;
alter table public.studio_client_estimate_inputs enable row level security;
revoke all on public.studio_client_estimate_policies,public.studio_client_estimate_inputs
  from public,anon,authenticated;

create function public.studio_approve_variation_estimate_policy(
  p_project uuid,p_expected integer,p_low_bps integer,p_high_bps integer,p_vat_treatment text,
  p_vat_bps integer,p_starts date,p_expires date,p_evidence text
) returns integer language plpgsql security definer set search_path = '' as $$
declare latest integer;
  today date := (now() at time zone 'Europe/London')::date;
begin
  if not coalesce(studio_private.project_staff(true),false)
    or p_low_bps is null or p_low_bps not between 1 and 50000
    or p_high_bps is null or p_high_bps not between 2 and 50000 or p_high_bps<=p_low_bps
    or p_vat_treatment is null or p_vat_treatment not in ('included','not_applicable')
    or p_vat_bps is null or p_vat_bps not between 0 and 10000
    or (p_vat_treatment='not_applicable' and p_vat_bps<>0)
    or p_starts is null or not isfinite(p_starts) or p_starts>today
    or p_expires is null or not isfinite(p_expires) or p_expires<today
    or p_expires not between p_starts and p_starts+365
    or char_length(btrim(coalesce(p_evidence,''))) not between 1 and 500 then return null; end if;
  perform 1 from public.studio_client_views v where v.project_id=p_project for update;
  if not found then return null; end if;
  select coalesce(max(v.version),0) into latest from public.studio_client_estimate_policies v where v.project_id=p_project;
  if latest is distinct from p_expected then return null; end if;
  insert into public.studio_client_estimate_policies
    (project_id,version,low_uplift_bps,high_uplift_bps,vat_treatment,vat_bps,effective_on,valid_until,private_basis,approved_by)
  values(p_project,latest+1,p_low_bps,p_high_bps,p_vat_treatment,p_vat_bps,p_starts,p_expires,
    btrim(p_evidence),(select auth.uid()));
  return latest+1;
end;
$$;

create function public.studio_verify_variation_estimate_inputs(
  p_project uuid,p_request uuid,p_item uuid,p_terms_revision integer,p_policy_version integer,
  p_checked_on date,p_expires date,p_evidence text
) returns integer language plpgsql security definer set search_path = '' as $$
declare chosen public.studio_sourcing_items%rowtype;
  prior public.studio_client_estimate_inputs%rowtype;
  origin integer;
  latest_policy public.studio_client_estimate_policies%rowtype;
  today date := (now() at time zone 'Europe/London')::date;
  next_revision integer;
begin
  if not coalesce(studio_private.project_staff(true),false)
    or p_checked_on is null or not isfinite(p_checked_on) or p_checked_on>today
    or p_expires is null or not isfinite(p_expires) or p_expires<today
    or p_expires not between p_checked_on and p_checked_on+90
    or char_length(btrim(coalesce(p_evidence,''))) not between 1 and 500 then return null; end if;
  perform 1 from public.studio_client_views v where v.project_id=p_project for update;
  if not found then return null; end if;
  select x.source_revision into origin from public.studio_client_variations x
    join public.studio_client_reviews d on d.id=x.source_review_id and d.project_id=x.project_id
      and d.current_revision=x.source_revision
    where x.project_id=p_project and x.id=p_request and x.status='requested';
  if not found then return null; end if;
  select * into latest_policy from public.studio_client_estimate_policies v where v.project_id=p_project
    order by version desc limit 1;
  if not found or latest_policy.version is distinct from p_policy_version
    or today not between latest_policy.effective_on and latest_policy.valid_until then return null; end if;
  select i.* into chosen from public.studio_sourcing_items i
    join public.studio_sourcing_decisions d on d.item_id=i.id and d.revision=i.terms_revision and d.outcome='approved'
      and d.shown_terms=studio_private.sourcing_terms(i)
    where i.id=p_item and i.project_id=p_project and i.voided_at is null
      and i.status in ('approved','ordered','delivered','installed')
      and i.quantity between 1 and 10000 and i.price_pence between 1 and 100000000
      and i.terms_revision=p_terms_revision and i.decision_revision=p_terms_revision for share of i;
  if not found then return null; end if;
  select * into prior from public.studio_client_estimate_inputs e
    where e.variation_id=p_request order by e.revision desc limit 1;
  if found and prior.project_id=p_project and prior.design_revision=origin
    and prior.sourcing_item=p_item and prior.sourcing_revision=p_terms_revision and prior.policy_version=p_policy_version
    and prior.quantity=chosen.quantity and prior.net_unit_pence=chosen.price_pence
    and prior.cost_checked_on=p_checked_on and prior.cost_valid_until=p_expires and prior.private_evidence=btrim(p_evidence)
    then return prior.revision; end if;
  next_revision:=coalesce(prior.revision,0)+1;
  insert into public.studio_client_estimate_inputs
    (variation_id,revision,project_id,design_revision,sourcing_item,sourcing_revision,policy_version,quantity,net_unit_pence,
      cost_checked_on,cost_valid_until,private_evidence,verified_by)
  values(p_request,next_revision,p_project,origin,p_item,p_terms_revision,p_policy_version,chosen.quantity,chosen.price_pence,
    p_checked_on,p_expires,btrim(p_evidence),(select auth.uid()));
  return next_revision;
end;
$$;

create function studio_private.evaluate_client_variation_estimate(p_project uuid,p_request uuid)
returns table(variation_id uuid,state text,reason text,low_pence integer,high_pence integer,currency text,
  vat_treatment text,checked_on date,valid_until date)
language sql stable security definer set search_path = '' as $$
  with evidence as (
    select x.id,x.source_revision, r.current_revision,
      p.version as policy_version,p.effective_on,p.valid_until as policy_expires,p.vat_treatment,
      e.revision as input_revision,e.policy_version as input_policy,e.design_revision,
      e.cost_checked_on,e.cost_valid_until, i.id as item_id,
      -- Integer pence, exact numeric intermediate, round up once, at the
      -- end. The uplift bands are approved amounts added to the net basis.
      ceil(e.net_unit_pence::numeric*e.quantity*(10000+p.low_uplift_bps)*(10000+p.vat_bps)/100000000) as low,
      ceil(e.net_unit_pence::numeric*e.quantity*(10000+p.high_uplift_bps)*(10000+p.vat_bps)/100000000) as high
    from public.studio_client_variations x
    left join public.studio_client_reviews r on r.project_id=x.project_id and r.id=x.source_review_id
    left join lateral (
      select * from public.studio_client_estimate_policies a where a.project_id=x.project_id order by version desc limit 1
    ) p on true
    left join lateral (
      select * from public.studio_client_estimate_inputs a where a.project_id=x.project_id and a.variation_id=x.id
        order by revision desc limit 1
    ) e on true
    left join public.studio_sourcing_items i on i.project_id=x.project_id and i.id=e.sourcing_item and i.voided_at is null
      and i.status in ('approved','ordered','delivered','installed')
      and i.terms_revision=e.sourcing_revision and i.decision_revision=e.sourcing_revision
      and i.price_pence=e.net_unit_pence and i.quantity=e.quantity and exists (
        select 1 from public.studio_sourcing_decisions d
        where d.item_id=i.id and d.revision=i.terms_revision and d.outcome='approved'
          and d.shown_terms=studio_private.sourcing_terms(i)
      )
    where x.project_id=p_project and x.id=p_request and x.status='requested'
  ), status as (
    select e.*,case
      when e.current_revision is distinct from e.source_revision then 'design_changed'
      when e.policy_version is null then 'need_policy'
      when (now() at time zone 'Europe/London')::date not between e.effective_on and e.policy_expires then 'policy_expired'
      when e.input_revision is null then 'need_inputs'
      when e.input_policy is distinct from e.policy_version then 'policy_changed'
      when e.design_revision is distinct from e.source_revision or e.item_id is null then 'inputs_changed'
      when (now() at time zone 'Europe/London')::date>e.cost_valid_until then 'inputs_expired'
      when e.low is null or e.high is null or e.low<1 or e.high<=e.low or e.high>100000000 then 'manual_review'
      else 'verified_basis' end as requirement
    from evidence e
  )
  select s.id,case when s.requirement='verified_basis' then 'ready' else 'pending' end,s.requirement,
    case when s.requirement='verified_basis' then s.low::integer else null end,
    case when s.requirement='verified_basis' then s.high::integer else null end,
    'GBP'::text,
    case when s.requirement='verified_basis' then s.vat_treatment else null end,
    case when s.requirement='verified_basis' then s.cost_checked_on else null end,
    case when s.requirement='verified_basis' then least(s.cost_valid_until,s.policy_expires) else null end
  from status s
$$;
revoke all on function studio_private.evaluate_client_variation_estimate(uuid,uuid) from public,anon,authenticated;

create function public.studio_client_variation_estimates(p_project uuid)
returns table(variation_id uuid,state text,reason text,low_pence integer,high_pence integer,currency text,
  vat_treatment text,checked_on date,valid_until date)
language sql stable security definer set search_path = '' as $$
  select safe.* from public.studio_client_variations x
    cross join lateral studio_private.evaluate_client_variation_estimate(p_project,x.id) safe
    where x.project_id=p_project and x.requested_by=(select auth.uid())
      and studio_private.client_project_member(p_project)
$$;

create function public.studio_client_estimate_admin(p_project uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'policy',(
      select jsonb_build_object('version',p.version,'effective_on',p.effective_on,'valid_until',p.valid_until,
        'vat_treatment',p.vat_treatment)
      from public.studio_client_estimate_policies p where p.project_id=v.project_id order by version desc limit 1
    ),
    'items',coalesce((
      select jsonb_agg(jsonb_build_object('id',i.id,'title',i.title,'revision',i.terms_revision,'quantity',i.quantity))
      from (select a.* from public.studio_sourcing_items a
        join public.studio_sourcing_decisions d on d.item_id=a.id and d.revision=a.terms_revision and d.outcome='approved'
          and d.shown_terms=studio_private.sourcing_terms(a)
        where a.project_id=v.project_id and a.voided_at is null and a.status in ('approved','ordered','delivered','installed')
          and a.quantity between 1 and 10000 and a.price_pence between 1 and 100000000
          and a.terms_revision=a.decision_revision order by a.title,a.id limit 150) i
    ),'[]'::jsonb),
    'ranges',coalesce((
      select jsonb_agg(to_jsonb(safe))
      from public.studio_client_variations x
        cross join lateral studio_private.evaluate_client_variation_estimate(v.project_id,x.id) safe
      where x.project_id=v.project_id and x.status='requested'
    ),'[]'::jsonb)
  ) from public.studio_client_views v where v.project_id=p_project and (select studio_private.project_staff(true))
$$;

revoke all on function public.studio_approve_variation_estimate_policy(uuid,integer,integer,integer,text,integer,date,date,text),
  public.studio_verify_variation_estimate_inputs(uuid,uuid,uuid,integer,integer,date,date,text),
  public.studio_client_variation_estimates(uuid),public.studio_client_estimate_admin(uuid)
  from public,anon,authenticated;
grant execute on function public.studio_approve_variation_estimate_policy(uuid,integer,integer,integer,text,integer,date,date,text),
  public.studio_verify_variation_estimate_inputs(uuid,uuid,uuid,integer,integer,date,date,text),
  public.studio_client_variation_estimates(uuid),public.studio_client_estimate_admin(uuid) to authenticated;


-- Retire the old manual amount entry on the named viewer. Existing values
-- remain in place as historical annotations, not current prospect pricing.
create or replace function public.studio_client_record_estimate(
  p_project uuid,p_request uuid,p_amount integer,p_evidence text
) returns boolean language sql immutable security definer set search_path = '' as $$
  select false
$$;
revoke all on function public.studio_client_record_estimate(uuid,uuid,integer,text) from public,anon,authenticated;
grant execute on function public.studio_client_record_estimate(uuid,uuid,integer,text) to authenticated;

-- Preserve earlier manual annotations for owner audit only. They are not
-- proof of verified range inputs and no longer appear as a client estimate.
create or replace function public.studio_client_review_bundle(p_project uuid,p_owner boolean default false)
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
      select jsonb_agg(jsonb_build_object('id',x.id,'note',x.request_text,'status',x.status,'estimate_pence',case when p_owner is true then x.estimate_pence else null end,
        'source_review_id',x.source_review_id,'source_revision',x.source_revision) order by x.requested_at desc)
      from public.studio_client_variations x where x.project_id=p_project
        and (p_owner is true or x.requested_by=(select auth.uid()))
    ),'[]'::jsonb)
  ) into payload;
  return payload;
end;
$$;
