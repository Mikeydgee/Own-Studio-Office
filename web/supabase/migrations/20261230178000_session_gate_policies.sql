-- SP-01R: inline-membership RLS policies read public.studio_members. Gating the
-- only member read policy on a live Auth session closes every policy that
-- checks membership inline. Approved documents and templates also require an
-- enabled member with aal2 and a live session, not just any aal2 JWT.

drop policy if exists studio_members_self on public.studio_members;
create policy studio_members_self on public.studio_members for select to authenticated
using (
  user_id = (select auth.uid())
  and enabled
  and coalesce(public.studio_auth_session_active(), false)
);

drop policy if exists studio_documents_read on public.studio_documents;
create policy studio_documents_read on public.studio_documents for select to authenticated
using (
  (select studio_private.project_staff(false))
  and (
    status = 'approved' or submitted_by = (select auth.uid())
    or exists (
      select 1 from public.studio_members m
      where m.user_id = (select auth.uid()) and m.enabled and m.role = 'owner'
    )
  )
);

drop policy if exists studio_document_revisions_read on public.studio_document_revisions;
create policy studio_document_revisions_read on public.studio_document_revisions for select to authenticated
using (
  (select studio_private.project_staff(false))
  and (
    status = 'approved' or submitted_by = (select auth.uid())
    or exists (
      select 1 from public.studio_members m
      where m.user_id = (select auth.uid()) and m.enabled and m.role = 'owner'
    )
  )
);

drop policy if exists studio_email_templates_read on public.studio_email_templates;
create policy studio_email_templates_read on public.studio_email_templates for select to authenticated
using (
  (select studio_private.project_staff(false))
  and (
    status = 'approved' or created_by = (select auth.uid())
    or exists (
      select 1 from public.studio_members m
      where m.user_id = (select auth.uid()) and m.enabled and m.role = 'owner'
    )
  )
);

drop policy if exists studio_email_template_revisions_read on public.studio_email_template_revisions;
create policy studio_email_template_revisions_read on public.studio_email_template_revisions for select to authenticated
using (
  (select studio_private.project_staff(false))
  and (
    status = 'approved' or submitted_by = (select auth.uid())
    or exists (
      select 1 from public.studio_members m
      where m.user_id = (select auth.uid()) and m.enabled and m.role = 'owner'
    )
  )
);
