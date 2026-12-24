/** Small reliability helpers shared by the provider adapters. */

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface RetryOptions {
  /** Additional attempts after the first one. */
  retries: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  isRetriable: (error: unknown) => boolean;
  /** Injected in tests to avoid real waiting. */
  wait?: (ms: number) => Promise<void>;
}

/** Exponential backoff with full jitter. Non-retriable errors fail at once. */
export async function withRetry<T>(operation: (attempt: number) => Promise<T>, options: RetryOptions): Promise<T> {
  const { retries, baseDelayMs = 500, maxDelayMs = 8_000, isRetriable, wait = sleep } = options;
  let lastError: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await operation(attempt);
    } catch (error) {
      lastError = error;
      if (attempt === retries || !isRetriable(error)) break;
      const ceiling = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
      await wait(Math.random() * ceiling);
    }
  }
  throw lastError;
}

export class HttpStatusError extends Error {
  constructor(
    readonly status: number,
    readonly bodySnippet: string,
  ) {
    super(`Upstream responded with HTTP ${status}`);
    this.name = "HttpStatusError";
  }
}

/** Timeouts, dropped connections, 408/429 and 5xx are worth another try. */
export function isTransientHttpError(error: unknown): boolean {
  if (error instanceof HttpStatusError) {
    return error.status === 408 || error.status === 429 || error.status >= 500;
  }
  if (error instanceof Error) {
    return error.name === "TimeoutError" || error.name === "AbortError" || error.name === "TypeError";
  }
  return false;
}

/** fetch that always has a deadline and turns non-2xx into a typed error. */
export async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new HttpStatusError(response.status, body.slice(0, 300));
  }
  return response;
}

/** Run tasks with a concurrency cap, preserving input order in the result. */
export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index] as T, index);
    }
  });
  await Promise.all(runners);
  return results;
}
