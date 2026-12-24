import { tooManyRequests } from "./errors";

/**
 * Fixed-window, in-memory rate limiter for the routes that spend money on a
 * provider (speech and evaluation). It protects a public demo from being
 * used as a free proxy. State is per process, which is right for a single
 * instance; a shared store would replace this map when scaling out.
 */

interface Window {
  count: number;
  resetAt: number;
}

const globalForLimiter = globalThis as unknown as { __rateWindows?: Map<string, Window> };
const windows = (globalForLimiter.__rateWindows ??= new Map<string, Window>());

export function enforceRateLimit(
  bucket: string,
  subject: string,
  limit: number,
  windowMs: number,
  now = Date.now(),
): void {
  const key = `${bucket}:${subject}`;
  const current = windows.get(key);

  if (!current || current.resetAt <= now) {
    // Opportunistic cleanup so the map cannot grow without bound.
    if (windows.size > 5_000) {
      for (const [k, w] of windows) if (w.resetAt <= now) windows.delete(k);
    }
    windows.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }
  if (current.count >= limit) {
    throw tooManyRequests(Math.max(1, Math.ceil((current.resetAt - now) / 1000)));
  }
  current.count += 1;
}

export function resetRateLimitsForTests(): void {
  windows.clear();
}
