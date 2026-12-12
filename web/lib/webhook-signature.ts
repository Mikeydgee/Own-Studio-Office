import { createHmac, timingSafeEqual } from 'node:crypto';
import { webhookSignatureBase } from './webhook-events.ts';

/** HMAC-SHA256 over `<timestamp>.<raw body>`, using the endpoint secret string. */
export function webhookSignature(secret: string, timestamp: string, body: string) {
  return createHmac('sha256', secret).update(webhookSignatureBase(timestamp, body)).digest('hex');
}

export function webhookSignatureValid(secret: string, timestamp: string, body: string, received: string) {
  const value = received.startsWith('sha256=') ? received.slice(7) : received;
  if (!/^[a-f0-9]{64}$/i.test(value)) return false;
  const expected = Buffer.from(webhookSignature(secret, timestamp, body), 'hex');
  const actual = Buffer.from(value, 'hex');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
