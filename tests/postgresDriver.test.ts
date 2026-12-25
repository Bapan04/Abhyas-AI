import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { createServer } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDbForTests, getDb, isConnectionError } from "@/server/db/client";
import { resetEnvForTests } from "@/server/env";
import { getReport, requestEvaluation } from "@/server/services/evaluationService";
import { endSession, listSessions, saveAnswer, skipQuestion, startSession } from "@/server/services/sessionService";
import { CANDIDATE, LONG_ANSWER, newSession } from "./helpers";

/**
 * The other test files use the embedded database. This one goes through the
 * `pg` driver over a real network socket, the way a hosted Postgres is
 * reached: a local Postgres server is started on a free port and the app is
 * pointed at it with DATABASE_URL.
 *
 * The pool is limited to one connection, the setting recommended for
 * serverless clients, so any code that needed two at once would hang here.
 */

let server: PGLiteSocketServer;
let engine: PGlite;
let port = 0;

/** Asks the operating system for a port nobody is using. */
const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => (address && typeof address === "object" ? resolve(address.port) : reject(new Error("no port"))));
    });
  });

// The app side holds one connection; the server allows a few so that a
// connection being closed does not block its replacement.
const startServer = async () => {
  server = new PGLiteSocketServer({ db: engine, port, host: "127.0.0.1", maxConnections: 5 });
  await server.start();
};

beforeAll(async () => {
  engine = new PGlite();
  await engine.waitReady;
  port = await freePort();
  await startServer();

  await closeDbForTests();
  process.env.DATABASE_URL = `postgresql://postgres:local-test-only@127.0.0.1:${port}/postgres`;
  process.env.DATABASE_POOL_MAX = "1";
  resetEnvForTests();
});

afterAll(async () => {
  await closeDbForTests();
  delete process.env.DATABASE_URL;
  delete process.env.DATABASE_POOL_MAX;
  resetEnvForTests();
  await server.stop();
  await engine.close();
});

describe("through the pg driver", () => {
  it("connects with DATABASE_URL and creates the schema", async () => {
    const db = await getDb();
    expect(db.kind).toBe("postgres");
    const { rows } = await db.query("SELECT COUNT(*)::int AS n FROM schema_migrations");
    expect(rows[0]!.n).toBeGreaterThan(0);
  });

  it("runs a whole interview and its report", async () => {
    const session = await newSession();
    await startSession(CANDIDATE, session.id);
    const [q0, q1, q2] = session.questions;
    await saveAnswer(CANDIDATE, session.id, q0!.id, { transcript: LONG_ANSWER, source: "typed", edited: false });
    const edited = await saveAnswer(CANDIDATE, session.id, q0!.id, {
      transcript: `${LONG_ANSWER} With one more sentence.`, source: "typed", edited: true,
    });
    expect(edited.questions[0]!.answer).toMatchObject({ revision: 2, edited: true });
    await skipQuestion(CANDIDATE, session.id, q1!.id);
    const done = await saveAnswer(CANDIDATE, session.id, q2!.id, { transcript: LONG_ANSWER, source: "typed", edited: false });
    expect(done.status).toBe("completed");
    expect(done.progress).toEqual({ total: 3, answered: 2, skipped: 1, pending: 0 });

    // Several requests at once: exactly one may start the run.
    const results = await Promise.all([1, 2, 3].map(() => requestEvaluation(CANDIDATE, session.id)));
    const started = results.filter((result) => result.outcome === "started");
    expect(started).toHaveLength(1);
    await started[0]!.run!();

    const report = await getReport(CANDIDATE, session.id);
    expect(report.session.status).toBe("evaluated");
    expect(report.report!.counts).toMatchObject({ total: 3, answered: 2, skipped: 1, evaluated: 2 });
    // Numbers must come back as numbers, not text.
    expect(typeof report.report!.overallScore).toBe("number");
    expect(typeof report.questions[0]!.evaluation!.score).toBe("number");

    const list = await listSessions(CANDIDATE);
    expect(list[0]).toMatchObject({ id: session.id, answered: 2, status: "evaluated" });
    expect(typeof list[0]!.overallScore).toBe("number");
  });

  it("ends an interview early", async () => {
    const session = await newSession();
    await startSession(CANDIDATE, session.id);
    const ended = await endSession(CANDIDATE, session.id);
    expect(ended).toMatchObject({ status: "completed", endReason: "ended_early" });
  });

  it("keeps working after every connection was dropped", async () => {
    const session = await newSession();
    // The database side goes away and comes back, as a pooler does to idle clients.
    await server.stop();
    await startServer();
    const again = await listSessions(CANDIDATE);
    expect(again.map((item) => item.id)).toContain(session.id);
  });

  it("tells a lost connection from a failed statement", () => {
    expect(isConnectionError(Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }))).toBe(true);
    expect(isConnectionError(new Error("Connection terminated unexpectedly"))).toBe(true);
    expect(isConnectionError(Object.assign(new Error("duplicate key value"), { code: "23505" }))).toBe(false);
    expect(isConnectionError("nope")).toBe(false);
  });
});
