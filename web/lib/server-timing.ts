export interface TimingSpan {
  name: string;
  ms: number;
  description?: string;
}

/**
 * Format phase spans as an HTTP Server-Timing header value
 * (for example `book;dur=42.5, diary;dur=18`). Names are reduced to safe
 * tokens, durations are rounded and clamped, and descriptions are short.
 */
export function serverTimingHeader(spans: readonly TimingSpan[]): string {
  return spans
    .filter((span) => typeof span.name === 'string' && span.name.trim() && Number.isFinite(span.ms))
    .map((span) => {
      const name = span.name.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || 'span';
      const ms = Math.max(0, Math.round(span.ms * 10) / 10);
      const description = span.description
        ? `;desc="${span.description.replace(/["\\\r\n]/g, ' ').slice(0, 60)}"`
        : '';
      return `${name};dur=${ms}${description}`;
    })
    .join(', ');
}

/**
 * Collect spans for one request. Server Components cannot set response
 * headers in the App Router, so `/book` writes the formatted value to the
 * function log; route handlers can send it as `Server-Timing`.
 */
export function createTiming() {
  const started = new Map<string, number>();
  const spans: TimingSpan[] = [];
  return {
    start(name: string) {
      started.set(name, performance.now());
    },
    end(name: string, description?: string) {
      const at = started.get(name);
      if (at === undefined) return undefined;
      const span = { name, ms: performance.now() - at, description };
      spans.push(span);
      return span;
    },
    spans,
    header() {
      return serverTimingHeader(spans);
    }
  };
}
