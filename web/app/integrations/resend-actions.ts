'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { resendOAuthConfig, resendSendingKey, resendUsesOAuth } from '../../lib/config';
import { authorizeResend, resendConnectionToken } from '../../lib/resend-sending';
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
    if (!config || config.owner !== uid || !process.env.STUDIO_FROM_ADDRESS) back('setup');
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
