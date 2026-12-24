/**
 * One-line error description for server logs. Deliberately excludes upstream
 * response bodies, request payloads and transcripts, so logs never carry
 * candidate answers or provider data.
 */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const parts = [error.name];
  const code = (error as { code?: unknown }).code;
  if (typeof code === "string") parts.push(`code=${code}`);
  const status = (error as { status?: unknown }).status;
  if (typeof status === "number") parts.push(`status=${status}`);
  parts.push(error.message);
  const cause = (error as { cause?: unknown }).cause;
  if (cause instanceof Error) parts.push(`<- ${describeError(cause)}`);
  return parts.join(" ");
}
