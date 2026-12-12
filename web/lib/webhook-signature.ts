import { createHmac, timingSafeEqual } from 'node:crypto';
import { webhookSignatureBase, webhookSignatureV2Base } from './webhook-events.ts';

/** HMAC-SHA256 over `<timestamp>.<raw body>`, using the endpoint secret string. */
export function webhookSignature(secret: string, timestamp: string, body: string) {
  return createHmac('sha256', secret).update(webhookSignatureBase(timestamp, body)).digest('hex');
}

/** HMAC-SHA256 over version, timestamp, event, delivery and the raw body. */
export function webhookSignatureV2(
  secret: string, timestamp: string, event: string, delivery: string, body: string
) {
  return createHmac('sha256', secret)
    .update(webhookSignatureV2Base(timestamp, event, delivery, body)).digest('hex');
}

function signatureMatches(expectedHex: string, received: string) {
  const value = received.startsWith('sha256=') ? received.slice(7) : received;
  if (!/^[a-f0-9]{64}$/i.test(value)) return false;
  const expected = Buffer.from(expectedHex, 'hex');
  const actual = Buffer.from(value, 'hex');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function webhookSignatureValid(secret: string, timestamp: string, body: string, received: string) {
  return signatureMatches(webhookSignature(secret, timestamp, body), received);
}

export function webhookSignatureV2Valid(
  secret: string, timestamp: string, event: string, delivery: string, body: string, received: string
) {
  return signatureMatches(webhookSignatureV2(secret, timestamp, event, delivery, body), received);
}
