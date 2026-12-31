-- Project-backed directory only: no inferred customer identities, snapshots or backfill.
create index studio_projects_named_client_recent
  on public.studio_projects (updated_at desc, id desc)
  where client_name ~ '[^[:space:]]' or client_company ~ '[^[:space:]]';

create function public.studio_owner_client_directory(p_term text, p_after uuid, p_order text default 'recent')
returns table(project_id uuid, client_name text, client_company text, project_title text)
language plpgsql stable security invoker set search_path = '' as $$
declare
  term text := lower(left(regexp_replace(coalesce(p_term, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g'), 120));
  alphabetical boolean := p_order is not distinct from 'az';
  after_updated timestamptz;
  after_name text;
begin
  if studio_private.project_staff(true) is distinct from true
    or public.studio_auth_session_active() is distinct from true then
    raise exception 'Owner access required' using errcode = '42501';
  end if;
  if p_after is not null then
    select p.updated_at, lower(coalesce(
      nullif(regexp_replace(p.client_name, '^[[:space:]]+|[[:space:]]+$', '', 'g'), ''),
      nullif(regexp_replace(p.client_company, '^[[:space:]]+|[[:space:]]+$', '', 'g'), ''), ''))
      into after_updated, after_name
      from public.studio_projects p where p.id = p_after;
    if not found then return; end if;
  end if;
  return query
    select p.id, labels.name, labels.company, p.title
    from public.studio_projects p
    cross join lateral (
      select nullif(regexp_replace(p.client_name, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '') as name,
        nullif(regexp_replace(p.client_company, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '') as company
    ) labels
    cross join lateral (select lower(coalesce(labels.name, labels.company)) as name) ordering
    where (p.client_name ~ '[^[:space:]]' or p.client_company ~ '[^[:space:]]')
      and (p_after is null or case when alphabetical then (ordering.name, p.id) > (after_name, p_after)
        else (p.updated_at, p.id) < (after_updated, p_after) end)
      and (term = '' or strpos(lower(p.client_name), term) > 0 or strpos(lower(p.client_company), term) > 0)
    order by case when alphabetical then ordering.name end,
      case when alphabetical then p.id end, p.updated_at desc, p.id desc
    limit 26;
end;
$$;
revoke all on function public.studio_owner_client_directory(text, uuid, text) from public, anon, authenticated;
grant execute on function public.studio_owner_client_directory(text, uuid, text) to authenticated;
