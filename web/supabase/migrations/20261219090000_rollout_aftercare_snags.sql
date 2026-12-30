-- F26 aftercare reads open client snags to pause invitations and open service
-- tasks. Staff read only open rows, only with an active session, through the
-- six columns granted for the F07 brief. Writes stay behind the handover RPCs.
create policy studio_client_snags_staff_read on public.studio_client_snags
  for select to authenticated
  using (
    (select studio_private.rollout_staff())
    and public.studio_auth_session_active()
    and closed_at is null
  );
