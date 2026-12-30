-- F07 daily brief reads open client snags as project signals.
-- Owner-only, active-session, column-limited read access. Writes stay behind
-- the security-definer handover functions.

grant select (id, project_id, area, description, due_on, closed_at)
  on public.studio_client_snags to authenticated;

create policy studio_client_snags_owner_read on public.studio_client_snags
  for select to authenticated
  using ((select studio_private.rollout_owner()) and public.studio_auth_session_active());
