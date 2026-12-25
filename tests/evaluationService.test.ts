import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/server/db/client";
import { EvaluatorError, type AnswerEvaluator } from "@/server/providers/llm";
import { HeuristicEvaluator } from "@/server/providers/llm/heuristicEvaluator";
import * as repo from "@/server/repositories/sessionRepository";
import { getReport, requestEvaluation, runEvaluation } from "@/server/services/evaluationService";
import { endSession, saveAnswer, skipQuestion, startSession } from "@/server/services/sessionService";
import {
  CANDIDATE,
  GOOD_JUDGEMENT,
  LONG_ANSWER,
  OTHER_CANDIDATE,
  completedSession,
  fakeEvaluator,
  newSession,
  resetState,
} from "./helpers";

beforeEach(resetState);

/** Claim + run with a scripted evaluator, as the API route does. */
async function evaluateWith(sessionId: string, evaluator: AnswerEvaluator = fakeEvaluator()) {
  const claimed = await repo.claimEvaluation(sessionId, { allowRerun: true });
  expect(claimed).toBe(true);
  await runEvaluation(sessionId, evaluator);
  return await getReport(CANDIDATE, sessionId);
}

describe("evaluation: happy path", () => {
  it("scores every answer and assembles the report", async () => {
    const session = await completedSession();
    const result = await evaluateWith(session.id);

    expect(result.session.status).toBe("evaluated");
    expect(result.report).not.toBeNull();
    expect(result.report!.counts).toMatchObject({ total: 3, answered: 3, evaluated: 3, failed: 0, notEvaluable: 0 });
    expect(result.report!.overallScore).toBeGreaterThan(0);
    expect(result.report!.confidence).toBe("high");
    for (const question of result.questions) {
      expect(question.evaluation!.status).toBe("evaluated");
      expect(question.evaluation!.criterionScores).toEqual(GOOD_JUDGEMENT.scores);
      expect(question.answer!.transcript).toContain(LONG_ANSWER);
    }
  });

  it("computes the score in code from the criterion scores, not from the model", async () => {
    const session = await completedSession();
    const result = await evaluateWith(session.id);
    const technical = result.questions.find((q) => q.kind === "technical")!;
    expect(technical.evaluation!.score).toBe(74.5);
  });

  it("clamps out-of-range scores returned by a model", async () => {
    const session = await completedSession();
    const wild = fakeEvaluator({
      async evaluateAnswer() {
        return { ...GOOD_JUDGEMENT, scores: { accuracy: 42, depth: -5, relevance: 10, clarity: 10, communication: 10 } };
      },
    });
    const result = await evaluateWith(session.id, wild);
    expect(result.questions[0]!.evaluation!.criterionScores).toMatchObject({ accuracy: 10, depth: 0 });
    expect(result.questions[0]!.evaluation!.score).toBeLessThanOrEqual(100);
  });

  it("uses the model summary when available", async () => {
    const session = await completedSession();
    const withSummary = fakeEvaluator({
      async summarize() {
        return { summary: "You did well overall.", strengths: ["Clear"], improvements: ["More depth"] };
      },
    });
    const result = await evaluateWith(session.id, withSummary);
    expect(result.report!.summarySource).toBe("llm");
    expect(result.report!.summary).toBe("You did well overall.");
  });
});

describe("evaluation: honesty about what cannot be scored", () => {
  it("does not score a too-short answer and never calls the model for it", async () => {
    const session = await newSession();
    await startSession(CANDIDATE, session.id);
    const [q0, q1, q2] = session.questions;
    await saveAnswer(CANDIDATE, session.id, q0!.id, { transcript: "um yes", source: "browser_stt", edited: false });
    await saveAnswer(CANDIDATE, session.id, q1!.id, { transcript: LONG_ANSWER, source: "browser_stt", edited: false });
    await skipQuestion(CANDIDATE, session.id, q2!.id);

    const evaluator = fakeEvaluator();
    const result = await evaluateWith(session.id, evaluator);

    expect(evaluator.calls).toBe(1);
    const short = result.questions[0]!.evaluation!;
    expect(short.status).toBe("not_evaluable");
    expect(short.score).toBeNull();
    expect(short.reason).toMatch(/too little to assess/);
    expect(result.questions[2]!.evaluation).toBeNull();
    expect(result.report!.counts).toMatchObject({ answered: 2, skipped: 1, evaluated: 1, notEvaluable: 1 });
  });

  it("respects a model that says the transcript is not evaluable", async () => {
    const session = await completedSession();
    const unsure = fakeEvaluator({
      async evaluateAnswer() {
        return { ...GOOD_JUDGEMENT, evaluable: false, unreliableReason: "The transcript is garbled." };
      },
    });
    const result = await evaluateWith(session.id, unsure);
    expect(result.questions.every((q) => q.evaluation!.status === "not_evaluable")).toBe(true);
    expect(result.questions[0]!.evaluation!.reason).toBe("The transcript is garbled.");
    expect(result.report!.overallScore).toBeNull();
    expect(result.report!.confidence).toBe("low");
    expect(result.report!.summary).toMatch(/none could be evaluated reliably/);
  });

  it("bases the overall score only on evaluated answers and lowers confidence", async () => {
    const session = await newSession({ questionCount: 4 });
    await startSession(CANDIDATE, session.id);
    await saveAnswer(CANDIDATE, session.id, session.questions[0]!.id, {
      transcript: LONG_ANSWER, source: "browser_stt", edited: false,
    });
    await endSession(CANDIDATE, session.id);

    const result = await evaluateWith(session.id);
    expect(result.report!.counts).toMatchObject({ total: 4, answered: 1, evaluated: 1, unattempted: 3 });
    expect(result.report!.overallScore).toBe(result.questions[0]!.evaluation!.score);
    expect(result.report!.confidence).toBe("low");
  });

  it("produces a report with no score when nothing was answered", async () => {
    const session = await newSession();
    await startSession(CANDIDATE, session.id);
    await endSession(CANDIDATE, session.id);

    const evaluator = fakeEvaluator();
    const result = await evaluateWith(session.id, evaluator);
    expect(evaluator.calls).toBe(0);
    expect(result.session.status).toBe("evaluated");
    expect(result.report!.overallScore).toBeNull();
    expect(result.report!.summary).toMatch(/No answers were captured/);
  });

  it("labels heuristic results as low confidence", async () => {
    const session = await completedSession();
    const result = await evaluateWith(session.id, new HeuristicEvaluator());
    expect(result.report!.evaluator.isHeuristic).toBe(true);
    expect(result.report!.confidence).toBe("low");
    expect(result.questions.every((q) => q.evaluation!.confidence === "low")).toBe(true);
    expect(result.questions[0]!.evaluation!.feedback).toMatch(/Automated estimate/);
  });
});

describe("evaluation: failure and recovery", () => {
  it("keeps every answer when the provider is down, then recovers on retry", async () => {
    const session = await completedSession();
    const down = fakeEvaluator({
      async evaluateAnswer() {
        throw new EvaluatorError("unavailable", "The evaluation service could not be reached.");
      },
    });

    const failed = await evaluateWith(session.id, down);
    expect(failed.session.status).toBe("evaluation_failed");
    expect(failed.report).toBeNull();
    expect(failed.evaluation.error).toMatch(/could not be reached.*answers are saved/);
    // Nothing the candidate said was lost.
    expect(failed.questions.map((q) => q.answer?.transcript)).toHaveLength(3);
    expect(failed.questions.every((q) => q.answer!.transcript.includes(LONG_ANSWER))).toBe(true);
    expect(failed.questions.every((q) => q.evaluation!.status === "failed" && q.evaluation!.score === null)).toBe(true);

    // The provider comes back and the candidate presses "Try again".
    const working = fakeEvaluator();
    expect(await repo.claimEvaluation(session.id, { allowRerun: false })).toBe(true);
    await runEvaluation(session.id, working);

    const recovered = await getReport(CANDIDATE, session.id);
    expect(recovered.session.status).toBe("evaluated");
    expect(recovered.evaluation.error).toBeNull();
    expect(recovered.report!.counts).toMatchObject({ evaluated: 3, failed: 0 });
    expect(working.calls).toBe(3);
  });

  it("on a partial failure, reports what succeeded and re-runs only the failed answer", async () => {
    const session = await completedSession();
    let call = 0;
    const flaky = fakeEvaluator({
      async evaluateAnswer() {
        call += 1;
        if (call === 2) throw new EvaluatorError("timeout", "The evaluation service took too long to respond.");
        return GOOD_JUDGEMENT;
      },
    });

    const partial = await evaluateWith(session.id, flaky);
    expect(partial.session.status).toBe("evaluated");
    expect(partial.report!.counts).toMatchObject({ evaluated: 2, failed: 1 });
    const failedQuestion = partial.questions.find((q) => q.evaluation!.status === "failed")!;
    expect(failedQuestion.evaluation!.score).toBeNull();
    expect(failedQuestion.evaluation!.reason).toMatch(/took too long/);

    // Retry through the public entry point: allowed because one answer failed.
    const retry = await requestEvaluation(CANDIDATE, session.id);
    expect(retry.outcome).toBe("started");
    const second = fakeEvaluator();
    await runEvaluation(session.id, second);

    expect(second.calls).toBe(1);
    const final = await getReport(CANDIDATE, session.id);
    expect(final.report!.counts).toMatchObject({ evaluated: 3, failed: 0 });
  });

  it("falls back to a derived summary when the summary call fails", async () => {
    const session = await completedSession();
    const noSummary = fakeEvaluator({
      async summarize() {
        throw new EvaluatorError("unavailable", "down");
      },
    });
    const result = await evaluateWith(session.id, noSummary);
    expect(result.session.status).toBe("evaluated");
    expect(result.report!.summarySource).toBe("derived");
    expect(result.report!.summary).toMatch(/overall score is/);
  });

  it("marks the run failed instead of hanging when it crashes unexpectedly", async () => {
    const session = await completedSession();
    const crashing = fakeEvaluator({
      async evaluateAnswer() {
        return null as never; // violates the contract: provokes an internal error
      },
    });
    const result = await evaluateWith(session.id, crashing);
    expect(["evaluation_failed", "evaluated"]).toContain(result.session.status);
    expect(result.session.status).not.toBe("evaluating");
  });
});

describe("evaluation: concurrency and duplicates", () => {
  it("lets exactly one of several simultaneous requests start the run", async () => {
    const session = await completedSession();
    const results = await Promise.all([1, 2, 3, 4].map(() => requestEvaluation(CANDIDATE, session.id)));
    const outcomes = results.map((result) => result.outcome);
    expect(outcomes.filter((o) => o === "started")).toHaveLength(1);
    expect(outcomes.filter((o) => o === "already_running")).toHaveLength(3);
  });

  it("is a no-op once a clean report exists", async () => {
    const session = await completedSession();
    const first = await requestEvaluation(CANDIDATE, session.id);
    await first.run!();
    const again = await requestEvaluation(CANDIDATE, session.id);
    expect(again.outcome).toBe("already_done");
    expect(again.run).toBeNull();
  });

  it("re-claims a run whose process died (stale lock)", async () => {
    const session = await completedSession();
    expect(await repo.claimEvaluation(session.id, { allowRerun: false })).toBe(true);
    expect(await repo.claimEvaluation(session.id, { allowRerun: false })).toBe(false);

    // Simulate a crash 10 minutes ago: the lock is never released.
    const longAgo = new Date(Date.now() - 10 * 60_000).toISOString();
    const db = await getDb();
    await db.query("UPDATE interview_sessions SET evaluation_started_at = $1 WHERE id = $2", [longAgo, session.id]);

    const retry = await requestEvaluation(CANDIDATE, session.id);
    expect(retry.outcome).toBe("started");
    await retry.run!();
    expect((await getReport(CANDIDATE, session.id)).session.status).toBe("evaluated");
  });

  it("refuses to evaluate an interview that has not ended", async () => {
    const session = await newSession();
    await startSession(CANDIDATE, session.id);
    await expect(requestEvaluation(CANDIDATE, session.id)).rejects.toThrow(/End the interview/);
  });

  it("does not expose a report to another candidate", async () => {
    const session = await completedSession();
    await evaluateWith(session.id);
    await expect(getReport(OTHER_CANDIDATE, session.id)).rejects.toThrow(/not found/);
    await expect(requestEvaluation(OTHER_CANDIDATE, session.id)).rejects.toThrow(/not found/);
  });
});

describe("database constraints", () => {
  it("rejects a score on an evaluation that is not 'evaluated'", async () => {
    const session = await completedSession();
    const answerId = (await repo.listQuestions(session.id))[0]!.answer!.id;
    const db = await getDb();
    await expect(
      db.query(
        `INSERT INTO answer_evaluations (id, answer_id, status, score, provider, model, created_at, updated_at)
         VALUES ('x', $1, 'failed', 50, 'p', 'm', 't', 't')`,
        [answerId],
      ),
    ).rejects.toThrow(/check constraint/);
  });

  it("rejects an invalid status and a duplicate question position", async () => {
    const session = await newSession();
    const db = await getDb();
    await expect(
      db.query("UPDATE interview_sessions SET status = 'paused' WHERE id = $1", [session.id]),
    ).rejects.toThrow(/check constraint/);
    await expect(
      db.query("UPDATE session_questions SET position = 0 WHERE session_id = $1 AND position = 1", [session.id]),
    ).rejects.toThrow(/unique constraint/);
  });

  it("rejects a second session with the same client request id", async () => {
    const session = await newSession();
    const db = await getDb();
    await expect(
      db.query(
        `INSERT INTO interview_sessions
           (id, candidate_id, client_request_id, topics, question_count, question_source, created_at, updated_at)
         SELECT 'copy', candidate_id, client_request_id, topics, question_count, question_source, created_at, updated_at
           FROM interview_sessions WHERE id = $1`,
        [session.id],
      ),
    ).rejects.toThrow(/unique constraint/);
  });

  it("creates a session and its questions together or not at all", async () => {
    const db = await getDb();
    const question = {
      sourceQuestionId: "q", text: "t", category: "c", topic: "x",
      difficulty: "easy" as const, kind: "technical" as const, expectedPoints: [],
    };
    await expect(
      repo.insertSessionWithQuestions({
        candidateId: CANDIDATE,
        clientRequestId: "33333333-3333-4333-8333-333333333333",
        role: null,
        topics: ["x"],
        difficulty: null,
        questionSource: "test",
        notice: null,
        // The second question breaks a rule, so the whole statement must fail.
        questions: [question, { ...question, kind: "riddle" as never }],
      }),
    ).rejects.toThrow(/check constraint/);
    const { rows } = await db.query("SELECT COUNT(*)::int AS n FROM interview_sessions");
    expect(rows[0]!.n).toBe(0);
  });

  it("cascades deletes from a session to its questions, answers and evaluations", async () => {
    const session = await completedSession();
    await evaluateWith(session.id);
    const db = await getDb();
    await db.query("DELETE FROM interview_sessions WHERE id = $1", [session.id]);
    for (const table of ["session_questions", "answers", "answer_evaluations", "session_reports"]) {
      const { rows } = await db.query(`SELECT COUNT(*)::int AS n FROM ${table}`);
      expect(rows[0]!.n).toBe(0);
    }
  });

  it("keeps the tables closed to a hosted database's public HTTP API", async () => {
    const db = await getDb();
    const { rows } = await db.query(
      `SELECT relname FROM pg_class
        WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND NOT relrowsecurity`,
    );
    expect(rows.map((row) => row.relname)).toEqual([]);
  });
});
