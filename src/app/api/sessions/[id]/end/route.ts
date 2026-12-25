import { getCandidateId } from "@/server/http/candidate";
import { json, route } from "@/server/http/handler";
import { parseId, type SessionParams } from "@/server/http/params";
import { endSession } from "@/server/services/sessionService";

/** End the interview, early or not. Saved answers are kept. Idempotent. */
export const POST = route(async (_request, { params }: SessionParams) => {
  const id = parseId((await params).id);
  return json({ session: await endSession(await getCandidateId(), id) });
});
