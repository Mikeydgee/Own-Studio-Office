'use server';

import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { accountsHref, cleanAccountText, accountEmailPattern, type AccountPanel } from '../../lib/accounts';
import { ensureClientAccount } from '../../lib/client-viewer';
import { isFinanceDate } from '../../lib/finance';
import { recordSecurityEvent } from '../../lib/security-events';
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

/** Find an Auth user by email or create a confirmed account without sending mail. */
async function findOrCreateAuthUser(email: string): Promise<{ id: string } | { error: string }> {
  const admin = systemClient().auth.admin;
  for (let page = 1; page <= 10; page += 1) {
    const { data, error } = await admin.listUsers({ page, perPage: 200 });
    if (error) return { error: 'add-failed' };
    const users = data?.users ?? [];
    const existing = users.find((user) => (user.email ?? '').trim().toLowerCase() === email);
    if (existing) return { id: existing.id };
    if (users.length < 200) break;
  }
  const { data, error } = await admin.createUser({ email, email_confirm: true });
  if (error || !data?.user?.id) {
    const code = String((error as { code?: string } | null)?.code ?? '');
    if (code === 'email_exists' || code === 'user_already_exists') return { error: 'exists' };
    return { error: 'add-failed' };
  }
  return { id: data.user.id };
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
  if (readError) redirect(accountsHref({ panel: 'add', notice: 'add-failed' }));
  if (existing) redirect(accountsHref({ panel: 'add', notice: 'exists' }));

  const { error } = await service.from('studio_members')
    .insert({ user_id: account.id, role, enabled: true, parked_at: null, park_reason: null });
  if (error) redirect(accountsHref({ panel: 'add', notice: 'add-failed' }));

  await recordSecurityEvent(db, 'account_added', { target: account.id, role, kind: 'member' });
  revalidateAccounts();
  redirect(`${accountsHref({ notice: 'added', account: account.id })}#account-${account.id}`);
}

async function queueAccountEmail(input: {
  ownerDb: Awaited<ReturnType<typeof requireMember>>['db'];
  target: string;
  kind: 'access' | 'urgent';
  subject: string;
  body: string;
  notice: 'queued' | 'alert-queued';
  invalidPanel: AccountPanel;
  project?: string | null;
}) {
  const subject = cleanAccountText(input.subject, 160);
  const body = cleanBody(input.body);
  if (!subject || subject.length > 160 || body.length < 1 || body.length > 8000) {
    redirect(accountsHref({
      panel: input.invalidPanel, account: input.target, project: input.project ?? undefined, notice: 'email-invalid'
    }));
  }
  const { data, error } = await input.ownerDb.rpc('studio_owner_queue_account_email', {
    p_user: input.target,
    p_kind: input.kind,
    p_subject: subject,
    p_body: body,
    p_request: randomUUID()
  });
  if (error) redirect(accountsHref({ account: input.target, notice: 'unavailable' }));
  if (!data) {
    redirect(accountsHref({
      panel: input.invalidPanel, account: input.target, project: input.project ?? undefined, notice: 'email-invalid'
    }));
  }
  await recordSecurityEvent(input.ownerDb, input.kind === 'urgent' ? 'urgent_alert_queued' : 'access_email_queued', {
    target: input.target, kind: input.kind === 'urgent' ? 'urgent' : 'access'
  });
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
    notice: 'queued', invalidPanel: 'email'
  });
}

export async function sendUrgentAlert(form: FormData) {
  const { db } = await requireOwner();
  const target = String(form.get('account') ?? '');
  if (!uuid.test(target)) redirect(accountsHref({ notice: 'missing' }));
  await queueAccountEmail({
    ownerDb: db, target, kind: 'urgent',
    subject: String(form.get('subject') ?? ''), body: String(form.get('body') ?? ''),
    notice: 'alert-queued', invalidPanel: 'alert'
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
    notice: 'queued', invalidPanel: 'client-email', project: uuid.test(project) ? project : null
  });
}

export async function parkAccount(form: FormData) {
  const { db, uid } = await requireOwner();
  const target = String(form.get('account') ?? '');
  const reason = cleanAccountText(form.get('reason'), 300);
  if (!uuid.test(target)) redirect(accountsHref({ notice: 'missing' }));
  if (target === uid) redirect(accountsHref({ account: target, notice: 'refused' }));
  if (reason.length < 3 || reason.length > 300) {
    redirect(accountsHref({ panel: 'park', account: target, notice: 'email-invalid' }));
  }
  const { data, error } = await db.rpc('studio_owner_park_member', { p_user: target, p_reason: reason });
  if (error) redirect(accountsHref({ account: target, notice: 'unavailable' }));
  if (!data) redirect(accountsHref({ account: target, notice: 'refused' }));
  await recordSecurityEvent(db, 'account_parked', { target, reason });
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
  await recordSecurityEvent(db, 'account_unparked', { target });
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
  await recordSecurityEvent(db, 'account_deleted', {
    target, reason: identityRemoved ? 'identity_removed' : 'identity_kept'
  });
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
  if (count > 0) await recordSecurityEvent(db, 'session_revoked', { target, count, reason: 'account_management' });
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
  await recordSecurityEvent(db, 'client_access_granted', { target: email, kind: 'client' });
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
  await recordSecurityEvent(db, 'client_access_revoked', { target: user, kind: 'client' });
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
