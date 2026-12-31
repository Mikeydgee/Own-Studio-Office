-- A displayed/catalogue price is not a verified private net amount. Preserve
-- every historical snapshot but keep it pending until the owner independently
-- attests a dated net value. Do not change the existing public sourcing board.
alter table public.studio_client_estimate_inputs add column private_basis_kind text
  check(private_basis_kind is null or private_basis_kind='owner_attested_net');

-- Do not let stale callers create a new snapshot in the old amount-free mode.
create or replace function public.studio_verify_variation_estimate_inputs(
  p_project uuid,p_request uuid,p_item uuid,p_terms_revision integer,p_policy_version integer,
  p_checked_on date,p_expires date,p_evidence text
) returns integer language sql immutable security definer set search_path='' as $$
  select null::integer
$$;
revoke all on function public.studio_verify_variation_estimate_inputs(uuid,uuid,uuid,integer,integer,date,date,text)
  from public,anon,authenticated,service_role;

create function public.studio_verify_variation_estimate_inputs(
  p_project uuid,p_request uuid,p_item uuid,p_terms_revision integer,p_policy_version integer,
  p_private_net_unit_pence integer,p_checked_on date,p_expires date,p_evidence text
) returns integer language plpgsql security definer set search_path = '' as $$
declare chosen public.studio_sourcing_items%rowtype;
  prior public.studio_client_estimate_inputs%rowtype;
  origin integer;
  latest_policy public.studio_client_estimate_policies%rowtype;
  today date := (now() at time zone 'Europe/London')::date;
  next_revision integer;
begin
  if not coalesce(studio_private.project_staff(true),false)
    or p_private_net_unit_pence is null or p_private_net_unit_pence not between 1 and 100000000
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
      and i.quantity between 1 and 10000
      and i.terms_revision=p_terms_revision and i.decision_revision=p_terms_revision for share of i;
  if not found then return null; end if;
  select * into prior from public.studio_client_estimate_inputs e
    where e.variation_id=p_request order by e.revision desc limit 1;
  if found and prior.project_id=p_project and prior.design_revision=origin
    and prior.sourcing_item=p_item and prior.sourcing_revision=p_terms_revision and prior.policy_version=p_policy_version
    and prior.quantity=chosen.quantity and prior.private_basis_kind='owner_attested_net'
    and prior.net_unit_pence=p_private_net_unit_pence
    and prior.cost_checked_on=p_checked_on and prior.cost_valid_until=p_expires and prior.private_evidence=btrim(p_evidence)
    then return prior.revision; end if;
  next_revision:=coalesce(prior.revision,0)+1;
  insert into public.studio_client_estimate_inputs
    (variation_id,revision,project_id,design_revision,sourcing_item,sourcing_revision,policy_version,quantity,net_unit_pence,
      cost_checked_on,cost_valid_until,private_evidence,verified_by,private_basis_kind)
  values(p_request,next_revision,p_project,origin,p_item,p_terms_revision,p_policy_version,chosen.quantity,p_private_net_unit_pence,
    p_checked_on,p_expires,btrim(p_evidence),(select auth.uid()),'owner_attested_net');
  return next_revision;
end;
$$;

create or replace function studio_private.evaluate_client_variation_estimate(p_project uuid,p_request uuid)
returns table(variation_id uuid,state text,reason text,low_pence integer,high_pence integer,currency text,
  vat_treatment text,checked_on date,valid_until date)
language sql stable security definer set search_path = '' as $$
  with evidence as (
    select x.id,x.source_revision, r.current_revision,
      p.version as policy_version,p.effective_on,p.valid_until as policy_expires,p.vat_treatment,
      e.revision as input_revision,e.policy_version as input_policy,e.design_revision,
      e.cost_checked_on,e.cost_valid_until,e.private_basis_kind, i.id as item_id,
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
      and i.quantity=e.quantity and exists (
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
      when e.private_basis_kind is distinct from 'owner_attested_net' then 'need_private_basis'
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

create or replace function public.studio_client_estimate_admin(p_project uuid)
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
          and a.quantity between 1 and 10000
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
revoke all on function public.studio_verify_variation_estimate_inputs(uuid,uuid,uuid,integer,integer,integer,date,date,text)
  from public,anon,authenticated,service_role;
grant execute on function public.studio_verify_variation_estimate_inputs(uuid,uuid,uuid,integer,integer,integer,date,date,text)
  to authenticated;
