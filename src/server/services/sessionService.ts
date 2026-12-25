import type { CreateSessionInput, SaveAnswerInput } from "@/shared/schemas";
import type {
  AnswerDTO,
  SessionDTO,
  SessionListItemDTO,
  SessionQuestionDTO,
} from "@/shared/types";
import { badRequest, conflict, notFound } from "../http/errors";
import { getQuestionProvider, type QuestionProvider } from "../providers/questions";
import * as repo from "../repositories/sessionRepository";
import type { AnswerRecord, QuestionRecord, SessionRecord } from "../repositories/sessionRepository";

/**
 * Session lifecycle rules.
 *
 *   created -> in_progress -> completed -> evaluating -> evaluated
 *
 * Every operation here is idempotent: repeating a request that already
 * succeeded returns the current state instead of failing or duplicating.
 */

// ---- Mapping ---------------------------------------------------------------

export function toAnswerDTO(answer: AnswerRecord | null): AnswerDTO | null {
  if (!answer) return null;
  return {
    transcript: answer.transcript,
    source: answer.source,
    edited: answer.edited,
    durationMs: answer.durationMs,
    revision: answer.revision,
    updatedAt: answer.updatedAt,
  };
}

/** Note what is left out: `expectedPoints` (the answer key) never leaves the server here. */
function toQuestionDTO(question: QuestionRecord): SessionQuestionDTO {
  return {
    id: question.id,
    position: question.position,
    text: question.text,
    category: question.category,
    topic: question.topic,
    difficulty: question.difficulty,
    kind: question.kind,
    status: question.status,
    answer: toAnswerDTO(question.answer),
  };
}

export function toSessionDTO(session: SessionRecord, questions: QuestionRecord[]): SessionDTO {
  const answered = questions.filter((q) => q.status === "answered").length;
  const skipped = questions.filter((q) => q.status === "skipped").length;
  return {
    id: session.id,
    role: session.role,
    topics: session.topics,
    difficulty: session.difficulty,
    questionCount: session.questionCount,
    questionSource: session.questionSource,
    status: session.status,
    endReason: session.endReason,
    createdAt: session.createdAt,
    startedAt: session.startedAt,
    endedAt: session.endedAt,
    questions: questions.map(toQuestionDTO),
    progress: {
      total: questions.length,
      answered,
      skipped,
      pending: questions.length - answered - skipped,
    },
    ...(session.notice ? { notice: session.notice } : {}),
  };
}

// ---- Access ----------------------------------------------------------------

/**
 * Loads a session only if it belongs to this candidate. A session owned by
 * someone else is reported as "not found" so its existence is not revealed.
 */
function assertOwned(session: SessionRecord | null, candidateId: string | null): SessionRecord {
  if (!session || !candidateId || session.candidateId !== candidateId) {
    throw notFound("Session");
  }
  return session;
}

export async function requireOwnedSession(candidateId: string | null, sessionId: string): Promise<SessionRecord> {
  return assertOwned(await repo.findSessionById(sessionId), candidateId);
}

/** The session and its questions, read side by side to save a round trip. */
async function loadDTO(sessionId: string, candidateId?: string | null): Promise<SessionDTO> {
  const [session, questions] = await Promise.all([repo.findSessionById(sessionId), repo.listQuestions(sessionId)]);
  if (!session) throw notFound("Session");
  if (candidateId !== undefined) assertOwned(session, candidateId);
  return toSessionDTO(session, questions);
}

// ---- Use cases -------------------------------------------------------------

export async function createSession(
  candidateId: string,
  input: CreateSessionInput,
  provider: QuestionProvider = getQuestionProvider(),
): Promise<{ session: SessionDTO; created: boolean }> {
  // Idempotency: a retried create with the same key returns the first result.
  const existing = await repo.findSessionByClientRequestId(input.clientRequestId);
  if (existing) {
    if (existing.candidateId !== candidateId) throw conflict("This request id has already been used.");
    return { session: await loadDTO(existing.id), created: false };
  }

  const catalog = await provider.getCatalog();
  const knownTopics = new Map(catalog.topics.map((topic) => [topic.id, topic]));
  const unknown = input.topicIds.filter((id) => !knownTopics.has(id));
  if (unknown.length > 0) throw badRequest(`Unknown topic: ${unknown.join(", ")}`, "unknown_topic");

  const role = input.roleId ? catalog.roles.find((r) => r.id === input.roleId) : undefined;
  if (input.roleId && !role) throw badRequest("Unknown role.", "unknown_role");

  const { questions, notice } = await provider.selectQuestions({
    topicIds: input.topicIds,
    difficulty: input.difficulty ?? null,
    count: input.questionCount,
  });
  if (questions.length === 0) {
    throw badRequest("No questions are available for this selection. Try other topics.", "no_questions");
  }

  try {
    const sessionId = await repo.insertSessionWithQuestions({
      candidateId,
      clientRequestId: input.clientRequestId,
      role: role?.label ?? null,
      topics: input.topicIds.map((id) => knownTopics.get(id)?.label ?? id),
      difficulty: input.difficulty ?? null,
      questionSource: provider.name,
      notice,
      questions: questions.map((q) => ({
        sourceQuestionId: q.id,
        text: q.text,
        category: q.category,
        topic: knownTopics.get(q.topic)?.label ?? q.topic,
        difficulty: q.difficulty,
        kind: q.kind,
        expectedPoints: q.expectedPoints,
      })),
    });
    return { session: await loadDTO(sessionId), created: true };
  } catch (error) {
    // Two identical requests raced: the unique key rejected the second one.
    const raced = await repo.findSessionByClientRequestId(input.clientRequestId);
    if (raced && raced.candidateId === candidateId) return { session: await loadDTO(raced.id), created: false };
    throw error;
  }
}

export async function listSessions(candidateId: string | null): Promise<SessionListItemDTO[]> {
  if (!candidateId) return [];
  return (await repo.listSessionsForCandidate(candidateId)).map(({ session, answered, overallScore }) => ({
    id: session.id,
    role: session.role,
    topics: session.topics,
    difficulty: session.difficulty,
    questionCount: session.questionCount,
    status: session.status,
    createdAt: session.createdAt,
    endedAt: session.endedAt,
    answered,
    overallScore,
  }));
}

export async function getSession(candidateId: string | null, sessionId: string): Promise<SessionDTO> {
  return loadDTO(sessionId, candidateId);
}

export async function startSession(candidateId: string | null, sessionId: string): Promise<SessionDTO> {
  const session = await requireOwnedSession(candidateId, sessionId);
  if (session.status === "created") {
    await repo.transitionSession(sessionId, ["created"], "in_progress", { startedAt: new Date().toISOString() });
  } else if (session.status !== "in_progress") {
    throw conflict("This interview has already ended.", "session_ended");
  }
  await repo.markNextQuestionAsked(sessionId);
  return loadDTO(sessionId);
}

/** Closes the session once no question is pending. Safe to call repeatedly. */
async function completeIfFinished(sessionId: string): Promise<void> {
  if (await repo.markNextQuestionAsked(sessionId)) return;
  await repo.transitionSession(sessionId, ["in_progress"], "completed", {
    endedAt: new Date().toISOString(),
    endReason: "finished",
  });
}

function requireActiveSession(session: SessionRecord): void {
  if (session.status === "created") {
    throw conflict("Start the interview before answering.", "session_not_started");
  }
  if (session.status !== "in_progress") {
    throw conflict("This interview has already ended, so answers can no longer be changed.", "session_ended");
  }
}

export async function saveAnswer(
  candidateId: string | null,
  sessionId: string,
  questionId: string,
  input: SaveAnswerInput,
): Promise<SessionDTO> {
  const [session, question] = await Promise.all([
    requireOwnedSession(candidateId, sessionId),
    repo.findQuestion(sessionId, questionId),
  ]);
  if (!question) throw notFound("Question");

  // A retry of a save that already landed (and may have closed the session)
  // must succeed: the candidate's client is only asking "did it save?".
  const alreadySaved = question.status === "answered" && question.answer?.transcript === input.transcript;
  if (!alreadySaved) {
    requireActiveSession(session);
    await repo.upsertAnswer({
      questionId,
      transcript: input.transcript,
      source: input.source,
      edited: input.edited,
      durationMs: input.durationMs ?? null,
    });
    await completeIfFinished(sessionId);
  }
  return loadDTO(sessionId);
}

export async function skipQuestion(
  candidateId: string | null,
  sessionId: string,
  questionId: string,
): Promise<SessionDTO> {
  const [session, question] = await Promise.all([
    requireOwnedSession(candidateId, sessionId),
    repo.findQuestion(sessionId, questionId),
  ]);
  if (!question) throw notFound("Question");

  if (question.status === "pending") {
    requireActiveSession(session);
    await repo.markQuestionSkipped(questionId);
    await completeIfFinished(sessionId);
  } else if (question.status === "answered") {
    throw conflict("This question has already been answered.", "already_answered");
  }
  return loadDTO(sessionId);
}

export async function endSession(candidateId: string | null, sessionId: string): Promise<SessionDTO> {
  const session = await requireOwnedSession(candidateId, sessionId);
  if (session.status === "created" || session.status === "in_progress") {
    const pending = await repo.countPendingQuestions(sessionId);
    await repo.transitionSession(sessionId, ["created", "in_progress"], "completed", {
      endedAt: new Date().toISOString(),
      endReason: pending > 0 ? "ended_early" : "finished",
    });
  }
  return loadDTO(sessionId);
}
