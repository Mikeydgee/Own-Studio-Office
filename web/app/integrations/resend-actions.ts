'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { outboundConfigured, resendOAuthConfig, resendSendingKey, resendUsesOAuth } from '../../lib/config';
import { authorizeResend, resendConnectionToken } from '../../lib/resend-sending';
import { sendTestEmail, testEmailRecipient } from '../../lib/resend-test';
import { writeSettings } from '../../lib/vercel-integration-settings';

function back(notice: string): never {
  redirect(`/integrations?resend=${notice}`);
}

export async function connectResend(form: FormData) {
  const { owner, uid } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const config = resendOAuthConfig();
  if (!config || config.owner !== uid) back('setup');
  if (resendUsesOAuth() && form.get('same-workspace') !== 'yes') back('workspace');
  const url = await authorizeResend(config).catch(() => null);
  if (!url) back('unavailable');
  redirect(url);
}

export async function checkResendConnection() {
  const { owner, uid } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const config = resendOAuthConfig();
  if (!config || config.owner !== uid) back('setup');
  const connected = await resendConnectionToken(config, true).then(() => true, () => false);
  back(connected ? 'connected' : 'unavailable');
}

export async function sendResendTest(form: FormData) {
  const { owner, uid } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  if (!outboundConfigured()) back('test-setup');
  const recipient = testEmailRecipient(form.get('recipient'));
  if (!recipient) back('test-address');
  const sent = await sendTestEmail(recipient).catch((error: unknown) => {
    console.error('Studio Desk test email failed', error instanceof Error ? error.message : 'unknown error');
    return null;
  });
  if (!sent) back('test-failed');
  console.info('Studio Desk test email sent', { actor: uid, provider: sent.id });
  back('test-sent');
}

export async function changeResendSending(form: FormData) {
  const { db, owner, uid } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const mode = form.get('mode');
  if (mode !== 'oauth' && mode !== 'api-key') back('setup');
  if (form.get('same-workspace') !== 'yes') back('workspace');
  const { data: pending, error } = await db.from('studio_outbox').select('id').in('status', ['queued', 'sending']).limit(1);
  if (error) back('queue-unavailable');
  if (pending?.length) back('queue-busy');

  if (mode === 'oauth') {
    const config = resendOAuthConfig();
    if (!config || config.owner !== uid) back('setup');
    if (!await resendConnectionToken(config, true).then(() => true, () => false)) back('unavailable');
  } else if (!resendSendingKey()) back('no-key');

  const result = await writeSettings([{
    field: { key: 'STUDIO_RESEND_AUTH_MODE', label: 'Resend sending mode', type: 'plain', maxLength: 8, parse: (value) => value },
    value: mode
  }], false).catch(() => null);
  if (!result?.saved?.length) back('save');
  console.info('Studio Desk Resend sending mode saved', { actor: uid, mode });
  back('saved');
}
