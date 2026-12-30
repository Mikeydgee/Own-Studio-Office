'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import {
  accountEmailPattern, accountRequestId, accountsHref, cleanAccountText, type AccountPanel
} from '../../lib/accounts';
import { ensureClientAccount } from '../../lib/client-viewer';
import { isFinanceDate } from '../../lib/finance';
import { recordOwnerSecurityEvent, recordSecurityEvent } from '../../lib/security-events';
import { isEmail } from '../../lib/studio';
import { systemClient } from '../../lib/supabase';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function revalidateAccounts() {
  for (const path of ['/accounts', '/integrations/access', '/security', '/team', '/']) revalidatePath(path);
}

function cleanBody(value: unknown) {
  return String(value ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 8000);
}

async function requireOwner() {
  const member = await requireMember();
  if (!member.owner) redirect('/accounts?notice=denied');
  return member;
}

/**
 * Find an Auth user by email or create a confirmed account without sending mail.
 * Service-role Auth admin calls run only after requireOwner() has verified an
 * enabled, MFA (aal2) owner with a live session.
 */
async function findOrCreateAuthUser(email: string): Promise<{ id: string; created: boolean } | { error: string }> {
  const admin = systemClient().auth.admin;
  for (let page = 1; page <= 10; page += 1) {
    const { data, error } = await admin.listUsers({ page, perPage: 200 });
    if (error) return { error: 'add-failed' };
    const users = data?.users ?? [];
    const existing = users.find((user) => (user.email ?? '').trim().toLowerCase() === email);
    if (existing) return { id: existing.id, created: false };
    if (users.length < 200) break;
  }
  const { data, error } = await admin.createUser({ email, email_confirm: true });
  if (error || !data?.user?.id) {
    const code = String((error as { code?: string } | null)?.code ?? '');
    if (code === 'email_exists' || code === 'user_already_exists') return { error: 'exists' };
    return { error: 'add-failed' };
  }
  return { id: data.user.id, created: true };
}

/**
 * Remove a newly created Auth user when the membership row could not be saved,
 * so no orphan login remains. If cleanup fails, record the kept identity
 * against the account (owner sees it in account activity) and never delete an
 * identity that gained a membership concurrently.
 */
async function cleanUpOrphanIdentity(db: Awaited<ReturnType<typeof requireOwner>>['db'], userId: string) {
  const service = systemClient();
  try {
    const { data: member } = await service.from('studio_members')
      .select('user_id').eq('user_id', userId).maybeSingle();
    if (member) return;
    const { error } = await service.auth.admin.deleteUser(userId);
    if (error) {
      await recordOwnerSecurityEvent(db, userId, 'account_added', { role: 'staff', kind: 'member', reason: 'orphan_identity_kept' });
    }
  } catch {
    await recordOwnerSecurityEvent(db, userId, 'account_added', { role: 'staff', kind: 'member', reason: 'orphan_identity_kept' });
  }
}

export async function addMember(form: FormData) {
  const { db } = await requireOwner();
  const email = String(form.get('email') ?? '').trim().toLowerCase();
  const role = String(form.get('role') ?? '');
  if (!isEmail(email) || email.length > 254 || !accountEmailPattern.test(email) || (role !== 'staff' && role !== 'owner')) {
    redirect(accountsHref({ panel: 'add', notice: 'add-invalid' }));
  }
  const account = await findOrCreateAuthUser(email);
  if ('error' in account) redirect(accountsHref({ panel: 'add', notice: account.error }));

  const service = systemClient();
  const { data: existing, error: readError } = await service.from('studio_members')
    .select('user_id').eq('user_id', account.id).maybeSingle();
  if (readError) {
    if (account.created) await cleanUpOrphanIdentity(db, account.id);
    redirect(accountsHref({ panel: 'add', notice: 'add-failed' }));
  }
  if (existing) redirect(accountsHref({ panel: 'add', notice: 'exists' }));

  const { error } = await service.from('studio_members')
    .insert({ user_id: account.id, role, enabled: true, parked_at: null, park_reason: null });
  if (error) {
    if (account.created) await cleanUpOrphanIdentity(db, account.id);
    redirect(accountsHref({ panel: 'add', notice: 'add-failed' }));
  }

  // A studio member must not keep client project grants from an earlier client
  // account; remove any before the membership becomes active for the client
  // eligibility checks (which exclude every studio_members row).
  const { error: clearError } = await service.from('studio_client_memberships')
    .delete().eq('user_id', account.id);
  if (clearError) {
    await recordOwnerSecurityEvent(db, account.id, 'account_added', { role, kind: 'member', reason: 'client_grants_kept' });
  }

  await recordOwnerSecurityEvent(db, account.id, 'account_added', { role, kind: 'member' });
  revalidateAccounts();
  redirect(`${accountsHref({ notice: 'added', account: account.id })}#account-${account.id}`);
}

async function queueAccountEmail(input: {
  ownerDb: Awaited<ReturnType<typeof requireMember>>['db'];
  target: string;
  kind: 'access' | 'urgent';
  subject: string;
  body: string;
  request: unknown;
  notice: 'queued' | 'alert-queued';
  invalidPanel: AccountPanel;
  project?: string | null;
}) {
  const back = (notice: string) => accountsHref({
    panel: input.invalidPanel, account: input.target, project: input.project ?? undefined, notice
  });
  const subject = cleanAccountText(input.subject, 160);
  const body = cleanBody(input.body);
  const request = accountRequestId(input.request);
  if (!request) redirect(back('email-invalid'));
  if (!subject || subject.length > 160 || body.length < 1 || body.length > 8000) redirect(back('email-invalid'));
  const { data, error } = await input.ownerDb.rpc('studio_owner_queue_account_email', {
    p_user: input.target,
    p_kind: input.kind,
    p_subject: subject,
    p_body: body,
    p_request: request
  });
  if (error) redirect(accountsHref({ account: input.target, notice: 'unavailable' }));
  if (!data) {
    // The RPC returns null for an invalid message or a replayed request id.
    // A replay already has its one-shot task, so show "already queued" instead
    // of a validation error on a double submit.
    const replay = await input.ownerDb.from('studio_tasks')
      .select('id').eq('source_event', `account-mail:${request}`).maybeSingle();
    if (replay.data) redirect(back('email-queued'));
    redirect(back('email-invalid'));
  }
  await recordOwnerSecurityEvent(input.ownerDb, input.target,
    input.kind === 'urgent' ? 'urgent_alert_queued' : 'access_email_queued',
    { kind: input.kind === 'urgent' ? 'urgent' : 'access' });
  revalidateAccounts();
  redirect(input.project
    ? `${accountsHref({ notice: input.notice })}#client-access`
    : `${accountsHref({ notice: input.notice, account: input.target })}#account-${input.target}`);
}

export async function sendAccountEmail(form: FormData) {
  const { db } = await requireOwner();
  const target = String(form.get('account') ?? '');
  if (!uuid.test(target)) redirect(accountsHref({ notice: 'missing' }));
  await queueAccountEmail({
    ownerDb: db, target, kind: 'access',
    subject: String(form.get('subject') ?? ''), body: String(form.get('body') ?? ''),
    request: form.get('request'), notice: 'queued', invalidPanel: 'email'
  });
}

export async function sendUrgentAlert(form: FormData) {
  const { db } = await requireOwner();
  const target = String(form.get('account') ?? '');
  if (!uuid.test(target)) redirect(accountsHref({ notice: 'missing' }));
  await queueAccountEmail({
    ownerDb: db, target, kind: 'urgent',
    subject: String(form.get('subject') ?? ''), body: String(form.get('body') ?? ''),
    request: form.get('request'), notice: 'alert-queued', invalidPanel: 'alert'
  });
}

export async function sendClientAccessEmail(form: FormData) {
  const { db } = await requireOwner();
  const target = String(form.get('account') ?? '');
  if (!uuid.test(target)) redirect(accountsHref({ notice: 'missing' }));
  const project = String(form.get('project') ?? '');
  await queueAccountEmail({
    ownerDb: db, target, kind: 'access',
    subject: String(form.get('subject') ?? ''), body: String(form.get('body') ?? ''),
    request: form.get('request'), notice: 'queued', invalidPanel: 'client-email',
    project: uuid.test(project) ? project : null
  });
}

export async function parkAccount(form: FormData) {
  const { db, uid } = await requireOwner();
  const target = String(form.get('account') ?? '');
  const reason = cleanAccountText(form.get('reason'), 300);
  if (!uuid.test(target)) redirect(accountsHref({ notice: 'missing' }));
  if (target === uid) redirect(accountsHref({ account: target, notice: 'refused' }));
  if (reason.length < 3 || reason.length > 300) {
    redirect(accountsHref({ panel: 'park', account: target, notice: 'park-reason' }));
  }
  const { data, error } = await db.rpc('studio_owner_park_member', { p_user: target, p_reason: reason });
  if (error) redirect(accountsHref({ account: target, notice: 'unavailable' }));
  if (!data) redirect(accountsHref({ account: target, notice: 'refused' }));
  await recordOwnerSecurityEvent(db, target, 'account_parked', { reason });
  revalidateAccounts();
  redirect(`${accountsHref({ notice: 'parked', account: target })}#account-${target}`);
}

export async function unparkAccount(form: FormData) {
  const { db } = await requireOwner();
  const target = String(form.get('account') ?? '');
  if (!uuid.test(target)) redirect(accountsHref({ notice: 'missing' }));
  const { data, error } = await db.rpc('studio_owner_unpark_member', { p_user: target });
  if (error) redirect(accountsHref({ account: target, notice: 'unavailable' }));
  if (!data) redirect(accountsHref({ account: target, notice: 'refused' }));
  await recordOwnerSecurityEvent(db, target, 'account_unparked', {});
  revalidateAccounts();
  redirect(`${accountsHref({ notice: 'unparked', account: target })}#account-${target}`);
}

export async function deleteAccount(form: FormData) {
  const { db, uid } = await requireOwner();
  const target = String(form.get('account') ?? '');
  if (!uuid.test(target)) redirect(accountsHref({ notice: 'missing' }));
  if (target === uid) redirect(accountsHref({ account: target, notice: 'refused' }));
  const service = systemClient();
  const { data: userData } = await service.auth.admin.getUserById(target);
  const targetEmail = (userData?.user?.email ?? '').trim().toLowerCase();
  const confirm = String(form.get('confirm') ?? '').trim().toLowerCase();
  if (!targetEmail || confirm !== targetEmail) {
    redirect(accountsHref({ panel: 'delete', account: target, notice: 'confirm' }));
  }
  const { data, error } = await db.rpc('studio_owner_remove_member', { p_user: target });
  if (error) redirect(accountsHref({ account: target, notice: 'unavailable' }));
  if (!data) redirect(accountsHref({ account: target, notice: 'refused' }));

  let identityRemoved = false;
  try {
    const passkeys = await service.auth.admin.passkey.listPasskeys({ userId: target }).catch(() => ({ data: null }));
    for (const passkey of passkeys.data ?? []) {
      await service.auth.admin.passkey.deletePasskey({ userId: target, passkeyId: passkey.id }).catch(() => null);
    }
    const removed = await service.auth.admin.deleteUser(target);
    identityRemoved = !removed.error;
  } catch {
    identityRemoved = false;
  }
  if (identityRemoved) {
    // The Auth row is gone, so security events linked to it were cascaded.
    // Keep the deletion receipt on the owner's own security history.
    await recordSecurityEvent(db, 'account_deleted', { target, reason: 'identity_removed' });
  } else {
    await recordOwnerSecurityEvent(db, target, 'account_deleted', { reason: 'identity_kept' });
  }
  revalidateAccounts();
  redirect(accountsHref({ notice: identityRemoved ? 'deleted' : 'deleted-kept' }));
}

export async function endMemberSessions(form: FormData) {
  const { db } = await requireOwner();
  const target = String(form.get('account') ?? '');
  if (!uuid.test(target)) redirect(accountsHref({ notice: 'missing' }));
  const { data, error } = await db.rpc('studio_owner_revoke_member_sessions', { p_user: target, p_keep_session: null });
  if (error) redirect(accountsHref({ account: target, notice: 'unavailable' }));
  const count = typeof data === 'number' ? data : 0;
  if (count > 0) {
    await recordOwnerSecurityEvent(db, target, 'session_revoked', { count, reason: 'account_management' });
  }
  revalidateAccounts();
  redirect(`${accountsHref({ notice: count > 0 ? 'sessions' : 'none', account: target })}#account-${target}`);
}

export async function grantClientAccess(form: FormData) {
  const { db } = await requireOwner();
  const project = String(form.get('project') ?? '');
  const name = cleanAccountText(form.get('name'), 120);
  const email = String(form.get('email') ?? '').trim().toLowerCase();
  const date = String(form.get('expires') ?? '');
  const back = accountsHref({ panel: 'grant', notice: 'grant-invalid' });
  if (!uuid.test(project) || name.length < 1 || name.length > 120 || !isEmail(email) || email.length > 254
    || !accountEmailPattern.test(email) || !isFinanceDate(date)) redirect(back);
  const expires = new Date(`${date}T23:59:59Z`).getTime();
  const now = Date.now();
  if (!Number.isFinite(expires) || expires <= now || expires > now + 370 * 86_400_000) redirect(back);

  // Validate the selected project is published BEFORE creating any Auth user.
  const projectsResult = await db.rpc('studio_owner_client_projects');
  if (projectsResult.error) redirect(accountsHref({ panel: 'grant', notice: 'grant-unavailable' }));
  const chosen = ((projectsResult.data ?? []) as { project_id: string; published: boolean }[])
    .find((row) => row.project_id === project);
  if (!chosen || !chosen.published) redirect(accountsHref({ panel: 'grant', notice: 'grant-invalid' }));

  let account: 'created' | 'exists' | 'failed';
  try {
    account = await ensureClientAccount(systemClient().auth.admin, email);
  } catch {
    account = 'failed';
  }
  if (account === 'failed') redirect(back);
  const { data, error } = await db.rpc('studio_client_viewer_grant', {
    p_project: project, p_email: email, p_name: name, p_expires: `${date}T23:59:59Z`
  });
  if (error || !data) redirect(back);
  const access = await db.rpc('studio_owner_client_access');
  const granted = access.error ? null : ((access.data ?? []) as { project_id: string; user_id: string; email: string }[])
    .find((row) => row.project_id === project && row.email.toLowerCase() === email);
  if (granted?.user_id) {
    await recordOwnerSecurityEvent(db, granted.user_id, 'client_access_granted', { kind: 'client' });
  } else {
    await recordSecurityEvent(db, 'client_access_granted', { target: email, kind: 'client' });
  }
  revalidateAccounts();
  redirect(`${accountsHref({ notice: account === 'created' ? 'granted-new' : 'granted' })}#client-access`);
}

export async function revokeClientAccess(form: FormData) {
  const { db } = await requireOwner();
  const project = String(form.get('project') ?? '');
  const user = String(form.get('account') ?? '');
  if (!uuid.test(project) || !uuid.test(user)) redirect(accountsHref({ notice: 'missing' }));
  const { data, error } = await db.rpc('studio_client_viewer_revoke', { p_project: project, p_user: user });
  if (error || !data) redirect(accountsHref({ panel: 'revoke', project, account: user, notice: 'revoke-invalid' }));
  const recorded = await recordOwnerSecurityEvent(db, user, 'client_access_revoked', { kind: 'client' });
  if (!recorded) await recordSecurityEvent(db, 'client_access_revoked', { target: user, kind: 'client' });
  revalidateAccounts();
  redirect(`${accountsHref({ notice: 'revoked' })}#client-access`);
}

export async function revokeClientLink(form: FormData) {
  const { db } = await requireOwner();
  const project = String(form.get('project') ?? '');
  if (!uuid.test(project)) redirect(accountsHref({ notice: 'missing' }));
  const { error } = await db.from('studio_client_links').delete().eq('project_id', project);
  if (error) redirect(accountsHref({ panel: 'link-preview', project, notice: 'link-invalid' }));
  revalidateAccounts();
  redirect(`${accountsHref({ notice: 'link-revoked' })}#client-links`);
}
