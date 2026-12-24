import { after } from "next/server";
import { getCandidateId } from "@/server/http/candidate";
import { json, route } from "@/server/http/handler";
import { parseId, type SessionParams } from "@/server/http/params";
import { enforceRateLimit } from "@/server/http/rateLimit";
import { requestEvaluation } from "@/server/services/evaluationService";

/** Evaluation can take a while on a long interview. */
export const maxDuration = 300;

/**
 * Start (or resume) the evaluation. Responds immediately with 202 and does
 * the work after the response; the client polls the report endpoint.
 * Calling it while a run is active, or after it finished, is a no-op.
 */
export const POST = route(async (_request, { params }: SessionParams) => {
  const id = parseId((await params).id);
  const candidateId = await getCandidateId();
  enforceRateLimit("evaluate", candidateId ?? "anonymous", 30, 10 * 60_000);

  const { outcome, run } = requestEvaluation(candidateId, id);
  if (run) after(run);
  return json({ outcome }, { status: outcome === "already_done" ? 200 : 202 });
});
