-- J-16 / BQ-27: a confirmed variation writes exactly one impact row so F15
-- margin includes accepted variation revenue. A replay returns true without a
-- second row. Existing committed variations are backfilled once.

create or replace function public.studio_client_confirm_variation(p_project uuid,p_request uuid,p_revision integer)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v public.studio_client_variations%rowtype;
  matched record;
  net integer;
begin
  if not coalesce(studio_private.project_staff(true),false) then return false; end if;
  perform 1 from public.studio_client_views w where w.project_id=p_project for update;
  if not found then return false; end if;

  select * into v from public.studio_client_variations x
    where x.project_id=p_project and x.id=p_request for update;
  if not found then return false; end if;

  -- The linked commercial quote must prove the exact accepted revision.
  select m.quote_version,m.total_pence,m.review_id,e.vat_basis,e.title
    into matched
    from public.studio_client_variation_quote_links l
    join studio_private.client_variation_quote_matches(p_project,p_request) m on m.quote_id=l.quote_id
    join public.studio_client_review_revisions e on e.review_id=m.review_id and e.revision=m.accepted_revision
    where l.project_id=p_project and l.variation_id=v.id and l.accepted_revision=p_revision
      and m.accepted_revision=p_revision and m.review_id=l.review_id and m.quote_version=l.quote_version
      and m.quote_sha256=l.quote_sha256
    limit 1;
  if not found then return false; end if;

  -- A replay of this exact revision returns the original result.
  if v.status='committed' then
    return exists (select 1 from public.studio_variation_impact i
      where i.variation_id=v.id and i.review_revision=p_revision);
  end if;
  if v.status<>'accepted' then return false; end if;

  -- Net revenue: a VAT-inclusive quote loses 20% standard VAT; a 'not_applicable'
  -- quote is already the net amount. The match only accepts those two bases.
  net := case when matched.vat_basis='included'
    then round(matched.total_pence * 10000.0 / 12000.0)::integer
    else matched.total_pence end;

  insert into public.studio_variation_impact
    (variation_id,review_revision,quote_version,project_id,minutes_delta,cost_delta_pence,
     price_delta_pence,programme_days,reason,no_charge,accepted_receipt,applied_at,applied_by)
  values (v.id,p_revision,matched.quote_version,p_project,0,0,net,0,
    left(btrim(coalesce(matched.title,v.request_text,'Client variation')),300),
    net=0,'client-review:'||matched.review_id::text||':'||p_revision::text,now(),(select auth.uid()))
  on conflict (variation_id,review_revision) do nothing;

  update public.studio_client_variations x set status='committed',committed_at=now(),committed_by=(select auth.uid())
    where x.id=v.id and x.project_id=p_project and x.status='accepted';
  return found;
end;
$$;

revoke all on function public.studio_client_confirm_variation(uuid,uuid,integer) from public,anon,authenticated;
grant execute on function public.studio_client_confirm_variation(uuid,uuid,integer) to authenticated;

-- Backfill one impact row for each variation already confirmed by this workflow.
insert into public.studio_variation_impact
  (variation_id,review_revision,quote_version,project_id,minutes_delta,cost_delta_pence,
   price_delta_pence,programme_days,reason,no_charge,accepted_receipt,applied_at,applied_by)
select v.id,l.accepted_revision,l.quote_version,v.project_id,0,0,
  case when e.vat_basis='included'
    then round(m.total_pence * 10000.0 / 12000.0)::integer
    else m.total_pence end,
  0,left(btrim(coalesce(e.title,v.request_text,'Client variation')),300),
  (case when e.vat_basis='included'
    then round(m.total_pence * 10000.0 / 12000.0)::integer
    else m.total_pence end)=0,
  'client-review:'||m.review_id::text||':'||l.accepted_revision::text,
  coalesce(v.committed_at,now()),v.committed_by
from public.studio_client_variations v
join public.studio_client_variation_quote_links l on l.variation_id=v.id and l.project_id=v.project_id
join studio_private.client_variation_quote_matches(v.project_id,v.id) m on m.quote_id=l.quote_id
join public.studio_client_review_revisions e on e.review_id=m.review_id and e.revision=m.accepted_revision
where v.status='committed' and l.accepted_revision=m.accepted_revision
  and m.review_id=l.review_id and m.quote_version=l.quote_version and m.quote_sha256=l.quote_sha256
on conflict (variation_id,review_revision) do nothing;
