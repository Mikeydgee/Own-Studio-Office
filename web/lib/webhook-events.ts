export const WEBHOOK_PAYLOAD_VERSION = '2026-12-12';
export const WEBHOOK_MAX_ATTEMPTS = 4;
export const WEBHOOK_BACKOFF_SECONDS = [10, 30, 90] as const;
/** Automatic attempts stop at 4. An owner can add one manual attempt at a time, up to this ceiling. */
export const WEBHOOK_MAX_TOTAL_ATTEMPTS = 8;
export const WEBHOOK_SIGNATURE_HEADER = 'x-studio-signature';
export const WEBHOOK_SIGNATURE_V2_HEADER = 'x-studio-signature-v2';
export const WEBHOOK_TIMESTAMP_HEADER = 'x-studio-timestamp';
export const WEBHOOK_EVENT_HEADER = 'x-studio-event';
export const WEBHOOK_DELIVERY_HEADER = 'x-studio-delivery';
export const WEBHOOK_VERSION_HEADER = 'x-studio-webhook-version';
export const WEBHOOK_SECRET_PATTERN = /^[a-f0-9]{64}$/;

export const WEBHOOK_EVENTS = {
  'booking.confirmed': {
    label: 'Booking confirmed',
    detail: 'A pending booking became confirmed.'
  },
  'booking.cancelled': {
    label: 'Booking cancelled',
    detail: 'A booking was cancelled by the studio or the client.'
  },
  'booking.rescheduled': {
    label: 'Booking rescheduled',
    detail: 'The studio accepted a reschedule request and moved the booking.'
  },
  'booking.reschedule_requested': {
    label: 'Reschedule requested',
    detail: 'A client link or an API caller asked for another time.'
  },
  'booking.reschedule_declined': {
    label: 'Reschedule declined',
    detail: 'The studio declined a client reschedule request.'
  },
  'integration.event': {
    label: 'Inbound event',
    detail: 'A tool posted a typed event through the API.'
  }
} as const;

export type WebhookEventName = keyof typeof WEBHOOK_EVENTS;
export const WEBHOOK_EVENT_NAMES = Object.keys(WEBHOOK_EVENTS) as WebhookEventName[];

export const isWebhookEventName = (value: string): value is WebhookEventName =>
  Object.hasOwn(WEBHOOK_EVENTS, value);

/** The synthetic event used by the owner's test fire. Not a subscribable event. */
export const WEBHOOK_TEST_EVENT = 'webhook.test';
export const webhookEventLabel = (name: string) =>
  name === WEBHOOK_TEST_EVENT ? 'Test delivery' : WEBHOOK_EVENTS[name as WebhookEventName]?.label ?? name;

export interface WebhookBooking {
  id: string;
  status: string;
  service: string;
  starts_at: string;
  ends_at: string;
  timezone: string;
  location: string;
  join_details: string | null;
  staff_name: string | null;
  calendar_event_id: string | null;
  cancelled_via: string | null;
  updated_at: string;
}

export interface WebhookReschedule {
  status: string;
  requested_starts_at: string | null;
  previous_starts_at: string | null;
  request_id: string | null;
}

export interface WebhookPayload {
  version: typeof WEBHOOK_PAYLOAD_VERSION;
  id: string;
  event: WebhookEventName;
  occurred_at: string;
  booking: WebhookBooking;
  reschedule: WebhookReschedule | null;
}

export interface WebhookEndpointRow {
  id: string;
  label: string;
  url: string;
  events: string[];
  enabled: boolean;
  created_at: string;
  updated_at: string;
  secret_rotated_at: string;
  last_status: string | null;
  last_response_code: number | null;
  last_attempt_at: string | null;
}

export interface WebhookDeliveryRow {
  delivery_id: string;
  endpoint_id: string;
  endpoint_label: string;
  event_id: string;
  event_name: string;
  status: string;
  attempts: number;
  attempt_limit: number;
  last_response_code: number | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
  delivered_at: string | null;
  replay_of: string | null;
  replayed_at: string | null;
  replay_id: string | null;
}

export interface WebhookAttemptRow {
  attempt_id: string;
  delivery_id: string;
  endpoint_id: string;
  endpoint_label: string;
  event_name: string;
  attempt: number;
  status: string;
  response_code: number | null;
  error: string | null;
  started_at: string;
  finished_at: string | null;
}

export const WEBHOOK_PAYLOAD_EXAMPLE = JSON.stringify({
  version: WEBHOOK_PAYLOAD_VERSION,
  id: '00000000-0000-4000-8000-000000000000',
  event: 'booking.confirmed',
  occurred_at: '2026-12-18T14:00:00.000Z',
  booking: {
    id: '10000000-0000-4000-8000-000000000001',
    status: 'confirmed',
    service: 'Consultation',
    starts_at: '2026-12-18T14:00:00.000Z',
    ends_at: '2026-12-18T15:00:00.000Z',
    timezone: 'Europe/London',
    location: 'Own. Interior Design',
    join_details: null,
    staff_name: null,
    calendar_event_id: null,
    cancelled_via: null,
    updated_at: '2026-12-12T10:00:00.000Z'
  },
  reschedule: null
}, null, 2);

/** The legacy string signed by the sender: the timestamp, a dot and the raw body. */
export const webhookSignatureBase = (timestamp: string, body: string) => `${timestamp}.${body}`;

/**
 * The v2 signed string binds the raw body to the timestamp, event name and
 * delivery id. Newlines keep the parts separate; event names and delivery ids
 * cannot contain a newline.
 */
export const webhookSignatureV2Base = (
  timestamp: string, event: string, delivery: string, body: string
) => `v2\n${timestamp}\n${event}\n${delivery}\n${body}`;

export function webhookHeaders(input: {
  timestamp: string; signature: string; signatureV2: string; event: string; delivery: string;
}) {
  return {
    'content-type': 'application/json',
    'user-agent': 'Own-Studio-Desk-Webhook/1.0',
    [WEBHOOK_EVENT_HEADER]: input.event,
    [WEBHOOK_DELIVERY_HEADER]: input.delivery,
    [WEBHOOK_TIMESTAMP_HEADER]: input.timestamp,
    [WEBHOOK_SIGNATURE_HEADER]: `sha256=${input.signature}`,
    [WEBHOOK_SIGNATURE_V2_HEADER]: `sha256=${input.signatureV2}`,
    [WEBHOOK_VERSION_HEADER]: WEBHOOK_PAYLOAD_VERSION
  };
}

function privateHost(hostname: string) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
  if (host === '::1' || host === '0:0:0:0:0:0:0:1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) return true;
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return false;
  const [a, b] = [Number(match[1]), Number(match[2])];
  return a === 0 || a === 10 || a === 127 ||
    (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168);
}

/** Validate a public HTTPS receiver, or a local HTTP receiver in development. */
export function webhookEndpointProblem(value: string, allowLocal: boolean) {
  const raw = value.trim();
  if (raw.length < 8 || raw.length > 2048) return 'Enter a webhook URL between 8 and 2,048 characters.';
  if (/[\u0000-\u001f\u007f\s]/.test(raw)) return 'The webhook URL cannot contain spaces or control characters.';
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return 'Enter a complete http:// or https:// webhook URL.';
  }
  if (!['http:', 'https:'].includes(url.protocol)) return 'Use an http:// or https:// webhook URL.';
  if (url.username || url.password) return 'Do not put a username or password in the webhook URL.';
  if (url.hash) return 'Remove the fragment from the webhook URL.';
  const local = privateHost(url.hostname);
  if (allowLocal) {
    if (url.protocol === 'http:' && !local) return 'Use HTTPS, or an HTTP localhost receiver in development.';
    return null;
  }
  if (url.protocol !== 'https:') return 'Use an HTTPS webhook URL in production.';
  if (local) return 'Use a public webhook receiver in production.';
  return null;
}

export const webhookAttemptStatus: Record<string, string> = {
  running: 'Sending',
  delivered: 'Delivered',
  failed: 'Failed',
  queued: 'Queued',
  sending: 'Sending',
  skipped: 'Skipped'
};

export const webhookStatusTone = (status: string) =>
  status === 'delivered' ? 'done' : status === 'failed' ? 'failed' : status === 'skipped' ? 'attention' : 'queued';
