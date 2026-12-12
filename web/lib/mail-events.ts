export type DeliveryStatus = 'delivered' | 'delayed' | 'bounced' | 'complained';

export interface ResendEvent {
  type?: unknown;
  created_at?: unknown;
  data?: {
    email_id?: unknown;
    to?: unknown;
    bounce?: { message?: unknown; type?: unknown; subType?: unknown };
    complaint?: unknown;
  };
}

export function deliveryStatus(type: string): DeliveryStatus | null {
  switch (type) {
    case 'email.delivered': return 'delivered';
    case 'email.delivery_delayed': return 'delayed';
    case 'email.bounced': return 'bounced';
    case 'email.complained': return 'complained';
    default: return null;
  }
}

export function eventAt(value: unknown, now = new Date()): string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : now.toISOString();
}

export function eventAddresses(event: ResendEvent, fallback: string): string[] {
  const raw = Array.isArray(event.data?.to) ? event.data.to : [];
  const addresses = raw.flatMap((item): string[] => {
    if (typeof item === 'string') return [item];
    if (item && typeof item === 'object' && typeof (item as { email?: unknown }).email === 'string') {
      return [(item as { email: string }).email];
    }
    return [];
  });
  const values = (addresses.length ? addresses : [fallback])
    .map((address) => address.trim().toLowerCase())
    .filter((address) => address.length >= 3 && address.length <= 254
      && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(address))
    .slice(0, 20);
  return [...new Set(values)];
}

export function suppressionDetail(event: ResendEvent, status: DeliveryStatus): string {
  if (status === 'complained') return 'The recipient marked the email as spam.';
  const bounce = event.data?.bounce;
  const parts = [bounce?.message, bounce?.subType ?? bounce?.type]
    .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
    .map((part) => part.trim());
  return (parts.join(' · ') || 'The receiving server rejected the message.').slice(0, 480);
}
