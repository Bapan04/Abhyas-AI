import { createSessionSchema } from "@/shared/schemas";
import { ensureCandidateId, getCandidateId } from "@/server/http/candidate";
import { json, readJson, route } from "@/server/http/handler";
import { enforceRateLimit } from "@/server/http/rateLimit";
import { createSession, listSessions } from "@/server/services/sessionService";

/** List this candidate's interviews, newest first. */
export const GET = route(async () => {
  return json({ sessions: await listSessions(await getCandidateId()) });
});

/** Create an interview: selects questions and stores them in order. */
export const POST = route(async (request) => {
  const input = createSessionSchema.parse(await readJson(request));
  const candidateId = await ensureCandidateId();
  enforceRateLimit("create-session", candidateId, 20, 10 * 60_000);

  const { session, created } = await createSession(candidateId, input);
  return json({ session }, { status: created ? 201 : 200 });
});
