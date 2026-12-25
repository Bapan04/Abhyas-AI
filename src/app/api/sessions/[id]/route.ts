import { getCandidateId } from "@/server/http/candidate";
import { json, route } from "@/server/http/handler";
import { parseId, type SessionParams } from "@/server/http/params";
import { getSession } from "@/server/services/sessionService";

/** One interview with its ordered questions, saved answers and progress. */
export const GET = route(async (_request, { params }: SessionParams) => {
  const id = parseId((await params).id);
  return json({ session: await getSession(await getCandidateId(), id) });
});
