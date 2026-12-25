import { after } from "next/server";
import { getCandidateId } from "@/server/http/candidate";
import { json, route } from "@/server/http/handler";
import { parseId, type SessionParams } from "@/server/http/params";
import { enforceRateLimit } from "@/server/http/rateLimit";
import { requestEvaluation } from "@/server/services/evaluationService";

// No per-route `maxDuration` here, on purpose. Vercel packages routes with a
// different function setting as a separate function, and each function has its
// own filesystem. When the embedded database is in use (no DATABASE_URL), this
// route then could not see the session the other routes had saved, and the
// report never started. Every API route keeps the same function settings.

/**
 * Start (or resume) the evaluation. Responds immediately with 202 and does
 * the work after the response; the client polls the report endpoint.
 * Calling it while a run is active, or after it finished, is a no-op.
 */
export const POST = route(async (_request, { params }: SessionParams) => {
  const id = parseId((await params).id);
  const candidateId = await getCandidateId();
  enforceRateLimit("evaluate", candidateId ?? "anonymous", 30, 10 * 60_000);

  const { outcome, run } = await requestEvaluation(candidateId, id);
  if (run) after(run);
  return json({ outcome }, { status: outcome === "already_done" ? 200 : 202 });
});
