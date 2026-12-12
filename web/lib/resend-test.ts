import { brandedMail } from './brand-mail.ts';
import 'server-only';
import { studioFromAddress } from './config.ts';
import { resendSendingToken } from './resend-sending.ts';
import { isEmail } from './studio.ts';

export const testEmailSubject = 'Studio Desk test email';

export function testEmailRecipient(value: unknown) {
  if (typeof value !== 'string') return null;
  const address = value.trim().toLowerCase();
  return isEmail(address) ? address : null;
}

export function testEmailText() {
  return [
    'This is a test message from Studio Desk.',
    '',
    'Resend accepted the connected sending key and the verified sender address. Client email uses the same path.',
    '',
    'No client records were used for this test. You can ignore this message.'
  ].join('\n');
}

// Sends one fixed message so the owner can check the key and sender domain
// without adding a row to the client email queue.
export async function sendTestEmail(recipient: string) {
  const to = testEmailRecipient(recipient);
  if (!to) throw new Error('Invalid test recipient');
  const from = studioFromAddress();
  const bearer = await resendSendingToken();
  if (!bearer) throw new Error('Resend bearer unavailable');
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({ from, to: [to], ...brandedMail(testEmailSubject, testEmailText()) })
  });
  if (!response.ok) throw new Error(`Resend refused the test email (${response.status})`);
  const data = await response.json() as { id?: string };
  if (!data.id) throw new Error('Resend test response incomplete');
  return { id: data.id, to };
}
