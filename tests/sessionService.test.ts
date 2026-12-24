import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { AppError } from "@/server/http/errors";
import {
  createSession,
  endSession,
  getSession,
  listSessions,
  saveAnswer,
  skipQuestion,
  startSession,
} from "@/server/services/sessionService";
import { createSessionSchema, saveAnswerSchema } from "@/shared/schemas";
import { CANDIDATE, LONG_ANSWER, OTHER_CANDIDATE, newSession, resetState } from "./helpers";

const answer = (transcript = LONG_ANSWER) => ({ transcript, source: "browser_stt" as const, edited: false });

function expectAppError(run: () => unknown, status: number, code?: string): void {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).status).toBe(status);
    if (code) expect((error as AppError).code).toBe(code);
    return;
  }
  throw new Error("Expected an AppError");
}

beforeEach(resetState);

describe("creating a session", () => {
  it("stores the configuration and an ordered question snapshot", async () => {
    const session = await newSession({ roleId: "full-stack-developer", difficulty: "medium", questionCount: 4 });
    expect(session.status).toBe("created");
    expect(session.role).toBe("Full Stack Developer");
    expect(session.topics).toEqual(["React", "SQL"]);
    expect(session.difficulty).toBe("medium");
    expect(session.questions.map((q) => q.position)).toEqual([0, 1, 2, 3]);
    expect(session.progress).toEqual({ total: 4, answered: 0, skipped: 0, pending: 4 });
  });

  it("never sends the answer key to the client", async () => {
    const session = await newSession();
    expect(JSON.stringify(session)).not.toMatch(/expectedPoints|expected_points/);
  });

  it("is idempotent for a repeated clientRequestId (double click / retry)", async () => {
    const input = {
      clientRequestId: randomUUID(), roleId: null, topicIds: ["dsa"], difficulty: null, questionCount: 3,
    };
    const first = await createSession(CANDIDATE, input);
    const second = await createSession(CANDIDATE, input);
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.session.id).toBe(first.session.id);
    expect(listSessions(CANDIDATE)).toHaveLength(1);
  });

  it("rejects unknown topics and roles", async () => {
    await expect(newSession({ topicIds: ["cobol"] })).rejects.toMatchObject({ status: 400, code: "unknown_topic" });
    await expect(newSession({ roleId: "astronaut" })).rejects.toMatchObject({ status: 400, code: "unknown_role" });
  });

  it("validates input at the API boundary", () => {
    const base = { clientRequestId: randomUUID(), topicIds: ["react"], questionCount: 5 };
    expect(createSessionSchema.safeParse(base).success).toBe(true);
    expect(createSessionSchema.safeParse({ ...base, topicIds: [] }).success).toBe(false);
    expect(createSessionSchema.safeParse({ ...base, topicIds: ["react", "react"] }).success).toBe(false);
    expect(createSessionSchema.safeParse({ ...base, questionCount: 50 }).success).toBe(false);
    expect(createSessionSchema.safeParse({ ...base, difficulty: "extreme" }).success).toBe(false);
    expect(createSessionSchema.safeParse({ ...base, clientRequestId: "abc" }).success).toBe(false);
    expect(saveAnswerSchema.safeParse({ transcript: "   ", source: "typed" }).success).toBe(false);
    expect(saveAnswerSchema.safeParse({ transcript: "x".repeat(9000), source: "typed" }).success).toBe(false);
    expect(saveAnswerSchema.safeParse({ transcript: "fine", source: "telepathy" }).success).toBe(false);
  });
});

describe("ownership", () => {
  it("hides a session from other candidates and anonymous visitors", async () => {
    const session = await newSession();
    expectAppError(() => getSession(OTHER_CANDIDATE, session.id), 404);
    expectAppError(() => getSession(null, session.id), 404);
    expectAppError(() => startSession(OTHER_CANDIDATE, session.id), 404);
    expectAppError(() => endSession(OTHER_CANDIDATE, session.id), 404);
    expect(listSessions(OTHER_CANDIDATE)).toEqual([]);
    expect(listSessions(null)).toEqual([]);
  });
});

describe("running an interview", () => {
  it("requires the interview to be started before answering", async () => {
    const session = await newSession();
    expectAppError(() => saveAnswer(CANDIDATE, session.id, session.questions[0]!.id, answer()), 409, "session_not_started");
  });

  it("start is idempotent", async () => {
    const session = await newSession();
    const first = startSession(CANDIDATE, session.id);
    const second = startSession(CANDIDATE, session.id);
    expect(first.status).toBe("in_progress");
    expect(second.startedAt).toBe(first.startedAt);
  });

  it("saves an answer and advances progress", async () => {
    const session = await newSession();
    startSession(CANDIDATE, session.id);
    const updated = saveAnswer(CANDIDATE, session.id, session.questions[0]!.id, answer());
    expect(updated.questions[0]!.status).toBe("answered");
    expect(updated.questions[0]!.answer).toMatchObject({ transcript: LONG_ANSWER, source: "browser_stt", revision: 1 });
    expect(updated.progress).toEqual({ total: 3, answered: 1, skipped: 0, pending: 2 });
    expect(updated.status).toBe("in_progress");
  });

  it("a duplicate submit does not create a second answer or bump the revision", async () => {
    const session = await newSession();
    startSession(CANDIDATE, session.id);
    const questionId = session.questions[0]!.id;
    saveAnswer(CANDIDATE, session.id, questionId, answer());
    saveAnswer(CANDIDATE, session.id, questionId, answer());
    const after = saveAnswer(CANDIDATE, session.id, questionId, answer());
    expect(after.questions[0]!.answer!.revision).toBe(1);
    expect(after.progress.answered).toBe(1);
  });

  it("a changed answer overwrites the old one and bumps the revision", async () => {
    const session = await newSession();
    startSession(CANDIDATE, session.id);
    const questionId = session.questions[0]!.id;
    saveAnswer(CANDIDATE, session.id, questionId, answer("first attempt at answering this question"));
    const after = saveAnswer(CANDIDATE, session.id, questionId, {
      transcript: "a corrected and better answer to the question", source: "browser_stt", edited: true,
    });
    expect(after.questions[0]!.answer).toMatchObject({
      transcript: "a corrected and better answer to the question", edited: true, revision: 2,
    });
  });

  it("skips a question, idempotently, and refuses to skip an answered one", async () => {
    const session = await newSession();
    startSession(CANDIDATE, session.id);
    const [q0, q1] = session.questions;
    skipQuestion(CANDIDATE, session.id, q0!.id);
    const again = skipQuestion(CANDIDATE, session.id, q0!.id);
    expect(again.progress).toEqual({ total: 3, answered: 0, skipped: 1, pending: 2 });

    saveAnswer(CANDIDATE, session.id, q1!.id, answer());
    expectAppError(() => skipQuestion(CANDIDATE, session.id, q1!.id), 409, "already_answered");
  });

  it("completes automatically when the last question is resolved", async () => {
    const session = await newSession();
    startSession(CANDIDATE, session.id);
    const [q0, q1, q2] = session.questions;
    saveAnswer(CANDIDATE, session.id, q0!.id, answer());
    skipQuestion(CANDIDATE, session.id, q1!.id);
    const done = saveAnswer(CANDIDATE, session.id, q2!.id, answer());
    expect(done.status).toBe("completed");
    expect(done.endReason).toBe("finished");
    expect(done.endedAt).not.toBeNull();
  });

  it("a retried save of the final answer still succeeds after completion", async () => {
    const session = await newSession();
    startSession(CANDIDATE, session.id);
    for (const q of session.questions.slice(0, 2)) saveAnswer(CANDIDATE, session.id, q.id, answer());
    const last = session.questions[2]!.id;
    saveAnswer(CANDIDATE, session.id, last, answer());
    // The response was lost; the client retries the identical request.
    const retried = saveAnswer(CANDIDATE, session.id, last, answer());
    expect(retried.status).toBe("completed");
    expect(retried.questions[2]!.answer!.revision).toBe(1);
  });

  it("ends early, keeps the answers, and locks further changes", async () => {
    const session = await newSession();
    startSession(CANDIDATE, session.id);
    saveAnswer(CANDIDATE, session.id, session.questions[0]!.id, answer());

    const ended = endSession(CANDIDATE, session.id);
    expect(ended.status).toBe("completed");
    expect(ended.endReason).toBe("ended_early");
    expect(ended.progress).toEqual({ total: 3, answered: 1, skipped: 0, pending: 2 });

    // Ending twice is harmless; changing answers afterwards is refused.
    expect(endSession(CANDIDATE, session.id).endedAt).toBe(ended.endedAt);
    expectAppError(() => saveAnswer(CANDIDATE, session.id, session.questions[1]!.id, answer()), 409, "session_ended");
    expectAppError(() => skipQuestion(CANDIDATE, session.id, session.questions[1]!.id), 409, "session_ended");
    expectAppError(() => startSession(CANDIDATE, session.id), 409, "session_ended");
  });

  it("survives a 'refresh': state is read back from the database", async () => {
    const session = await newSession();
    startSession(CANDIDATE, session.id);
    saveAnswer(CANDIDATE, session.id, session.questions[0]!.id, answer());
    const reloaded = getSession(CANDIDATE, session.id);
    expect(reloaded.questions.find((q) => q.status === "pending")!.position).toBe(1);
    expect(reloaded.questions[0]!.answer!.transcript).toBe(LONG_ANSWER);
  });

  it("rejects a question id from another session", async () => {
    const a = await newSession();
    const b = await newSession();
    startSession(CANDIDATE, a.id);
    expectAppError(() => saveAnswer(CANDIDATE, a.id, b.questions[0]!.id, answer()), 404);
  });
});
