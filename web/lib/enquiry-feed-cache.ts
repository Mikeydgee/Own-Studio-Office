export const ENQUIRY_FEED_LIMITS = {
  /** The website enquiry bridge is an optional source. Do not hold a page for long. */
  connectTimeoutMs: 500,
  queryTimeoutMs: 1_000,
  statementTimeoutMs: 800,
  /** A good answer is reused briefly by later page renders. */
  cacheTtlMs: 30_000,
  /** If the bridge fails, a recent answer may stand in for it. */
  staleMs: 10 * 60_000
} as const;

export interface FeedCache<T> {
  /** Return a fresh or cached value. Concurrent callers share one load. */
  read(loader: () => Promise<T>): Promise<T>;
  /** Last successful value, or null. */
  peek(): T | null;
  clear(): void;
}

/**
 * PERF-03: keep a short-lived value for an optional external feed. One load
 * runs at a time, and a recent value can cover a failed refresh.
 */
export function createFeedCache<T>(options: {
  ttlMs: number;
  staleMs: number;
  now?: () => number;
}): FeedCache<T> {
  const now = options.now ?? Date.now;
  let entry: { value: T; at: number } | null = null;
  let inflight: Promise<T> | null = null;
  return {
    async read(loader) {
      const at = now();
      if (entry && at - entry.at < options.ttlMs) return entry.value;
      if (inflight) return inflight;
      const load = (async () => {
        try {
          const value = await loader();
          entry = { value, at: now() };
          return value;
        } catch (error) {
          if (entry && now() - entry.at < options.staleMs) return entry.value;
          throw error;
        } finally {
          inflight = null;
        }
      })();
      inflight = load;
      return load;
    },
    peek() {
      return entry?.value ?? null;
    },
    clear() {
      entry = null;
      inflight = null;
    }
  };
}
