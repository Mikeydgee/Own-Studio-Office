-- Sourcing boards: the products chosen for a project, with a share link for
-- client approval. All money stays in pence. A share link stores only a hash;
-- the public board and decision RPCs are for the server-side service client.

create table public.studio_sourcing_items (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.studio_projects(id) on delete cascade,
  room text not null check (char_length(btrim(room)) between 1 and 80),
  title text not null check (char_length(btrim(title)) between 1 and 160),
  url text not null check (char_length(url) <= 2048 and url ~ '^https://[^[:space:]]+$'),
  image_url text check (image_url is null or (char_length(image_url) <= 2048 and image_url ~ '^https://[^[:space:]]+$')),
  supplier text check (supplier is null or char_length(supplier) <= 160),
  price_pence integer check (price_pence is null or price_pence between 0 and 100000000),
  lead_time text check (lead_time is null or char_length(lead_time) <= 120),
  status text not null default 'proposed' check (status in ('proposed', 'approved', 'declined', 'ordered')),
  order_ref text check (order_ref is null or char_length(order_ref) <= 120),
  client_note text check (client_note is null or char_length(client_note) <= 500),
  decided_at timestamptz,
  decided_by_name text check (decided_by_name is null or char_length(decided_by_name) <= 120),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index studio_sourcing_items_board on public.studio_sourcing_items (project_id, room, created_at desc);

create table public.studio_sourcing_links (
  project_id uuid primary key references public.studio_projects(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

alter table public.studio_sourcing_items enable row level security;
alter table public.studio_sourcing_links enable row level security;

revoke all on public.studio_sourcing_items, public.studio_sourcing_links from public, anon, authenticated;
grant all on public.studio_sourcing_items, public.studio_sourcing_links to service_role;
grant select on public.studio_sourcing_items to authenticated;
grant insert (project_id, room, title, url, image_url, supplier, price_pence, lead_time)
  on public.studio_sourcing_items to authenticated;
grant update (room, title, supplier, price_pence, lead_time, status, order_ref,
  client_note, decided_at, decided_by_name, updated_at) on public.studio_sourcing_items to authenticated;
grant select, insert, update, delete on public.studio_sourcing_links to authenticated;

create policy studio_sourcing_items_staff on public.studio_sourcing_items for all to authenticated
using ((select studio_private.project_staff()))
with check ((select studio_private.project_staff()));
create policy studio_sourcing_links_owner on public.studio_sourcing_links for all to authenticated
using ((select studio_private.project_staff(true)))
with check ((select studio_private.project_staff(true)));

create function public.studio_sourcing_board(link_hash text)
returns table(project_title text, items jsonb)
language sql stable security definer set search_path = '' as $$
  select p.title,
    coalesce(jsonb_agg(jsonb_build_object(
      'id', i.id,
      'room', i.room,
      'title', i.title,
      'url', i.url,
      'image_url', i.image_url,
      'supplier', i.supplier,
      'price_pence', i.price_pence,
      'lead_time', i.lead_time,
      'status', i.status,
      'client_note', i.client_note,
      'decided_at', i.decided_at,
      'decided_by_name', i.decided_by_name
    ) order by i.room, i.created_at) filter (where i.id is not null), '[]'::jsonb)
  from public.studio_sourcing_links l
  join public.studio_projects p on p.id = l.project_id
  left join public.studio_sourcing_items i on i.project_id = l.project_id
  where l.token_hash = link_hash and l.expires_at > now()
  group by p.title;
$$;

create function public.studio_sourcing_decide(
  link_hash text, item uuid, decision text, client_name text, client_message text
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  target_project uuid;
begin
  if link_hash is null or item is null or decision not in ('approved', 'declined') then return false; end if;
  if char_length(btrim(coalesce(client_name, ''))) not between 1 and 120 then return false; end if;
  if client_message is not null and char_length(client_message) > 500 then return false; end if;

  select l.project_id into target_project from public.studio_sourcing_links l
  where l.token_hash = link_hash and l.expires_at > now();
  if target_project is null then return false; end if;

  update public.studio_sourcing_items
  set status = decision, decided_at = now(), decided_by_name = btrim(client_name),
      client_note = nullif(btrim(client_message), ''), updated_at = now()
  where id = item and project_id = target_project and status = 'proposed';
  return found;
end;
$$;

revoke all on function public.studio_sourcing_board(text), public.studio_sourcing_decide(text, uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.studio_sourcing_board(text), public.studio_sourcing_decide(text, uuid, text, text, text)
  to service_role;
