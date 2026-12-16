-- Requires named client review receipts and variation-quote links (lane C).
-- The edge records existing evidence only. It cannot approve a variation,
-- initiate an order, change an item, send mail or issue an invoice.
create table public.studio_commercial_variation_orders (
  item_id uuid primary key references public.studio_sourcing_items(id) on delete restrict,
  project_id uuid not null references public.studio_projects(id) on delete restrict,
  variation_id uuid not null references public.studio_client_variation_quote_links(variation_id) on delete restrict,
  review_id uuid not null,
  accepted_revision integer not null,
  quote_id uuid not null references public.studio_quote_documents(id) on delete restrict,
  quote_version integer not null,
  quote_sha256 text not null check (quote_sha256 ~ '^[a-f0-9]{64}$'),
  supplier_revision integer not null,
  order_ref text not null check (char_length(btrim(order_ref)) between 1 and 120),
  order_on date not null,
  evidence_ref text not null check (char_length(btrim(evidence_ref)) between 1 and 160),
  recorded_by uuid default auth.uid() references auth.users(id) on delete set null,
  recorded_at timestamptz not null default now(),
  foreign key (review_id,accepted_revision) references public.studio_client_review_receipts(review_id,revision) on delete restrict
);
create index studio_commercial_variation_orders_project on public.studio_commercial_variation_orders(project_id);
alter table public.studio_commercial_variation_orders enable row level security;
revoke all on public.studio_commercial_variation_orders from public, anon, authenticated;
grant select on public.studio_commercial_variation_orders to authenticated, service_role;
create policy studio_commercial_variation_orders_owner on public.studio_commercial_variation_orders for select to authenticated
  using ((select studio_private.project_staff(true)));

create function public.studio_commercial_variation_options(p_project uuid)
returns table(review_id uuid,revision integer,title text,amount_pence integer,vat_basis text,quote_version integer,confirmed_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select r.id, e.revision, e.title, e.amount_pence, e.vat_basis, l.quote_version, v.committed_at
  from public.studio_client_variations v
  join public.studio_client_reviews r on r.project_id=v.project_id and r.variation_id=v.id
  join public.studio_client_review_revisions e on e.review_id=r.id and e.revision=r.current_revision
  join public.studio_client_review_receipts a on a.review_id=r.id and a.revision=r.current_revision
  join public.studio_client_variation_quote_links l on l.project_id=v.project_id and l.variation_id=v.id
    and l.review_id=r.id and l.accepted_revision=r.current_revision
  where v.project_id=p_project and v.status='committed' and v.committed_at >= a.responded_at
    and a.outcome='accepted' and a.client_user=v.requested_by and e.amount_pence is not null
    and coalesce(studio_private.project_staff(true),false)
  order by v.committed_at desc,r.id
$$;

create function public.studio_link_variation_supplier_order(
  p_project uuid,p_review uuid,p_revision integer,p_item uuid,p_evidence text
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  prior public.studio_commercial_variation_orders%rowtype;
  link public.studio_client_variation_quote_links%rowtype;
  item public.studio_sourcing_items%rowtype;
  confirmed timestamptz;
begin
  if not coalesce(studio_private.project_staff(true),false) then return false; end if;
  if p_project is null or p_review is null or p_revision is null or p_revision < 1 or p_item is null
    or char_length(btrim(coalesce(p_evidence,''))) not between 1 and 160 or p_evidence ~ '[[:cntrl:]]' then return false; end if;

  -- Follow C's lock order so the current exact revision cannot change while
  -- the link is recorded.
  perform 1 from public.studio_client_views v where v.project_id=p_project for share;
  if not found then return false; end if;
  select v.committed_at into confirmed from public.studio_client_variations v
    join public.studio_client_reviews r on r.project_id=v.project_id and r.variation_id=v.id
    join public.studio_client_review_revisions e on e.review_id=r.id and e.revision=r.current_revision
    join public.studio_client_review_receipts a on a.review_id=r.id and a.revision=r.current_revision
    where v.project_id=p_project and v.status='committed' and v.committed_at >= a.responded_at
      and r.id=p_review and r.current_revision=p_revision
      and a.outcome='accepted' and a.client_user=v.requested_by and e.amount_pence is not null
    for share of v,r;
  if not found then return false; end if;
  select l.* into link from public.studio_client_variation_quote_links l
    join public.studio_client_reviews r on r.variation_id=l.variation_id
    where l.project_id=p_project and l.review_id=p_review and l.accepted_revision=p_revision
      and r.id=p_review and r.project_id=p_project;
  if not found then return false; end if;

  select * into item from public.studio_sourcing_items i where i.id=p_item and i.project_id=p_project for update;
  if not found then return false; end if;
  select * into prior from public.studio_commercial_variation_orders where item_id=p_item;
  if found then
    return prior.project_id=p_project and prior.review_id=p_review and prior.accepted_revision=p_revision
      and prior.evidence_ref=btrim(p_evidence);
  end if;
  if item.voided_at is not null or item.status not in ('ordered','delivered','installed')
    or char_length(btrim(coalesce(item.order_ref,''))) not between 1 and 120
    or item.committed_on is null or item.committed_on < (confirmed at time zone 'Europe/London')::date
    or not exists (select 1 from public.studio_sourcing_decisions d where d.item_id=item.id
      and d.revision=item.terms_revision and d.revision=item.decision_revision and d.outcome='approved') then return false; end if;

  insert into public.studio_commercial_variation_orders(item_id,project_id,variation_id,review_id,accepted_revision,
    quote_id,quote_version,quote_sha256,supplier_revision,order_ref,order_on,evidence_ref)
  values (item.id,p_project,link.variation_id,p_review,p_revision,link.quote_id,link.quote_version,link.quote_sha256,
    item.decision_revision,btrim(item.order_ref),item.committed_on,btrim(p_evidence));
  return true;
exception when unique_violation then return false;
end;
$$;

revoke all on function public.studio_commercial_variation_options(uuid),
  public.studio_link_variation_supplier_order(uuid,uuid,integer,uuid,text) from public,anon,authenticated;
grant execute on function public.studio_commercial_variation_options(uuid),
  public.studio_link_variation_supplier_order(uuid,uuid,integer,uuid,text) to authenticated;
