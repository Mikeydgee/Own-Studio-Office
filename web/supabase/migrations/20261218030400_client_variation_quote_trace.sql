-- Trace exact named acceptance to an existing commercial quote; never send,
-- invoice, settle, place an order, or infer acceptance from a name or amount.
alter table public.studio_client_review_receipts add column private_client_email text;

create function studio_private.capture_client_receipt_contact()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  select m.email into new.private_client_email
  from public.studio_client_reviews r join public.studio_client_memberships m on m.project_id=r.project_id
  where r.id=new.review_id and m.user_id=new.client_user and m.revoked_at is null and m.expires_at>now()
    and studio_private.client_project_member(r.project_id);
  if new.private_client_email is null then
    raise exception 'A verified project contact is required' using errcode='23514';
  end if;
  return new;
end;
$$;
revoke all on function studio_private.capture_client_receipt_contact() from public,anon,authenticated;
create trigger studio_client_receipt_capture_contact before insert on public.studio_client_review_receipts
  for each row execute function studio_private.capture_client_receipt_contact();

create table public.studio_client_variation_quote_links (
  project_id uuid not null,
  variation_id uuid primary key,
  review_id uuid not null,
  accepted_revision integer not null,
  quote_id uuid not null unique references public.studio_quote_documents(id) on delete restrict,
  quote_version integer not null check(quote_version>0),
  quote_sha256 text not null check(quote_sha256 ~ '^[a-f0-9]{64}$'),
  linked_by uuid references auth.users(id),
  linked_at timestamptz not null default now(),
  foreign key(project_id,variation_id) references public.studio_client_variations(project_id,id),
  foreign key(project_id,review_id) references public.studio_client_reviews(project_id,id),
  foreign key(review_id,accepted_revision) references public.studio_client_review_receipts(review_id,revision)
);
create index studio_client_variation_quote_links_project on public.studio_client_variation_quote_links(project_id);
alter table public.studio_client_variation_quote_links enable row level security;
revoke all on public.studio_client_variation_quote_links from public,anon,authenticated;

-- D's existing quote records have total pence but no VAT-basis field. Prove the
-- basis with one unambiguous line in the exact same scope, and don't link a
-- net-only quote to a gross-settlement flow. Require scope, drawing, timing,
-- validity, PDF digest, named recipient and exact contemporaneous acceptance.
create function studio_private.client_variation_quote_matches(p_project uuid,p_request uuid)
returns table(review_id uuid, accepted_revision integer, quote_id uuid, quote_version integer,
  quote_sha256 text, total_pence integer, sent_on date)
language sql stable security definer set search_path = '' as $$
  select r.id, e.revision, q.id, q.version, q.sha256, q.total_pence,
    (q.sent_at at time zone 'Europe/London')::date
  from public.studio_client_variations x
  join public.studio_client_reviews r on r.project_id=x.project_id and r.variation_id=x.id
  join public.studio_client_review_revisions e on e.review_id=r.id and e.revision=r.current_revision
  join public.studio_client_review_receipts a on a.review_id=r.id and a.revision=e.revision and a.outcome='accepted'
    and a.client_user=x.requested_by and a.private_client_email is not null
  join public.studio_projects p on p.id=x.project_id
  join public.studio_quote_documents q on q.enquiry_id=p.source_enquiry_id
    and q.status='sent' and q.sent_at is not null and q.sent_at<=a.responded_at
    and q.total_pence=e.amount_pence and btrim(q.scope)=btrim(e.scope)
    and (a.responded_at at time zone 'Europe/London')::date between q.sent_on and q.valid_until
  where x.id=p_request and x.project_id=p_project and x.status in ('accepted','committed')
    and e.vat_basis in ('included','not_applicable')
    and exists (select 1 from regexp_split_to_table(q.scope,E'\\r?\\n') as t(line)
      where lower(btrim(t.line))=case e.vat_basis when 'included' then 'vat included' else 'vat not applicable' end)
    and not exists (select 1 from regexp_split_to_table(q.scope,E'\\r?\\n') as t(line)
      where lower(btrim(t.line)) in ('vat included','vat not applicable','vat excluded')
        and lower(btrim(t.line))<>case e.vat_basis when 'included' then 'vat included' else 'vat not applicable' end)
    and exists (select 1 from regexp_split_to_table(q.scope,E'\\r?\\n') as t(line)
      where lower(btrim(t.line))=lower('Drawing: '||e.drawing_ref))
    and exists (select 1 from regexp_split_to_table(q.scope,E'\\r?\\n') as t(line)
      where lower(btrim(t.line))=lower('Timing: '||e.schedule_effect))
    and exists (select 1 from public.studio_outbox o
      where o.quote_document_id=q.id and o.status='sent' and o.sent_at is not null and o.sent_at<=a.responded_at
        and lower(btrim(o.recipient))=a.private_client_email
        and coalesce(o.delivery_status,'') not in ('bounced','complained'))
$$;
revoke all on function studio_private.client_variation_quote_matches(uuid,uuid) from public,anon,authenticated;

create function public.studio_client_link_variation_quote(p_project uuid,p_request uuid,p_revision integer,p_quote uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare choice record; prior public.studio_client_variation_quote_links%rowtype;
begin
  if not coalesce(studio_private.project_staff(true),false) then return false; end if;
  perform 1 from public.studio_client_views v where v.project_id=p_project for update;
  if not found then return false; end if;
  select * into choice from studio_private.client_variation_quote_matches(p_project,p_request) m
    where m.quote_id=p_quote and m.accepted_revision=p_revision;
  if not found then return false; end if;
  select * into prior from public.studio_client_variation_quote_links l where l.variation_id=p_request;
  if found then
    return prior.project_id=p_project and prior.quote_id=p_quote
      and prior.accepted_revision=p_revision and prior.quote_sha256=choice.quote_sha256;
  end if;
  insert into public.studio_client_variation_quote_links
    (project_id,variation_id,review_id,accepted_revision,quote_id,quote_version,quote_sha256,linked_by)
    values(p_project,p_request,choice.review_id,p_revision,p_quote,choice.quote_version,choice.quote_sha256,(select auth.uid()));
  return true;
exception when unique_violation then return false;
end;
$$;

create function public.studio_client_variation_commercial_trace(p_project uuid)
returns table(variation_id uuid, quote_id uuid, accepted_revision integer, quote_version integer,
  total_pence integer, sent_on date, linked boolean, invoice_count bigint)
language sql stable security definer set search_path = '' as $$
  select v.id,m.quote_id,m.accepted_revision,m.quote_version,m.total_pence,m.sent_on,
    coalesce(l.quote_sha256=m.quote_sha256 and l.accepted_revision=m.accepted_revision and l.quote_version=m.quote_version,false),
    (select count(*) from public.studio_income i where i.project_id=p_project and i.voided_at is null
       and to_jsonb(i)->>'accepted_quote_id'=m.quote_id::text)
  from public.studio_client_variations v
  cross join lateral studio_private.client_variation_quote_matches(p_project,v.id) m
  left join public.studio_client_variation_quote_links l on l.variation_id=v.id and l.quote_id=m.quote_id
  where (select studio_private.project_staff(true)) and v.project_id=p_project
    and (l.variation_id is not null or not exists (
      select 1 from public.studio_client_variation_quote_links a where a.variation_id=v.id or a.quote_id=m.quote_id
    ))
  order by v.id,m.sent_on desc,m.quote_id
$$;

-- Even the owner cannot mark the variation cleared under this workflow until
-- its exact accepted revision is paired with verified commercial evidence.
-- This transition never writes an order, invoice, payment, or outbox row.
create or replace function public.studio_client_confirm_variation(p_project uuid,p_request uuid,p_revision integer)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(studio_private.project_staff(true),false) then return false; end if;
  perform 1 from public.studio_client_views v where v.project_id=p_project for update;
  if not found then return false; end if;
  update public.studio_client_variations x set status='committed', committed_at=now(), committed_by=(select auth.uid())
    where x.project_id=p_project and x.id=p_request and x.status='accepted' and exists (
      select 1 from public.studio_client_variation_quote_links l
      join studio_private.client_variation_quote_matches(p_project,p_request) m on m.quote_id=l.quote_id
      where l.project_id=p_project and l.variation_id=x.id and l.accepted_revision=p_revision
        and m.accepted_revision=p_revision and m.review_id=l.review_id and m.quote_version=l.quote_version
        and m.quote_sha256=l.quote_sha256
    );
  return found;
end;
$$;

revoke all on function public.studio_client_link_variation_quote(uuid,uuid,integer,uuid),
  public.studio_client_variation_commercial_trace(uuid) from public,anon,authenticated;
grant execute on function public.studio_client_link_variation_quote(uuid,uuid,integer,uuid),
  public.studio_client_variation_commercial_trace(uuid) to authenticated;
