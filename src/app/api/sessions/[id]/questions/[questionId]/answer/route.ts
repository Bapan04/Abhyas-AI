import { saveAnswerSchema } from "@/shared/schemas";
import { getCandidateId } from "@/server/http/candidate";
import { json, readJson, route } from "@/server/http/handler";
import { parseId, type QuestionParams } from "@/server/http/params";
import { saveAnswer } from "@/server/services/sessionService";

/**
 * Save the transcript for a question. PUT because it is an upsert: sending
 * the same answer twice (double click, retry after a timeout) is harmless.
 */
export const PUT = route(async (request, { params }: QuestionParams) => {
  const { id, questionId } = await params;
  const input = saveAnswerSchema.parse(await readJson(request));
  const session = await saveAnswer(await getCandidateId(), parseId(id), parseId(questionId, "Question"), input);
  return json({ session });
});
