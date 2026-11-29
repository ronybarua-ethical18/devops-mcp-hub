// A small in-memory rate limiter: at most `limit` calls per key in each fixed time window.
// The MCP registry keys it by org and tool name; it lives in one process until a shared store replaces it.

export interface RateLimitOptions {
  /** Calls allowed per key in one window. */
  limit: number;
  windowMs: number;
  /** Test hook for the clock. */
  now?: () => number;
  /**
   * Past this many keys, ended windows are swept. A soft bound: windows still running are kept,
   * so the map can grow past it while many keys are active at once.
   */
  maxKeys?: number;
}

/** null means the call may go ahead. */
export type RateLimitDecision = { retryAfterSeconds: number } | null;

export interface RateLimiter {
  take(key: string): RateLimitDecision | Promise<RateLimitDecision>;
}

export interface MemoryRateLimiter extends RateLimiter {
  take(key: string): RateLimitDecision;
  /** Keys currently tracked; for tests. */
  size(): number;
}

interface Window {
  start: number;
  count: number;
}

export function createRateLimiter(options: RateLimitOptions): MemoryRateLimiter {
  const { limit, windowMs, now = Date.now, maxKeys = 10_000 } = options;
  if (!Number.isInteger(limit) || limit < 1) throw new Error("limit must be a whole number >= 1");
  if (!Number.isFinite(windowMs) || windowMs <= 0) throw new Error("windowMs must be > 0");

  const windows = new Map<string, Window>();

  function sweep(at: number): void {
    for (const [key, window] of windows) {
      if (at - window.start >= windowMs) windows.delete(key);
    }
  }

  return {
    take(key) {
      const at = now();
      let window = windows.get(key);
      if (window === undefined || at - window.start >= windowMs) {
        if (window === undefined && windows.size >= maxKeys) sweep(at);
        window = { start: at, count: 0 };
        windows.set(key, window);
      }
      if (window.count >= limit) {
        const waitMs = window.start + windowMs - at;
        return { retryAfterSeconds: Math.max(1, Math.ceil(waitMs / 1000)) };
      }
      window.count += 1;
      return null;
    },
    size: () => windows.size,
  };
}
