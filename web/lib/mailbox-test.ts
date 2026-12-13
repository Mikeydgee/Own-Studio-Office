import 'server-only';
import { brandedMail } from './brand-mail.ts';
import { outboundConfigured, studioFromAddress } from './config.ts';
import type { Mailbox } from './mailboxes.ts';
import { team } from './studio.ts';
import { resendSendingToken } from './resend-sending.ts';

/** A test message says so in the subject and in a header, so the inbound
 * webhook can drop it before it creates a task or starts lead sync. */
export const mailboxTestSubjectPrefix = '[Desk test] ';
export const mailboxTestHeader = 'X-Studio-Desk-Test';
export const mailboxTestHeaderValue = 'mailbox';

export function isMailboxTestMessage(subject: string | null | undefined, headers: Record<string, unknown>) {
  const raw = headers[mailboxTestHeader.toLowerCase()];
  const header = Array.isArray(raw) ? raw[0] : raw;
  if (typeof header === 'string' && header.trim().toLowerCase() === mailboxTestHeaderValue) return true;
  return typeof subject === 'string' && subject.trim().toLowerCase().startsWith(mailboxTestSubjectPrefix.trim().toLowerCase());
}

export async function sendMailboxTestEmail(mailbox: Mailbox): Promise<string> {
  if (!outboundConfigured()) throw new Error('Sending is not configured');
  const enquiry = mailbox.purpose === 'enquiry';
  const receiver = team[mailbox.receive_agent].name;
  const subject = mailboxTestSubjectPrefix + (enquiry ? 'Test enquiry — please ignore' : 'Test team message — please ignore');
  const text = enquiry
    ? `This is a test customer enquiry sent from Studio Desk. It checks that ${mailbox.address} can receive mail and reach ${receiver}. It is marked as a test, so it does not create a task or a lead.`
    : `This is a test message for the team inbox. It checks that ${mailbox.address} can receive mail and reach ${receiver}. It is marked as a test, so it does not create a task.`;
  const bearer = await resendSendingToken();
  if (!bearer) throw new Error('Resend bearer unavailable');
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({
      from: studioFromAddress(), to: [mailbox.address], ...brandedMail(subject, text),
      headers: { [mailboxTestHeader]: mailboxTestHeaderValue }
    })
  });
  if (!response.ok) throw new Error(`Resend refused the test email (${response.status})`);
  const data = await response.json() as { id?: string };
  if (!data.id) throw new Error('Resend test response incomplete');
  return data.id;
}
