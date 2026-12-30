// Contract and pure helpers for privacy-safe first-party web measurement.
// Only fixed event names, coarse route classes, bucketed vitals and a coarse
// device class are accepted. Raw paths, query strings, referrers, tokens, IPs
// and user agents are never part of a payload and never stored.

export const WEB_EVENTS = [
  'page_view', 'booking_form_start', 'booking_request_success',
  'booking_request_error', 'booking_linkage_failed',
  'web_vital_lcp', 'web_vital_cls', 'web_vital_inp'
] as const;
export type WebEventName = (typeof WEB_EVENTS)[number];

export const WEB_ROUTE_CLASSES = ['book', 'answers', 'privacy', 'sign_in', 'home', 'other'] as const;
export type WebRouteClass = (typeof WEB_ROUTE_CLASSES)[number];

export const WEB_VITAL_EVENTS = ['web_vital_lcp', 'web_vital_cls', 'web_vital_inp'] as const;
export const WEB_BUCKETS = ['good', 'ok', 'poor'] as const;
export type WebBucket = (typeof WEB_BUCKETS)[number];
export const WEB_DEVICE_CLASSES = ['phone', 'tablet', 'desktop', 'unknown'] as const;
export type WebDeviceClass = (typeof WEB_DEVICE_CLASSES)[number];

export const WEB_EVENT_MAX_BYTES = 2048;

export interface WebEventInput {
  event: WebEventName;
  routeClass: WebRouteClass;
  durationMs: number | null;
  valueBucket: WebBucket | null;
  deviceClass: WebDeviceClass | null;
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; reason: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Accepts only the explicit allowlisted fields. Anything else in the body is ignored. */
export function parseWebEventPayload(raw: unknown): ParseResult<WebEventInput> {
  if (!isRecord(raw)) return { ok: false, reason: 'not_object' };
  const event = raw.event;
  if (typeof event !== 'string' || !(WEB_EVENTS as readonly string[]).includes(event)) {
    return { ok: false, reason: 'event' };
  }
  const routeClass = raw.route_class;
  if (typeof routeClass !== 'string' || !(WEB_ROUTE_CLASSES as readonly string[]).includes(routeClass)) {
    return { ok: false, reason: 'route_class' };
  }
  const duration = raw.duration_ms;
  let durationMs: number | null = null;
  if (duration !== undefined && duration !== null) {
    if (typeof duration !== 'number' || !Number.isInteger(duration) || duration < 0 || duration > 600_000) {
      return { ok: false, reason: 'duration_ms' };
    }
    durationMs = duration;
  }
  const bucket = raw.value_bucket;
  let valueBucket: WebBucket | null = null;
  if (bucket !== undefined && bucket !== null) {
    if (typeof bucket !== 'string' || !(WEB_BUCKETS as readonly string[]).includes(bucket)) {
      return { ok: false, reason: 'value_bucket' };
    }
    valueBucket = bucket as WebBucket;
  }
  const device = raw.device_class;
  let deviceClass: WebDeviceClass | null = null;
  if (device !== undefined && device !== null) {
    if (typeof device !== 'string' || !(WEB_DEVICE_CLASSES as readonly string[]).includes(device)) {
      return { ok: false, reason: 'device_class' };
    }
    deviceClass = device as WebDeviceClass;
  }
  // Vitals must carry their bucket; CLS has no millisecond value.
  if ((WEB_VITAL_EVENTS as readonly string[]).includes(event) && !valueBucket) {
    return { ok: false, reason: 'vital_bucket' };
  }
  return {
    ok: true,
    value: { event: event as WebEventName, routeClass: routeClass as WebRouteClass, durationMs, valueBucket, deviceClass }
  };
}

/** Core Web Vitals thresholds: LCP ms, INP ms, CLS ratio. */
export function bucketForVital(event: 'web_vital_lcp' | 'web_vital_inp' | 'web_vital_cls', value: number): WebBucket {
  if (!Number.isFinite(value) || value < 0) return 'poor';
  if (event === 'web_vital_lcp') return value <= 2500 ? 'good' : value <= 4000 ? 'ok' : 'poor';
  if (event === 'web_vital_inp') return value <= 200 ? 'good' : value <= 500 ? 'ok' : 'poor';
  return value <= 0.1 ? 'good' : value <= 0.25 ? 'ok' : 'poor';
}

export function deviceClassFromWidth(width: number): WebDeviceClass {
  if (!Number.isFinite(width) || width <= 0) return 'unknown';
  if (width <= 600) return 'phone';
  if (width <= 1024) return 'tablet';
  return 'desktop';
}

/**
 * Same-origin rule for the beacon. Browsers send Origin on same-origin POSTs;
 * a same-origin Sec-Fetch-Site is accepted as a fallback. Anything else is
 * rejected, so a third-party page cannot write events.
 */
export function webEventOriginAllowed(origin: string | null | undefined, host: string | null | undefined, secFetchSite?: string | null) {
  const expected = (host ?? '').split(',')[0]?.trim().toLowerCase();
  if (!expected) return false;
  if (origin) {
    try {
      const url = new URL(origin);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
      return url.host.toLowerCase() === expected;
    } catch {
      return false;
    }
  }
  return (secFetchSite ?? '').toLowerCase() === 'same-origin';
}

type RpcClient = {
  rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
};

/** Record one event through the service-only RPC. Never throws. */
export async function recordWebEvent(db: RpcClient, input: WebEventInput): Promise<boolean> {
  try {
    const { data, error } = await db.rpc('studio_web_event_record', {
      p_event: input.event,
      p_route_class: input.routeClass,
      p_duration_ms: input.durationMs,
      p_value_bucket: input.valueBucket,
      p_device_class: input.deviceClass
    });
    return !error && data !== false;
  } catch {
    return false;
  }
}

/** Record a server-side funnel event (booking success or error). Never throws. */
export async function recordFunnelEvent(db: RpcClient, event: WebEventName, routeClass: WebRouteClass): Promise<boolean> {
  return recordWebEvent(db, { event, routeClass, durationMs: null, valueBucket: null, deviceClass: null });
}

export interface VitalSummary {
  event: string;
  samples: number;
  p75Ms: number | null;
  good: number;
  ok: number;
  poor: number;
}

export interface MeasurementSummary {
  days: number;
  total: number;
  latestAt: string | null;
  events: Record<string, number>;
  routeClasses: Record<string, number>;
  vitals: VitalSummary[];
}

function countRecord(value: unknown): Record<string, number> {
  if (!isRecord(value)) return {};
  const result: Record<string, number> = {};
  for (const [key, count] of Object.entries(value)) {
    if ((WEB_EVENTS.includes(key as WebEventName) || WEB_ROUTE_CLASSES.includes(key as WebRouteClass))
      && typeof count === 'number' && Number.isFinite(count) && count >= 0) {
      result[key] = count;
    }
  }
  return result;
}

/** Validate the JSON returned by studio_web_measurement_summary. */
export function parseMeasurementSummary(raw: unknown): MeasurementSummary | null {
  if (!isRecord(raw) || raw.error) return null;
  const days = typeof raw.days === 'number' && Number.isFinite(raw.days) ? raw.days : null;
  const total = typeof raw.total === 'number' && Number.isFinite(raw.total) && raw.total >= 0 ? raw.total : null;
  if (days === null || total === null) return null;
  type RawVital = { event?: unknown; samples?: unknown; p75Ms?: unknown; good?: unknown; ok?: unknown; poor?: unknown };
  const vitals: VitalSummary[] = Array.isArray(raw.vitals)
    ? (raw.vitals as RawVital[]).flatMap((row) => {
      if (!isRecord(row) || typeof row.event !== 'string' || !(WEB_VITAL_EVENTS as readonly string[]).includes(row.event)) return [];
      const n = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
      return [{
        event: row.event, samples: n(row.samples),
        p75Ms: typeof row.p75Ms === 'number' && Number.isFinite(row.p75Ms) ? Math.round(row.p75Ms) : null,
        good: n(row.good), ok: n(row.ok), poor: n(row.poor)
      }];
    })
    : [];
  return {
    days, total,
    latestAt: typeof raw.latestAt === 'string' ? raw.latestAt : null,
    events: countRecord(raw.events),
    routeClasses: countRecord(raw.routeClasses),
    vitals
  };
}

export interface FunnelFigures {
  pageViews: number;
  formStarts: number;
  successes: number;
  errors: number;
  linkageFailures: number;
  conversionPercent: number | null;
  startRatePercent: number | null;
}

export function funnelFigures(summary: MeasurementSummary): FunnelFigures {
  const count = (event: WebEventName) => summary.events[event] ?? 0;
  const pageViews = count('page_view');
  const formStarts = count('booking_form_start');
  const successes = count('booking_request_success');
  const errors = count('booking_request_error');
  const linkageFailures = count('booking_linkage_failed');
  const percent = (part: number, whole: number) => whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;
  return {
    pageViews, formStarts, successes, errors, linkageFailures,
    conversionPercent: percent(successes, pageViews),
    startRatePercent: percent(formStarts, pageViews)
  };
}
