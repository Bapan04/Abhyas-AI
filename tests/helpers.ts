import { randomUUID } from "node:crypto";
import { resetDbForTests } from "@/server/db/client";
import { resetRateLimitsForTests } from "@/server/http/rateLimit";
import type { AnswerEvaluator, AnswerJudgement } from "@/server/providers/llm";
import { createSession, saveAnswer, startSession } from "@/server/services/sessionService";
import type { SessionDTO } from "@/shared/types";

/**
 * Empty database for every test. The embedded Postgres is started once per
 * test file and its tables are emptied in between, which is much faster than
 * starting a new one each time.
 */
export async function resetState(): Promise<void> {
  await resetDbForTests();
  resetRateLimitsForTests();
}

export const CANDIDATE = "11111111-1111-4111-8111-111111111111";
export const OTHER_CANDIDATE = "22222222-2222-4222-8222-222222222222";

export const LONG_ANSWER =
  "Props are passed in by the parent and are read only inside the component, while state is owned and " +
  "updated by the component itself, and changing either one triggers a re-render of that component.";

export async function newSession(overrides: Partial<Parameters<typeof createSession>[1]> = {}): Promise<SessionDTO> {
  const { session } = await createSession(CANDIDATE, {
    clientRequestId: randomUUID(),
    roleId: null,
    topicIds: ["react", "sql"],
    difficulty: null,
    questionCount: 3,
    ...overrides,
  });
  return session;
}

/** A started session with every question answered (which completes it). */
export async function completedSession(transcript = LONG_ANSWER): Promise<SessionDTO> {
  const session = await newSession();
  await startSession(CANDIDATE, session.id);
  let latest = session;
  for (const question of session.questions) {
    latest = await saveAnswer(CANDIDATE, session.id, question.id, {
      transcript: `${transcript} (${question.position})`,
      source: "browser_stt",
      edited: false,
    });
  }
  return latest;
}

export const GOOD_JUDGEMENT: AnswerJudgement = {
  evaluable: true,
  unreliableReason: "",
  confidence: "high",
  scores: { accuracy: 8, depth: 6, relevance: 9, clarity: 7, communication: 7 },
  feedback: "Clear and correct.",
  strengths: ["Accurate"],
  improvements: ["Add an example"],
  missedPoints: [],
};

/** Evaluator double whose behaviour each test scripts. */
export function fakeEvaluator(overrides: Partial<AnswerEvaluator> = {}): AnswerEvaluator & { calls: number } {
  const evaluator = {
    provider: "fake",
    model: "fake-1",
    isHeuristic: false,
    calls: 0,
    async evaluateAnswer() {
      evaluator.calls += 1;
      return GOOD_JUDGEMENT;
    },
    ...overrides,
  };
  return evaluator as AnswerEvaluator & { calls: number };
}
