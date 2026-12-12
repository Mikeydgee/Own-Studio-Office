import 'server-only';
import { brandedMail } from './brand-mail.ts';
import { outboundConfigured, studioFromAddress } from './config.ts';
import type { Mailbox } from './mailboxes.ts';
import { team } from './studio.ts';
import { resendSendingToken } from './resend-sending.ts';

export async function sendMailboxTestEmail(mailbox: Mailbox): Promise<string> {
  if (!outboundConfigured()) throw new Error('Sending is not configured');
  const enquiry = mailbox.purpose === 'enquiry';
  const receiver = team[mailbox.receive_agent].name;
  const subject = enquiry ? 'Test enquiry — please ignore' : 'Test team message — please ignore';
  const text = enquiry
    ? `This is a test customer enquiry sent from Studio Desk. It should appear as an eDesign task for ${receiver}, as if it came from the Own. website brief form.`
    : `This is a test message for the team inbox. It should appear as a task for ${receiver} so they can delegate it or pass it to the owner.`;
  const bearer = await resendSendingToken();
  if (!bearer) throw new Error('Resend bearer unavailable');
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({ from: studioFromAddress(), to: [mailbox.address], ...brandedMail(subject, text) })
  });
  if (!response.ok) throw new Error(`Resend refused the test email (${response.status})`);
  const data = await response.json() as { id?: string };
  if (!data.id) throw new Error('Resend test response incomplete');
  return data.id;
}
