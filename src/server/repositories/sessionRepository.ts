import { randomUUID } from "node:crypto";
import { getDb, type Row } from "../db/client";
import type {
  Confidence,
  CriterionScores,
  Difficulty,
  EvaluationStatus,
  QuestionKind,
  QuestionStatus,
  SessionStatus,
  TranscriptSource,
} from "@/shared/types";

/**
 * Data access for interview sessions. This is the only module that contains
 * SQL. It returns plain records; business rules live in the services.
 *
 * The SQL is Postgres. Every function is one statement, so each is atomic on
 * its own and none needs to hold a connection across several round trips.
 */

// ---- Records ---------------------------------------------------------------

export interface SessionRecord {
  id: string;
  candidateId: string;
  role: string | null;
  topics: string[];
  difficulty: Difficulty | null;
  questionCount: number;
  questionSource: string;
  notice: string | null;
  status: SessionStatus;
  endReason: "finished" | "ended_early" | null;
  evaluationStartedAt: string | null;
  evaluationAttempts: number;
  evaluationError: string | null;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
}

export interface AnswerRecord {
  id: string;
  transcript: string;
  source: TranscriptSource;
  edited: boolean;
  durationMs: number | null;
  revision: number;
  updatedAt: string;
}

export interface EvaluationRecord {
  status: EvaluationStatus;
  score: number | null;
  criterionScores: CriterionScores | null;
  confidence: Confidence | null;
  feedback: string | null;
  strengths: string[];
  improvements: string[];
  missedPoints: string[];
  unreliableReason: string | null;
  error: string | null;
  provider: string;
  model: string;
}

export interface QuestionRecord {
  id: string;
  sessionId: string;
  position: number;
  sourceQuestionId: string;
  text: string;
  category: string;
  topic: string;
  difficulty: Difficulty;
  kind: QuestionKind;
  expectedPoints: string[];
  status: QuestionStatus;
  answer: AnswerRecord | null;
  evaluation: EvaluationRecord | null;
}

export interface ReportRecord {
  overallScore: number | null;
  confidence: Confidence;
  summary: string;
  summarySource: "llm" | "derived";
  strengths: string[];
  improvements: string[];
  criteriaAverages: CriterionScores | null;
  totalQuestions: number;
  answeredCount: number;
  skippedCount: number;
  evaluatedCount: number;
  notEvaluableCount: number;
  failedCount: number;
  provider: string;
  model: string;
  updatedAt: string;
}

export interface NewQuestion {
  sourceQuestionId: string;
  text: string;
  category: string;
  topic: string;
  difficulty: Difficulty;
  kind: QuestionKind;
  expectedPoints: string[];
}

// ---- Helpers ---------------------------------------------------------------

const now = () => new Date().toISOString();

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string" || value === "") return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

async function query(sql: string, params: unknown[] = []): Promise<{ rows: Row[]; rowCount: number }> {
  return (await getDb()).query(sql, params);
}

async function first(sql: string, params: unknown[] = []): Promise<Row | null> {
  return (await query(sql, params)).rows[0] ?? null;
}

function toSession(row: Row): SessionRecord {
  return {
    id: row.id as string,
    candidateId: row.candidate_id as string,
    role: (row.role as string | null) ?? null,
    topics: parseJson<string[]>(row.topics, []),
    difficulty: (row.difficulty as Difficulty | null) ?? null,
    questionCount: row.question_count as number,
    questionSource: row.question_source as string,
    notice: (row.notice as string | null) ?? null,
    status: row.status as SessionStatus,
    endReason: (row.end_reason as SessionRecord["endReason"]) ?? null,
    evaluationStartedAt: (row.evaluation_started_at as string | null) ?? null,
    evaluationAttempts: row.evaluation_attempts as number,
    evaluationError: (row.evaluation_error as string | null) ?? null,
    createdAt: row.created_at as string,
    startedAt: (row.started_at as string | null) ?? null,
    endedAt: (row.ended_at as string | null) ?? null,
  };
}

function toQuestion(row: Row): QuestionRecord {
  const answer: AnswerRecord | null = row.answer_id
    ? {
        id: row.answer_id as string,
        transcript: row.transcript as string,
        source: row.transcript_source as TranscriptSource,
        edited: row.edited === 1,
        durationMs: (row.duration_ms as number | null) ?? null,
        revision: row.revision as number,
        updatedAt: row.answer_updated_at as string,
      }
    : null;

  const evaluation: EvaluationRecord | null = row.eval_status
    ? {
        status: row.eval_status as EvaluationStatus,
        score: (row.score as number | null) ?? null,
        criterionScores: parseJson<CriterionScores | null>(row.criterion_scores, null),
        confidence: (row.confidence as Confidence | null) ?? null,
        feedback: (row.feedback as string | null) ?? null,
        strengths: parseJson<string[]>(row.strengths, []),
        improvements: parseJson<string[]>(row.improvements, []),
        missedPoints: parseJson<string[]>(row.missed_points, []),
        unreliableReason: (row.unreliable_reason as string | null) ?? null,
        error: (row.error as string | null) ?? null,
        provider: row.eval_provider as string,
        model: row.eval_model as string,
      }
    : null;

  return {
    id: row.id as string,
    sessionId: row.session_id as string,
    position: row.position as number,
    sourceQuestionId: row.source_question_id as string,
    text: row.text as string,
    category: row.category as string,
    topic: row.topic as string,
    difficulty: row.difficulty as Difficulty,
    kind: row.kind as QuestionKind,
    expectedPoints: parseJson<string[]>(row.expected_points, []),
    status: row.status as QuestionStatus,
    answer,
    evaluation,
  };
}

// ---- Sessions --------------------------------------------------------------

export async function findSessionById(id: string): Promise<SessionRecord | null> {
  const row = await first("SELECT * FROM interview_sessions WHERE id = $1", [id]);
  return row ? toSession(row) : null;
}

export async function findSessionByClientRequestId(clientRequestId: string): Promise<SessionRecord | null> {
  const row = await first("SELECT * FROM interview_sessions WHERE client_request_id = $1", [clientRequestId]);
  return row ? toSession(row) : null;
}

export interface SessionListRow {
  session: SessionRecord;
  answered: number;
  overallScore: number | null;
}

export async function listSessionsForCandidate(candidateId: string, limit = 50): Promise<SessionListRow[]> {
  const { rows } = await query(
    `SELECT s.*,
            (SELECT COUNT(*)::int FROM session_questions q
              WHERE q.session_id = s.id AND q.status = 'answered') AS answered,
            r.overall_score AS overall_score
       FROM interview_sessions s
       LEFT JOIN session_reports r ON r.session_id = s.id
      WHERE s.candidate_id = $1
      ORDER BY s.created_at DESC
      LIMIT $2`,
    [candidateId, limit],
  );

  return rows.map((row) => ({
    session: toSession(row),
    answered: row.answered as number,
    overallScore: (row.overall_score as number | null) ?? null,
  }));
}

const QUESTION_COLUMNS = 10;

export async function insertSessionWithQuestions(input: {
  candidateId: string;
  clientRequestId: string;
  role: string | null;
  topics: string[];
  difficulty: Difficulty | null;
  questionSource: string;
  notice: string | null;
  questions: NewQuestion[];
}): Promise<string> {
  const sessionId = randomUUID();
  const timestamp = now();

  const params: unknown[] = [
    sessionId,
    input.candidateId,
    input.clientRequestId,
    input.role,
    JSON.stringify(input.topics),
    input.difficulty,
    input.questions.length,
    input.questionSource,
    input.notice,
    timestamp,
  ];
  const sessionParamCount = params.length;

  const questionRows = input.questions.map((question, position) => {
    const start = sessionParamCount + position * QUESTION_COLUMNS;
    params.push(
      randomUUID(),
      sessionId,
      position,
      question.sourceQuestionId,
      question.text,
      question.category,
      question.topic,
      question.difficulty,
      question.kind,
      JSON.stringify(question.expectedPoints),
    );
    return `(${Array.from({ length: QUESTION_COLUMNS }, (_, i) => `$${start + i + 1}`).join(", ")})`;
  });

  // One statement, so the session and its ordered questions are created
  // together or not at all.
  await query(
    `WITH new_session AS (
       INSERT INTO interview_sessions
         (id, candidate_id, client_request_id, role, topics, difficulty, question_count,
          question_source, notice, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'created', $10, $10)
     )
     INSERT INTO session_questions
       (id, session_id, position, source_question_id, text, category, topic, difficulty, kind, expected_points)
     VALUES ${questionRows.join(", ")}`,
    params,
  );

  return sessionId;
}

/**
 * Compare-and-set on the session status. Returns true only when this call
 * made the transition, which is what makes concurrent requests safe.
 */
export async function transitionSession(
  id: string,
  from: SessionStatus[],
  to: SessionStatus,
  extra: { startedAt?: string; endedAt?: string; endReason?: "finished" | "ended_early" } = {},
): Promise<boolean> {
  const fixed = [to, extra.startedAt ?? null, extra.endedAt ?? null, extra.endReason ?? null, now(), id];
  const placeholders = from.map((_, i) => `$${fixed.length + i + 1}`).join(", ");
  const result = await query(
    `UPDATE interview_sessions
        SET status = $1,
            started_at = COALESCE(started_at, $2),
            ended_at = COALESCE(ended_at, $3),
            end_reason = COALESCE(end_reason, $4),
            updated_at = $5
      WHERE id = $6 AND status IN (${placeholders})`,
    [...fixed, ...from],
  );
  return result.rowCount === 1;
}

// ---- Questions and answers -------------------------------------------------

const QUESTION_SELECT = `
  SELECT q.*,
         a.id AS answer_id, a.transcript, a.transcript_source, a.edited, a.duration_ms,
         a.revision, a.updated_at AS answer_updated_at,
         e.status AS eval_status, e.score, e.criterion_scores, e.confidence, e.feedback,
         e.strengths, e.improvements, e.missed_points, e.unreliable_reason, e.error,
         e.provider AS eval_provider, e.model AS eval_model
    FROM session_questions q
    LEFT JOIN answers a ON a.session_question_id = q.id
    LEFT JOIN answer_evaluations e ON e.answer_id = a.id`;

export async function listQuestions(sessionId: string): Promise<QuestionRecord[]> {
  const { rows } = await query(`${QUESTION_SELECT} WHERE q.session_id = $1 ORDER BY q.position ASC`, [sessionId]);
  return rows.map(toQuestion);
}

export async function findQuestion(sessionId: string, questionId: string): Promise<QuestionRecord | null> {
  const row = await first(`${QUESTION_SELECT} WHERE q.session_id = $1 AND q.id = $2`, [sessionId, questionId]);
  return row ? toQuestion(row) : null;
}

/**
 * Marks the next unanswered question, in interview order, as asked.
 * Returns false when no question is pending any more.
 */
export async function markNextQuestionAsked(sessionId: string): Promise<boolean> {
  const result = await query(
    `UPDATE session_questions
        SET asked_at = COALESCE(asked_at, $1)
      WHERE id = (SELECT id FROM session_questions
                   WHERE session_id = $2 AND status = 'pending'
                   ORDER BY position ASC
                   LIMIT 1)`,
    [now(), sessionId],
  );
  return result.rowCount === 1;
}

/**
 * Save the answer for a question. One row per question: a repeated or
 * retried save overwrites and bumps `revision` instead of adding a row.
 * The answer and the question's status change in the same statement.
 */
export async function upsertAnswer(input: {
  questionId: string;
  transcript: string;
  source: TranscriptSource;
  edited: boolean;
  durationMs: number | null;
}): Promise<void> {
  await query(
    `WITH saved AS (
       INSERT INTO answers
         (id, session_question_id, transcript, transcript_source, edited, duration_ms, revision, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, 1, $7, $7)
       ON CONFLICT (session_question_id) DO UPDATE SET
         transcript = excluded.transcript,
         transcript_source = excluded.transcript_source,
         edited = excluded.edited,
         duration_ms = excluded.duration_ms,
         revision = answers.revision + 1,
         updated_at = excluded.updated_at
       WHERE answers.transcript <> excluded.transcript
          OR answers.transcript_source <> excluded.transcript_source
     )
     UPDATE session_questions
        SET status = 'answered', resolved_at = $7
      WHERE id = $2`,
    [
      randomUUID(),
      input.questionId,
      input.transcript,
      input.source,
      input.edited ? 1 : 0,
      input.durationMs,
      now(),
    ],
  );
}

/** Returns true when the question moved from pending to skipped. */
export async function markQuestionSkipped(questionId: string): Promise<boolean> {
  const result = await query(
    `UPDATE session_questions SET status = 'skipped', resolved_at = $1
      WHERE id = $2 AND status = 'pending'`,
    [now(), questionId],
  );
  return result.rowCount === 1;
}

export async function countPendingQuestions(sessionId: string): Promise<number> {
  const row = await first(
    "SELECT COUNT(*)::int AS n FROM session_questions WHERE session_id = $1 AND status = 'pending'",
    [sessionId],
  );
  return (row?.n as number | undefined) ?? 0;
}

// ---- Evaluation ------------------------------------------------------------

/** A lock older than this is treated as abandoned (process died mid-run). */
export const EVALUATION_LOCK_TTL_MS = 3 * 60 * 1000;

/**
 * Atomically claim the evaluation run for a session. Exactly one caller wins,
 * no matter how many tabs, retries or server instances hit the endpoint at once.
 */
export async function claimEvaluation(sessionId: string, options: { allowRerun: boolean }): Promise<boolean> {
  const staleBefore = new Date(Date.now() - EVALUATION_LOCK_TTL_MS).toISOString();
  const claimable = options.allowRerun
    ? "('completed','evaluation_failed','evaluated')"
    : "('completed','evaluation_failed')";
  const result = await query(
    `UPDATE interview_sessions
        SET status = 'evaluating',
            evaluation_started_at = $1,
            evaluation_attempts = evaluation_attempts + 1,
            evaluation_error = NULL,
            updated_at = $1
      WHERE id = $2
        AND (status IN ${claimable}
             OR (status = 'evaluating' AND evaluation_started_at < $3))`,
    [now(), sessionId, staleBefore],
  );
  return result.rowCount === 1;
}

/** Keep the lock fresh while a long run is still making progress. */
export async function touchEvaluationLock(sessionId: string): Promise<void> {
  await query("UPDATE interview_sessions SET evaluation_started_at = $1 WHERE id = $2 AND status = 'evaluating'", [
    now(),
    sessionId,
  ]);
}

export async function finishEvaluation(
  sessionId: string,
  outcome: { ok: true } | { ok: false; error: string },
): Promise<void> {
  await query(
    `UPDATE interview_sessions
        SET status = $1, evaluation_error = $2, updated_at = $3
      WHERE id = $4 AND status = 'evaluating'`,
    [outcome.ok ? "evaluated" : "evaluation_failed", outcome.ok ? null : outcome.error, now(), sessionId],
  );
}

export async function upsertEvaluation(answerId: string, evaluation: EvaluationRecord): Promise<void> {
  await query(
    `INSERT INTO answer_evaluations
       (id, answer_id, status, score, criterion_scores, confidence, feedback, strengths,
        improvements, missed_points, unreliable_reason, error, provider, model, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $15)
     ON CONFLICT (answer_id) DO UPDATE SET
       status = excluded.status,
       score = excluded.score,
       criterion_scores = excluded.criterion_scores,
       confidence = excluded.confidence,
       feedback = excluded.feedback,
       strengths = excluded.strengths,
       improvements = excluded.improvements,
       missed_points = excluded.missed_points,
       unreliable_reason = excluded.unreliable_reason,
       error = excluded.error,
       provider = excluded.provider,
       model = excluded.model,
       updated_at = excluded.updated_at`,
    [
      randomUUID(),
      answerId,
      evaluation.status,
      evaluation.score,
      evaluation.criterionScores ? JSON.stringify(evaluation.criterionScores) : null,
      evaluation.confidence,
      evaluation.feedback,
      JSON.stringify(evaluation.strengths),
      JSON.stringify(evaluation.improvements),
      JSON.stringify(evaluation.missedPoints),
      evaluation.unreliableReason,
      evaluation.error,
      evaluation.provider,
      evaluation.model,
      now(),
    ],
  );
}

export async function upsertReport(sessionId: string, report: Omit<ReportRecord, "updatedAt">): Promise<void> {
  await query(
    `INSERT INTO session_reports
       (session_id, overall_score, confidence, summary, summary_source, strengths, improvements,
        criteria_averages, total_questions, answered_count, skipped_count, evaluated_count,
        not_evaluable_count, failed_count, provider, model, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $17)
     ON CONFLICT (session_id) DO UPDATE SET
       overall_score = excluded.overall_score,
       confidence = excluded.confidence,
       summary = excluded.summary,
       summary_source = excluded.summary_source,
       strengths = excluded.strengths,
       improvements = excluded.improvements,
       criteria_averages = excluded.criteria_averages,
       total_questions = excluded.total_questions,
       answered_count = excluded.answered_count,
       skipped_count = excluded.skipped_count,
       evaluated_count = excluded.evaluated_count,
       not_evaluable_count = excluded.not_evaluable_count,
       failed_count = excluded.failed_count,
       provider = excluded.provider,
       model = excluded.model,
       updated_at = excluded.updated_at`,
    [
      sessionId,
      report.overallScore,
      report.confidence,
      report.summary,
      report.summarySource,
      JSON.stringify(report.strengths),
      JSON.stringify(report.improvements),
      report.criteriaAverages ? JSON.stringify(report.criteriaAverages) : null,
      report.totalQuestions,
      report.answeredCount,
      report.skippedCount,
      report.evaluatedCount,
      report.notEvaluableCount,
      report.failedCount,
      report.provider,
      report.model,
      now(),
    ],
  );
}

export async function findReport(sessionId: string): Promise<ReportRecord | null> {
  const row = await first("SELECT * FROM session_reports WHERE session_id = $1", [sessionId]);
  if (!row) return null;
  return {
    overallScore: (row.overall_score as number | null) ?? null,
    confidence: row.confidence as Confidence,
    summary: row.summary as string,
    summarySource: row.summary_source as "llm" | "derived",
    strengths: parseJson<string[]>(row.strengths, []),
    improvements: parseJson<string[]>(row.improvements, []),
    criteriaAverages: parseJson<CriterionScores | null>(row.criteria_averages, null),
    totalQuestions: row.total_questions as number,
    answeredCount: row.answered_count as number,
    skippedCount: row.skipped_count as number,
    evaluatedCount: row.evaluated_count as number,
    notEvaluableCount: row.not_evaluable_count as number,
    failedCount: row.failed_count as number,
    provider: row.provider as string,
    model: row.model as string,
    updatedAt: row.updated_at as string,
  };
}
