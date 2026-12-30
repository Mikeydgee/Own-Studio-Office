import { Webhook } from 'svix';
import { inboundConfigured, resendReceivingKey } from '../../../../lib/config';
import { bareAddress, baseMailboxAddress, mailboxConfigFromEnv, matchMailbox } from '../../../../lib/mailboxes';
import { messageId, threadReferences } from '../../../../lib/mail-thread';
import { htmlToText } from '../../../../lib/mail-html';
import { briefReplyPatch, findBriefReply, recordBriefReply } from '../../../../lib/brief-reply';
import { startAgentWorkNow } from '../../../../lib/agent-wake';
import { linkIntakeFiles, receivedIntake, saveIntake } from '../../../../lib/intake-files';
import { resendAttachments } from '../../../../lib/resend-attachments';
import { isMailboxTestMessage } from '../../../../lib/mailbox-test';
import { isEmail } from '../../../../lib/studio';
import { draftOutOfScopeFromInbound } from '../../../../lib/out-of-scope-intake';
import { systemClient } from '../../../../lib/supabase';

export const maxDuration = 25;

/** An address that matches no mailbox would otherwise drop the email without
a trace. Keep an alert in the Desk so the owner can recover it in Resend. */
async function noteUnmatchedRecipient(emailId: string, recipients: string[], subject?: string) {
  try {
    const { error } = await systemClient().from('studio_notifications').insert({
      event_key: `inbound-unmatched:${emailId}`,
      kind: 'mail_attention',
      payload: {
        name: recipients.slice(0, 3).join(', ').slice(0, 200),
        reference: (subject ?? '').trim().slice(0, 120)
      }
    });
    if (error) console.error('Studio Desk unmatched inbound notice failed', error.message);
  } catch {
    console.error('Studio Desk unmatched inbound notice failed');
  }
}

export async function POST(request: Request) {
  if (!inboundConfigured()) return new Response(null, { status: 503 });
  if (Number(request.headers.get('content-length')) > 250_000) return new Response(null, { status: 413 });
  const raw = await request.text();
  if (raw.length > 250_000) return new Response(null, { status: 413 });

  let event: {
    type?: string;
    data?: { email_id?: string; to?: string[]; received_for?: string[]; from?: string; subject?: string };
  };
  try {
    new Webhook(process.env.RESEND_WEBHOOK_SECRET!).verify(raw, {
      'svix-id': request.headers.get('svix-id') ?? '',
      'svix-timestamp': request.headers.get('svix-timestamp') ?? '',
      'svix-signature': request.headers.get('svix-signature') ?? ''
    });
    event = JSON.parse(raw) as typeof event;
  } catch {
    return new Response(null, { status: 401 });
  }
  if (event?.type !== 'email.received') return new Response(null, { status: 204 });
  const payload = event.data;
  if (!payload?.email_id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payload.email_id) || !Array.isArray(payload.to)) {
    return new Response(null, { status: 400 });
  }

  // Resend sends every address on the receiving domain to this one webhook.
  // Route by the configured address, including a forwarded received_for value.
  const recipients = [...payload.to, ...(Array.isArray(payload.received_for) ? payload.received_for : [])]
    .filter((address): address is string => typeof address === 'string')
    .map(bareAddress);
  const mailbox = matchMailbox(mailboxConfigFromEnv(), recipients);
  const legacy = process.env.STUDIO_INBOUND_ADDRESS?.trim().toLowerCase();
  if (!mailbox && !(legacy && recipients.some((address) => baseMailboxAddress(address) === baseMailboxAddress(legacy)))) {
    await noteUnmatchedRecipient(payload.email_id, recipients, payload.subject);
    return new Response(null, { status: 204 });
  }

  const sourceEvent = `resend:${payload.email_id}`;
  try {
    if (await receivedIntake(sourceEvent)) return new Response(null, { status: 204 });
    const key = resendReceivingKey();
    if (!key) return new Response(null, { status: 503 });
    const response = await fetch(`https://api.resend.com/emails/receiving/${payload.email_id}?html_format=cid`, {
      headers: { authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(7000)
    });
    if (!response.ok) return new Response(null, { status: 503 });
    const email = await response.json() as { text?: string | null; html?: string | null; from?: string; subject?: string;
      message_id?: string; headers?: Record<string, unknown>; attachments?: unknown[] };
    const sender = bareAddress(email.from ?? payload.from ?? '');
    const headers = Object.fromEntries(Object.entries(email.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]));
    // The mailbox test only proves delivery. Never let it fill the Desk.
    if (isMailboxTestMessage(email.subject ?? payload.subject, headers)) return new Response(null, { status: 204 });
    const parent = messageId(email.message_id) ?? messageId(headers['message-id']);
    const { files, skipped } = email.attachments?.length ? await resendAttachments(payload.email_id) : { files: [], skipped: false };
    // Some replies arrive with HTML only. Read that HTML so the words are not lost.
    const plain = email.text?.trim() || htmlToText(email.html);
    const detail = plain || (files.length ? 'The sender supplied files with this email.' :
      'This message has no plain-text part. Review the original in Resend.');
    const subject = (email.subject ?? payload.subject ?? '').trim();
    const references = parent ? threadReferences(headers.references ?? headers['in-reply-to'], parent) : null;
    const savedDetail = skipped
      ? `${detail.slice(0, 7900)}\n\nSome attachments were outside the supported types or size limits.`
      : detail.slice(0, 8000);
    // A direct reply to a project brief review email reopens that review for
    // Holly Daze with the reply text. Any other email stays a normal intake.
    const db = systemClient();
    const match = await findBriefReply(db, { recipients, sender, subject });
    if (match) {
      const patch = briefReplyPatch(match, { detail: savedDetail, sender, parent, references,
        mailboxId: mailbox?.id ?? null });
      if (await recordBriefReply(db, match, patch)) {
        const receipt = await db.from('studio_intake_receipts').insert({ source_event: sourceEvent });
        if (receipt.error && receipt.error.code !== '23505') {
          console.error('Studio Desk brief reply receipt failed', receipt.error.message);
        }
        if (files.length) {
          try {
            await linkIntakeFiles(sourceEvent, files, match.taskId);
          } catch (error) {
            console.error('Studio Desk brief reply files failed', error instanceof Error ? error.message : 'unknown');
          }
        }
        startAgentWorkNow(match.taskId);
        return new Response(null, { status: 204 });
      }
    }
    // A client email that asks for work outside the agreed scope drafts a
    // separate agreement and bill for the owner to review and approve.
    try {
      await draftOutOfScopeFromInbound(db, { sender, subject, text: plain, sourceEvent, headers });
    } catch {
      // Best effort: the out-of-scope draft never blocks normal intake.
    }
    const enquiry = mailbox?.purpose === 'enquiry';
    await saveIntake({
      title: subject.slice(0, 160) || 'New studio email',
      detail: savedDetail,
      lane: enquiry ? 'eDesign' : 'Studio',
      ...(mailbox ? {
        agent: mailbox.receive_agent,
        mailbox_id: mailbox.id,
        source_ref: enquiry ? 'Email enquiry' : 'Team inbox'
      } : {}),
      source_email: isEmail(sender) ? sender : null,
      inbound_message_id: parent,
      inbound_references: references,
      source_event: sourceEvent
    }, files);
    return new Response(null, { status: 204 });
  } catch {
    return new Response(null, { status: 503 });
  }
}
