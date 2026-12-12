'use server';

import { redirect } from 'next/navigation';
import { requireMember } from '../../lib/access';
import { resendReceivingKey, studioDeskOrigin } from '../../lib/config';
import { integrationSettings } from '../../lib/integration-settings';
import {
  mailboxById, mailboxConfigFromEnv, mailboxIds, parseMailboxConfig,
  serializeMailboxConfig, type Mailbox
} from '../../lib/mailboxes';
import { sendMailboxTestEmail } from '../../lib/mailbox-test';
import { writeSettings } from '../../lib/vercel-integration-settings';

const value = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

function back(notice: string): never {
  redirect(`/integrations?mailbox=${notice}#mailboxes`);
}

export async function saveMailboxSettings(form: FormData) {
  const { owner, uid } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const mailboxes: Mailbox[] = [];
  for (const id of mailboxIds) {
    const address = value(form, `${id}_address`);
    const label = value(form, `${id}_label`);
    if (!address && !label) continue;
    mailboxes.push({
      id,
      label,
      address,
      purpose: id === 'enquiries' ? 'enquiry' : 'team',
      receive_agent: value(form, `${id}_receive_agent`) as Mailbox['receive_agent'],
      send_agents: form.getAll(`${id}_send_agents`)
        .filter((agent): agent is string => typeof agent === 'string') as Mailbox['send_agents'],
      enabled: form.get(`${id}_enabled`) === 'on'
    });
  }
  const parsed = parseMailboxConfig({ version: 1, mailboxes });
  if (!parsed) back('invalid');
  const field = integrationSettings.mailboxes[0];
  let notice = 'saved';
  try {
    // The route is intentionally saved for production and preview. The owner
    // has confirmed that shared scope by submitting this form.
    const saved = await writeSettings([{ field, value: serializeMailboxConfig(parsed) }], true);
    if (!saved.saved?.length) notice = 'unavailable';
    else console.info('Studio Desk mailbox settings saved', { actor: uid, mailboxes: parsed.map((mailbox) => mailbox.id) });
  } catch {
    notice = 'unavailable';
  }
  back(notice);
}

export async function sendMailboxTest(form: FormData) {
  const { owner, uid } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  const mailbox = mailboxById(mailboxConfigFromEnv(), value(form, 'mailbox'));
  if (!mailbox || !mailbox.enabled) back('test-unavailable');
  let notice = 'test-sent';
  try {
    const provider = await sendMailboxTestEmail(mailbox);
    console.info('Studio Desk mailbox test sent', { actor: uid, mailbox: mailbox.id, provider });
  } catch (error) {
    console.error('Studio Desk mailbox test failed', error instanceof Error ? error.message : 'unknown error');
    notice = 'test-failed';
  }
  back(notice);
}

interface ResendWebhook {
  id?: string;
  endpoint?: string;
  events?: string[];
  signing_secret?: string;
}

async function resendWebhook(key: string, path: string, init: RequestInit = {}) {
  const response = await fetch(`https://api.resend.com${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${key}`,
      'content-type': 'application/json',
      ...(init.headers ?? {})
    },
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(12_000)
  });
  if (!response.ok) throw new Error(`Resend webhook request failed (${response.status})`);
  return await response.json() as { data?: ResendWebhook[] } & ResendWebhook;
}

export async function setupReceiveWebhook() {
  const { owner, uid } = await requireMember();
  if (!owner) redirect('/?notice=denied');
  // A send-only Marketplace key cannot manage webhooks or read received mail.
  const key = resendReceivingKey();
  if (!key) back('webhook-no-key');
  const origin = studioDeskOrigin();
  if (!origin) back('webhook-no-url');
  const endpoint = `${origin}/api/mail/inbound`;

  let notice = 'webhook-ready';
  try {
    const listed = await resendWebhook(key, '/webhooks?limit=100');
    const existing = (listed.data ?? []).find((webhook) =>
      webhook.endpoint === endpoint && webhook.events?.includes('email.received'));
    const webhook = existing?.id
      ? await resendWebhook(key, `/webhooks/${encodeURIComponent(existing.id)}`)
      : await resendWebhook(key, '/webhooks', {
        method: 'POST',
        body: JSON.stringify({ endpoint, events: ['email.received'] })
      });
    const secret = webhook.signing_secret;
    const field = integrationSettings.inbound.find((item) => item.key === 'RESEND_WEBHOOK_SECRET');
    if (!secret || !/^whsec_[A-Za-z0-9+/=_-]{12,}$/.test(secret) || !field) notice = 'webhook-failed';
    else {
      const saved = await writeSettings([{ field, value: secret }], false);
      if (!saved.saved?.length) notice = 'webhook-save-failed';
      else console.info('Studio Desk receiving webhook saved', { actor: uid, endpoint });
    }
  } catch (error) {
    console.error('Studio Desk receiving webhook failed', error instanceof Error ? error.message : 'unknown error');
    notice = 'webhook-failed';
  }
  back(notice);
}
