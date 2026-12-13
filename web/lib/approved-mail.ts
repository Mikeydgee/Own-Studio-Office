import { brandedMail } from './brand-mail.ts';
import 'server-only';
import { outboundConfigured, studioFromAddress } from './config.ts';
import { mailboxById, mailboxConfigFromEnv, senderIdentity } from './mailboxes.ts';
import { fileBucket } from './intake-files.ts';
import { mailAttachment } from './mail-attachment.ts';
import { messageId, threadReferences } from './mail-thread.ts';
import { resendSendingToken } from './resend-sending.ts';
import { systemClient } from './supabase.ts';

async function resendFailure(response: Response) {
  const body = await response.json().catch(() => null) as { message?: unknown } | null;
  const text = typeof body?.message === 'string' ? body.message.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim() : '';
  return (text ? `Resend refused the email: ${text}` : `Resend refused the email (status ${response.status}).`).slice(0, 480);
}

export interface ClaimedMail {
  id: string;
  recipient: string;
  subject: string;
  body: string;
  approved_by: string;
  claim_token: string;
  quote_document_id?: string | null;
  document_id?: string | null;
  mailbox_id?: string | null;
  in_reply_to?: string | null;
  thread_references?: string | null;
}

// A retry passes the row it has already claimed. A first send claims the
// oldest queued row. Both use the same provider request and idempotency key.
// The dependency hook lets the automated test run the real send path with a
// fake database. Production calls always use the service client.
export async function sendApprovedMail(deps: { db?: ReturnType<typeof systemClient>; mail?: ClaimedMail } = {}) {
  if (!outboundConfigured()) return false;
  const db = deps.db ?? systemClient();
  let mail = deps.mail;
  if (!mail) {
    const { data, error } = await db.rpc('studio_claim_mail');
    if (error) throw new Error('Email claim failed');
    mail = data?.[0] as ClaimedMail | undefined;
    if (!mail) return false;
  }
  const { data: member, error: checkError } = await db.from('studio_members')
    .select('user_id').eq('user_id', mail.approved_by).eq('role', 'owner').eq('enabled', true).maybeSingle();
  if (checkError) throw new Error('Email approver could not be verified');
  if (!member) {
    const { error: holdError } = await db.from('studio_outbox').update({
      status: 'attention', claim_token: null, failure_reason: 'The approving owner is disabled or missing.'
    }).eq('id', mail.id).eq('claim_token', mail.claim_token);
    if (holdError) throw new Error('Email hold could not be recorded');
    return false;
  }

  // A bounced or complaining address is held before the provider call. The
  // owner can remove a wrong suppression from Integrations.
  const { data: suppressed, error: suppressionError } = await db.from('studio_email_suppressions')
    .select('reason').eq('address', mail.recipient.trim().toLowerCase()).maybeSingle();
  if (suppressionError) throw new Error('Suppression list unavailable');
  if (suppressed) {
    const reason = suppressed.reason === 'complained'
      ? 'This address is suppressed after a spam complaint. An owner can remove the suppression in Integrations.'
      : 'This address is suppressed after a bounce. An owner can remove the suppression in Integrations.';
    const { error: holdError } = await db.from('studio_outbox').update({
      status: 'attention', claim_token: null, failure_reason: reason, delivery_status: null, delivery_event_at: null
    }).eq('id', mail.id).eq('claim_token', mail.claim_token);
    if (holdError) throw new Error('Email hold could not be recorded');
    return false;
  }

  // A selected inbox must still be enabled. Refuse rather than silently
  // sending from the shared desk address when the owner chose another one.
  const mailbox = mailboxById(mailboxConfigFromEnv(), mail.mailbox_id);
  if (mail.mailbox_id && (!mailbox || !mailbox.enabled)) {
    const { error: holdError } = await db.from('studio_outbox').update({
      status: 'attention', claim_token: null, failure_reason: 'The selected sending inbox is no longer enabled.'
    }).eq('id', mail.id).eq('claim_token', mail.claim_token);
    if (holdError) throw new Error('Email hold could not be recorded');
    return false;
  }
  const sender = mailbox ? senderIdentity(mailbox) : studioFromAddress();

  // A document or quote email carries its stored PDF. A missing file stops the
  // send, so the queue keeps the row for a retry instead of sending a broken
  // promise.
  const attachments = await mailAttachment(mail, {
    async document(id) {
      const { data, error } = await db.from('studio_issued_documents')
        .select('storage_path,number').eq('id', id).maybeSingle();
      return error || !data ? null : data as { storage_path: string; number: string };
    },
    async quote(id) {
      const { data, error } = await db.from('studio_quote_documents')
        .select('storage_path,version').eq('id', id).maybeSingle();
      return error || !data ? null : data as { storage_path: string; version: number };
    },
    async download(path) {
      const { data, error } = await db.storage.from(fileBucket).download(path);
      return error || !data ? null : data.arrayBuffer();
    }
  });

  let reply: Response;
  const parent = messageId(mail.in_reply_to);
  try {
    const bearer = await resendSendingToken();
    if (!bearer) throw new Error('Resend bearer unavailable');
    reply = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${bearer}`,
        'content-type': 'application/json',
        'idempotency-key': `studio-mail/${mail.id}`
      },
      signal: AbortSignal.timeout(18_000),
      body: JSON.stringify({
        from: sender, to: [mail.recipient], ...brandedMail(mail.subject, mail.body, attachments),
        ...(parent ? { headers: { 'In-Reply-To': parent, References: threadReferences(mail.thread_references, parent) } } : {})
      })
    });
  } catch {
    // Keep the lease on ambiguous failures. A retry will use the same key.
    throw new Error('Client email delivery failed');
  }
  const permanent = reply.status >= 400 && reply.status < 500 && ![408, 409, 429].includes(reply.status);
  if (!reply.ok && !permanent) throw new Error('Client email delivery deferred');

  const failure = reply.ok ? null : await resendFailure(reply);
  const provider = reply.ok ? await reply.json() as { id?: string } : null;
  if (reply.ok && !provider?.id) throw new Error('Client email response incomplete');
  const updated = provider
    ? { status: 'sent', provider_id: provider.id, sent_at: new Date().toISOString(), claim_token: null, failure_reason: null }
    : { status: 'attention', claim_token: null, failure_reason: failure };
  const { error: saveError } = await db.from('studio_outbox').update(updated)
    .eq('id', mail.id).eq('claim_token', mail.claim_token);
  if (saveError) throw new Error('Email result could not be recorded');
  if (!provider) throw new Error('Client email delivery needs attention');
  return true;
}
