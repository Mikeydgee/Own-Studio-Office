-- Owner-only canonical client register. The legacy project directory is separate.
create function public.studio_owner_saved_clients(p_term text, p_after uuid)
returns table(id uuid, display_name text, company text)
language plpgsql stable security invoker set search_path = '' as $$
declare
  term text := lower(left(regexp_replace(coalesce(p_term, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g'), 254));
  after_created timestamptz;
begin
  if studio_private.project_staff(true) is distinct from true
    or public.studio_auth_session_active() is distinct from true then
    raise exception 'Active owner access required' using errcode = '42501';
  end if;

  if p_after is not null then
    select c.created_at into after_created from public.studio_clients c where c.id = p_after;
    if not found then return; end if;
  end if;

  return query
    select c.id, c.display_name, c.company
    from public.studio_clients c
    where (p_after is null or (c.created_at, c.id) < (after_created, p_after))
      and (term = ''
        or strpos(lower(c.display_name), term) > 0
        or strpos(lower(c.company), term) > 0
        or c.email = term)
    order by c.created_at desc, c.id desc
    limit 26;
end;
$$;
revoke all on function public.studio_owner_saved_clients(text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.studio_owner_saved_clients(text, uuid) to authenticated;
