import { describe, expect, it, vi } from "vitest";
import { enforceRateLimit, resetRateLimitsForTests } from "@/server/http/rateLimit";
import { AppError } from "@/server/http/errors";
import { HttpStatusError, isTransientHttpError, mapWithConcurrency, withRetry } from "@/server/lib/retry";

const noWait = async () => {};

describe("withRetry", () => {
  it("retries transient failures and then succeeds", async () => {
    const operation = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new HttpStatusError(503, ""))
      .mockRejectedValueOnce(new HttpStatusError(429, ""))
      .mockResolvedValue("ok");
    await expect(withRetry(operation, { retries: 2, isRetriable: isTransientHttpError, wait: noWait })).resolves.toBe("ok");
    expect(operation).toHaveBeenCalledTimes(3);
  });

  it("does not retry a permanent failure", async () => {
    const operation = vi.fn<() => Promise<string>>().mockRejectedValue(new HttpStatusError(401, ""));
    await expect(withRetry(operation, { retries: 3, isRetriable: isTransientHttpError, wait: noWait })).rejects.toThrow();
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it("gives up after the configured number of retries", async () => {
    const operation = vi.fn<() => Promise<string>>().mockRejectedValue(new HttpStatusError(500, ""));
    await expect(withRetry(operation, { retries: 2, isRetriable: isTransientHttpError, wait: noWait })).rejects.toThrow();
    expect(operation).toHaveBeenCalledTimes(3);
  });

  it("treats timeouts as transient", () => {
    const timeout = new Error("timed out");
    timeout.name = "TimeoutError";
    expect(isTransientHttpError(timeout)).toBe(true);
    expect(isTransientHttpError(new HttpStatusError(400, ""))).toBe(false);
  });
});

describe("mapWithConcurrency", () => {
  it("keeps order and never exceeds the limit", async () => {
    let active = 0;
    let peak = 0;
    const result = await mapWithConcurrency([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return n * 2;
    });
    expect(result).toEqual([2, 4, 6, 8, 10, 12, 14]);
    expect(peak).toBeLessThanOrEqual(3);
  });
});

describe("rate limiter", () => {
  it("blocks after the limit and recovers when the window passes", () => {
    resetRateLimitsForTests();
    const start = 1_000_000;
    enforceRateLimit("t", "a", 2, 1000, start);
    enforceRateLimit("t", "a", 2, 1000, start + 1);
    expect(() => enforceRateLimit("t", "a", 2, 1000, start + 2)).toThrow(AppError);
    // A different subject is unaffected.
    expect(() => enforceRateLimit("t", "b", 2, 1000, start + 2)).not.toThrow();
    // The next window is open again.
    expect(() => enforceRateLimit("t", "a", 2, 1000, start + 1001)).not.toThrow();
  });
});
