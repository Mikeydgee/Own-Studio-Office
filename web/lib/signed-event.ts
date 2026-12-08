import { createHmac, timingSafeEqual } from 'node:crypto';

export function verifyBriefSignature(secret: string, timestamp: string, raw: string, signature: string, now = Date.now()) {
  if (secret.length < 32 || !/^\d{10}$/.test(timestamp) || !/^[0-9a-f]{64}$/.test(signature)) return false;
  if (Math.abs(now - Number(timestamp) * 1000) > 300_000) return false;
  const expected = createHmac('sha256', secret).update(`${timestamp}.${raw}`).digest();
  return timingSafeEqual(Buffer.from(signature, 'hex'), expected);
}
