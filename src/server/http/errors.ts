/**
 * Errors that are safe to return to the client. Services throw these; the
 * route wrapper turns them into the `{ error: { code, message } }` envelope.
 */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly headers?: Record<string, string>,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const badRequest = (message: string, code = "bad_request") => new AppError(400, code, message);
export const notFound = (what = "Session") => new AppError(404, "not_found", `${what} not found.`);
export const conflict = (message: string, code = "conflict") => new AppError(409, code, message);
export const tooManyRequests = (retryAfterSeconds: number) =>
  new AppError(429, "rate_limited", "Too many requests. Please wait a moment and try again.", {
    "Retry-After": String(retryAfterSeconds),
  });
export const serviceUnavailable = (message: string, code = "service_unavailable") =>
  new AppError(503, code, message);
