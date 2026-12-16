import { createHash } from 'node:crypto';
import { brandedMail } from './brand-mail.ts';
import 'server-only';
import { outboundConfigured, studioFromAddress } from './config.ts';
import { mailboxById, mailboxConfigFromEnv, senderIdentity } from './mailboxes.ts';
import { fileBucket } from './intake-files.ts';
import { mailAttachment } from './mail-attachment.ts';
import { messageId, threadReferences } from './mail-thread.ts';
import { resendSendingToken } from './resend-sending.ts';
import type { WorkStep } from './worker-run.ts';
import { systemClient } from './supabase.ts';

async function resendFailure(response: Response) {
  const body = await response.json().catch(() => null) as { message?: unknown } | null;
  const text = typeof body?.message === 'string' ? body.message.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim() : '';
  return (text ? `Resend refused the email: ${text}` : `Resend refused the email (status ${response.status}).`).slice(0, 480);
}

type ApprovalEnvelope = { recipient: string; subject: string; body: string; mailbox: string | null };
type ApprovalReceipt = ApprovalEnvelope & (
  { kind?: never; revision: string; sender: string }
  | { kind: 'quote'; sourceId: string; version: number; artifactSha256: string }
  | { kind: 'followup'; sourceId: string }
);

export interface ClaimedMail {
  id: string;
  recipient: string;
  task_id?: string | null;
  approval_snapshot?: ApprovalReceipt | null;
  followup_id?: string | null;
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
type MailDependencies = { db?: ReturnType<typeof systemClient>; mail?: ClaimedMail };

export async function sendApprovedMail(deps: MailDependencies = {}) {
  return (await sendApprovedMailStep(deps)) === 'done';
}

export async function sendApprovedMailStep(deps: MailDependencies = {}): Promise<WorkStep> {
  if (!outboundConfigured()) return 'idle';
  const db = deps.db ?? systemClient();
  let mail = deps.mail;
  if (!mail) {
    const { data, error } = await db.rpc('studio_claim_mail');
    if (error) throw new Error('Email claim failed');
    mail = data?.[0] as ClaimedMail | undefined;
    if (!mail) return 'idle';
  }
  const { data: member, error: checkError } = await db.from('studio_members')
    .select('user_id').eq('user_id', mail.approved_by).eq('role', 'owner').eq('enabled', true).maybeSingle();
  if (checkError) throw new Error('Email approver could not be verified');
  if (!member) {
    const { error: holdError } = await db.from('studio_outbox').update({
      status: 'attention', claim_token: null, failure_reason: 'The approving owner is disabled or missing.'
    }).eq('id', mail.id).eq('claim_token', mail.claim_token);
    if (holdError) throw new Error('Email hold could not be recorded');
    return 'deferred';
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
    return 'deferred';
  }

  // A selected inbox must still be enabled. Refuse rather than silently
  // sending from the shared desk address when the owner chose another one.
  const mailbox = mailboxById(mailboxConfigFromEnv(), mail.mailbox_id);
  if (mail.mailbox_id && (!mailbox || !mailbox.enabled)) {
    const { error: holdError } = await db.from('studio_outbox').update({
      status: 'attention', claim_token: null, failure_reason: 'The selected sending inbox is no longer enabled.'
    }).eq('id', mail.id).eq('claim_token', mail.claim_token);
    if (holdError) throw new Error('Email hold could not be recorded');
    return 'deferred';
  }
  const sender = mailbox ? senderIdentity(mailbox) : studioFromAddress();
  const approved = mail.approval_snapshot;
  const holdChangedApproval = async (reason: string): Promise<WorkStep> => {
    const { error: holdError } = await db.from('studio_outbox').update({
      status: 'attention', claim_token: null, failure_reason: reason
    }).eq('id', mail.id).eq('claim_token', mail.claim_token);
    if (holdError) throw new Error('Email hold could not be recorded');
    return 'deferred';
  };
  const changed = 'The approved draft, recipient or sender changed. Check the approved email before any further send.';
  if (approved) {
    if (approved.recipient !== mail.recipient || approved.subject !== mail.subject || approved.body !== mail.body
        || approved.mailbox !== (mail.mailbox_id ?? null)) return holdChangedApproval(changed);
    if (approved.kind === 'quote') {
      if (approved.sourceId !== mail.quote_document_id) return holdChangedApproval(changed);
      const { data, error } = await db.from('studio_quote_documents').select('version,sha256').eq('id', approved.sourceId).maybeSingle();
      if (error) throw new Error('The approved quote revision could not be verified');
      if (!data || data.version !== approved.version || data.sha256 !== approved.artifactSha256) {
        return holdChangedApproval('The approved quote version changed. Review the saved quote before any further send.');
      }
    } else if (approved.kind === 'followup') {
      if (approved.sourceId !== mail.followup_id) return holdChangedApproval(changed);
      const { data, error } = await db.from('studio_followups').select('status').eq('id', approved.sourceId).maybeSingle();
      if (error) throw new Error('The follow-up status could not be verified');
      if (!data || data.status === 'closed') return holdChangedApproval('The follow-up is closed. No further email was sent.');
    } else {
      const { data, error } = await db.from('studio_tasks').select('approval_revision').eq('id', mail.task_id ?? '').maybeSingle();
      if (error) throw new Error('The approved draft revision could not be verified');
      if (data?.approval_revision !== approved.revision || approved.sender !== sender) return holdChangedApproval(changed);
    }
  }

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

  if (approved?.kind === 'quote') {
    const attachedPdf = attachments?.[0];
    const actual = attachedPdf && createHash('sha256').update(Buffer.from(attachedPdf.content, 'base64')).digest('hex');
    if (actual !== approved.artifactSha256) {
      return holdChangedApproval('The attached PDF does not match the approved quote. Review the saved quote before any further send.');
    }
  }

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
  return 'done';
}
