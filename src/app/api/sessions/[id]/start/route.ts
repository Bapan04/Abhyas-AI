import { getCandidateId } from "@/server/http/candidate";
import { json, route } from "@/server/http/handler";
import { parseId, type SessionParams } from "@/server/http/params";
import { startSession } from "@/server/services/sessionService";

/** Begin (or resume) the interview. Idempotent. */
export const POST = route(async (_request, { params }: SessionParams) => {
  const id = parseId((await params).id);
  return json({ session: await startSession(await getCandidateId(), id) });
});
