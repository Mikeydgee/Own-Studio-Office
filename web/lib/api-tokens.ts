export const API_VERSION = 'v1';
export const API_TOKEN_PATTERN = /^studio_[a-f0-9]{64}$/;
export const API_TOKEN_RATE_LIMIT = 120;
export const API_IP_RATE_LIMIT = 30;

export const API_SCOPES = {
  'bookings:read': {
    label: 'Read bookings',
    detail: 'List upcoming bookings and read one booking.'
  },
  'bookings:reconcile': {
    label: 'Reconcile bookings',
    detail: 'Page and read current bookings after a webhook or a missed event.'
  },
  'webhooks:read': {
    label: 'Read webhook deliveries',
    detail: 'Read delivery status and retry history for your own webhook endpoints.'
  },
  'bookings:create': {
    label: 'Create bookings',
    detail: 'Create a confirmed booking through the API.'
  },
  'bookings:cancel': {
    label: 'Cancel bookings',
    detail: 'Cancel a booking through the API.'
  },
  'bookings:reschedule': {
    label: 'Request reschedules',
    detail: 'Ask to move a booking to another offered time.'
  },
  'services:read': {
    label: 'Read services',
    detail: 'List the services this token may book.'
  },
  'availability:read': {
    label: 'Read availability',
    detail: 'List open consultation and site-visit slots.'
  },
  'events:write': {
    label: 'Send events',
    detail: 'Push typed events into the Desk and fan them out to subscribed webhooks.'
  },
  'events:read': {
    label: 'Read received events',
    detail: 'List and read the events pushed through the API, with their webhook deliveries.'
  },
  'deliveries:redeliver': {
    label: 'Redeliver webhooks',
    detail: 'Queue one more attempt for an event delivery, keeping the same body and signature.'
  }
} as const;

export type ApiScope = keyof typeof API_SCOPES;
export const API_SCOPE_NAMES = Object.keys(API_SCOPES) as ApiScope[];

export const isApiScope = (value: string): value is ApiScope => Object.hasOwn(API_SCOPES, value);

export const API_ROUTE_SCOPES = {
  list: 'bookings:read',
  read: 'bookings:read',
  reconcileList: 'bookings:reconcile',
  reconcileRead: 'bookings:reconcile',
  webhookDeliveryList: 'webhooks:read',
  webhookDeliveryRead: 'webhooks:read',
  create: 'bookings:create',
  cancel: 'bookings:cancel',
  reschedule: 'bookings:reschedule',
  services: 'services:read',
  availability: 'availability:read',
  events: 'events:write',
  eventsRead: 'events:read',
  deliveryRedeliver: 'deliveries:redeliver'
} as const satisfies Record<string, ApiScope>;

export const hasScope = (scopes: readonly string[], required: ApiScope) => scopes.includes(required);

export interface ApiTokenRow {
  id: string;
  name: string;
  scopes: string[];
  created_at: string;
  last_used_at: string | null;
  expires_at: string;
  revoked_at: string | null;
}

export interface ApiActivityRow {
  id: string;
  token_id: string | null;
  token_name: string | null;
  token_hint: string | null;
  route: string;
  method: string;
  status: number;
  created_at: string;
}

export function bearerToken(request: Request) {
  const header = (request.headers.get('authorization') ?? '').trim();
  const match = /^Bearer[ \t]+(.+)$/i.exec(header);
  return match?.[1]?.trim() || null;
}

export function tokenHint(token: string | null) {
  return token && /^studio_[a-f0-9]{8}/.test(token) ? token.slice(0, 15) : null;
}

export function apiStatusTone(status: number) {
  return status < 300 ? 'done' : status === 429 ? 'attention' : status >= 400 ? 'failed' : 'queued';
}

export function apiStatusLabel(status: number) {
  if (status === 200) return 'OK';
  if (status === 201) return 'Created';
  if (status === 400) return 'Bad request';
  if (status === 401) return 'Unauthorized';
  if (status === 403) return 'Forbidden';
  if (status === 404) return 'Not found';
  if (status === 409) return 'Conflict';
  if (status === 413) return 'Too large';
  if (status === 429) return 'Rate limited';
  if (status === 500) return 'Server error';
  if (status === 503) return 'Unavailable';
  return String(status);
}
