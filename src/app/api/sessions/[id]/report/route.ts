import { getCandidateId } from "@/server/http/candidate";
import { json, route } from "@/server/http/handler";
import { parseId, type SessionParams } from "@/server/http/params";
import { getReport } from "@/server/services/evaluationService";

/** The report, or the evaluation progress while it is being produced. */
export const GET = route(async (_request, { params }: SessionParams) => {
  const id = parseId((await params).id);
  return json(await getReport(await getCandidateId(), id));
});
