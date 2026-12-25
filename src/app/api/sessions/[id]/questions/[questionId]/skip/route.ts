import { getCandidateId } from "@/server/http/candidate";
import { json, route } from "@/server/http/handler";
import { parseId, type QuestionParams } from "@/server/http/params";
import { skipQuestion } from "@/server/services/sessionService";

/** Skip a question. Idempotent: skipping twice is the same as once. */
export const POST = route(async (_request, { params }: QuestionParams) => {
  const { id, questionId } = await params;
  const session = await skipQuestion(await getCandidateId(), parseId(id), parseId(questionId, "Question"));
  return json({ session });
});
