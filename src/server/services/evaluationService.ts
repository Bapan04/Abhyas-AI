import { describeError } from "../lib/logging";
import {
  MIN_EVALUABLE_WORDS,
  RUBRIC,
  averageCriteria,
  computeAnswerScore,
  countWords,
  mean,
  normalizeScores,
  overallConfidence,
} from "@/shared/rubric";
import type {
  AnswerEvaluationDTO,
  Confidence,
  CriterionScores,
  ReportDTO,
  ReportSummaryDTO,
} from "@/shared/types";
import { conflict } from "../http/errors";
import { mapWithConcurrency } from "../lib/retry";
import {
  EvaluatorError,
  getEvaluator,
  type AnswerEvaluator,
  type SessionSummary,
  type SummaryInput,
} from "../providers/llm";
import * as repo from "../repositories/sessionRepository";
import type { EvaluationRecord, QuestionRecord, SessionRecord } from "../repositories/sessionRepository";
import { requireOwnedSession, toAnswerDTO } from "./sessionService";

/**
 * Turns captured answers into a report.
 *
 * The run is resumable: each answer's result is written as soon as it is
 * known, so a crash or timeout loses nothing and the next run only evaluates
 * what is still missing or failed.
 */

const EVALUATION_CONCURRENCY = 3;

const clean = (items: string[], max: number) =>
  items
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, max);

// ---- One answer ------------------------------------------------------------

export async function evaluateQuestion(
  question: QuestionRecord,
  evaluator: AnswerEvaluator,
): Promise<EvaluationRecord> {
  const base = {
    score: null,
    criterionScores: null,
    confidence: null,
    feedback: null,
    strengths: [],
    improvements: [],
    missedPoints: [],
    unreliableReason: null,
    error: null,
    provider: evaluator.provider,
    model: evaluator.model,
  } satisfies Omit<EvaluationRecord, "status">;

  const transcript = question.answer?.transcript ?? "";
  const words = countWords(transcript);

  // Cheap, deterministic guard: do not ask a model to score a fragment.
  if (words < MIN_EVALUABLE_WORDS) {
    return {
      ...base,
      status: "not_evaluable",
      unreliableReason: `The captured answer is only ${words} word${words === 1 ? "" : "s"} long, which is too little to assess reliably.`,
    };
  }

  try {
    const judgement = await evaluator.evaluateAnswer({
      question: question.text,
      topic: question.topic,
      category: question.category,
      difficulty: question.difficulty,
      kind: question.kind,
      expectedPoints: question.expectedPoints,
      transcript,
    });

    if (!judgement.evaluable) {
      return {
        ...base,
        status: "not_evaluable",
        unreliableReason:
          judgement.unreliableReason.trim() || "The transcript was not clear enough to assess reliably.",
      };
    }

    // The model supplies criterion scores; the arithmetic is ours.
    const criterionScores = normalizeScores(judgement.scores);
    return {
      ...base,
      status: "evaluated",
      score: computeAnswerScore(criterionScores, question.kind),
      criterionScores,
      confidence: evaluator.isHeuristic ? "low" : judgement.confidence,
      feedback: judgement.feedback.trim(),
      strengths: clean(judgement.strengths, 3),
      improvements: clean(judgement.improvements, 3),
      missedPoints: clean(judgement.missedPoints, 4),
    };
  } catch (error) {
    const safeMessage =
      error instanceof EvaluatorError ? error.message : "The evaluation could not be completed.";
    console.error(`[evaluation] question ${question.id} failed:`, describeError(error));
    return { ...base, status: "failed", error: safeMessage };
  }
}

// ---- Report assembly -------------------------------------------------------

/** Summary built by code when no model summary is available. */
export function buildDerivedSummary(input: {
  overallScore: number | null;
  criteriaAverages: CriterionScores | null;
  total: number;
  evaluated: number;
  answered: number;
  questions: QuestionRecord[];
}): SessionSummary {
  const { overallScore, criteriaAverages, total, evaluated, answered } = input;

  if (answered === 0) {
    return {
      summary:
        "No answers were captured in this interview, so there is nothing to evaluate. Start a new interview and answer at least a few questions to get feedback.",
      strengths: [],
      improvements: ["Answer the questions out loud, or type an answer if the microphone is not available."],
    };
  }
  if (evaluated === 0 || overallScore === null || !criteriaAverages) {
    return {
      summary: `${answered} answer${answered === 1 ? " was" : "s were"} captured, but none could be evaluated reliably, so no score is shown. See each question for the reason.`,
      strengths: [],
      improvements: ["Give fuller answers, aiming for at least 30 seconds of speaking for each question."],
    };
  }

  const ranked = RUBRIC.map((c) => ({ label: c.label.technical, value: criteriaAverages[c.key] })).sort(
    (a, b) => b.value - a.value,
  );
  const strongest = ranked.filter((c) => c.value >= 7).slice(0, 2);
  const weakest = ranked
    .filter((c) => c.value < 6)
    .reverse()
    .slice(0, 3);

  const coverage =
    evaluated < total ? ` It is based on ${evaluated} of ${total} questions; the rest were skipped or could not be evaluated.` : "";
  const topMisses = [...new Set(input.questions.flatMap((q) => q.evaluation?.improvements ?? []))].slice(0, 3);

  return {
    summary: `Your overall score is ${overallScore} out of 100.${coverage} ${
      ranked[0] ? `Your highest criterion was ${ranked[0].label.toLowerCase()} (${ranked[0].value}/10)` : ""
    }${
      ranked.length > 1
        ? ` and your lowest was ${ranked[ranked.length - 1]!.label.toLowerCase()} (${ranked[ranked.length - 1]!.value}/10).`
        : "."
    }`,
    strengths: strongest.map((c) => `${c.label} averaged ${c.value}/10 across your answers.`),
    improvements:
      topMisses.length > 0
        ? topMisses
        : weakest.map((c) => `${c.label} averaged ${c.value}/10: this is the area to practise first.`),
  };
}

async function buildReport(session: SessionRecord, evaluator: AnswerEvaluator): Promise<void> {
  const questions = await repo.listQuestions(session.id);
  const answered = questions.filter((q) => q.status === "answered");
  const evaluated = answered.filter((q) => q.evaluation?.status === "evaluated");
  const notEvaluable = answered.filter((q) => q.evaluation?.status === "not_evaluable");
  const failed = answered.filter((q) => !q.evaluation || q.evaluation.status === "failed");

  // Only answers that were actually scored count towards the overall score.
  const overallScore = mean(evaluated.map((q) => q.evaluation!.score!));
  const criteriaAverages = averageCriteria(evaluated.map((q) => q.evaluation!.criterionScores!));
  const confidence = overallConfidence({
    totalQuestions: questions.length,
    evaluatedCount: evaluated.length,
    answerConfidences: evaluated.map((q) => q.evaluation!.confidence ?? "low"),
  });

  const derived = buildDerivedSummary({
    overallScore,
    criteriaAverages,
    total: questions.length,
    evaluated: evaluated.length,
    answered: answered.length,
    questions,
  });

  let summary = derived;
  let summarySource: "llm" | "derived" = "derived";

  // A model summary only makes sense when there are real evaluations to summarise.
  if (evaluator.summarize && !evaluator.isHeuristic && evaluated.length > 0) {
    const input: SummaryInput = {
      role: session.role,
      topics: session.topics,
      overallScore,
      answers: questions.map((q) => ({
        question: q.text,
        topic: q.topic,
        score: q.evaluation?.score ?? null,
        status:
          q.status === "skipped"
            ? "skipped"
            : q.status === "pending"
              ? "unattempted"
              : (q.evaluation?.status ?? "failed"),
        feedback: q.evaluation?.feedback ?? q.evaluation?.unreliableReason ?? null,
        strengths: q.evaluation?.strengths ?? [],
        improvements: q.evaluation?.improvements ?? [],
      })),
    };
    try {
      const fromModel = await evaluator.summarize(input);
      if (fromModel.summary.trim()) {
        summary = {
          summary: fromModel.summary.trim(),
          strengths: clean(fromModel.strengths, 4),
          improvements: clean(fromModel.improvements, 4),
        };
        summarySource = "llm";
      }
    } catch (error) {
      // The per-answer results are intact; fall back to the derived summary.
      console.error(`[evaluation] summary for session ${session.id} failed:`, describeError(error));
    }
  }

  await repo.upsertReport(session.id, {
    overallScore,
    confidence,
    summary: summary.summary,
    summarySource,
    strengths: summary.strengths,
    improvements: summary.improvements,
    criteriaAverages,
    totalQuestions: questions.length,
    answeredCount: answered.length,
    skippedCount: questions.filter((q) => q.status === "skipped").length,
    evaluatedCount: evaluated.length,
    notEvaluableCount: notEvaluable.length,
    failedCount: failed.length,
    provider: evaluator.provider,
    model: evaluator.model,
  });
}

// ---- The run ---------------------------------------------------------------

/**
 * Evaluates everything still outstanding for a session and writes the
 * report. Expects the caller to hold the evaluation claim.
 */
export async function runEvaluation(sessionId: string, evaluator: AnswerEvaluator = getEvaluator()): Promise<void> {
  const session = await repo.findSessionById(sessionId);
  if (!session) return;

  try {
    const outstanding = (await repo.listQuestions(sessionId))
      .filter((q) => q.status === "answered" && q.answer)
      // Finished results are kept; only missing or failed ones are (re)done.
      .filter((q) => !q.evaluation || q.evaluation.status === "failed");

    await mapWithConcurrency(outstanding, EVALUATION_CONCURRENCY, async (question) => {
      const result = await evaluateQuestion(question, evaluator);
      await repo.upsertEvaluation(question.answer!.id, result);
      await repo.touchEvaluationLock(sessionId);
    });

    await buildReport(session, evaluator);

    const after = (await repo.listQuestions(sessionId)).filter((q) => q.status === "answered");
    const allFailed = after.length > 0 && after.every((q) => q.evaluation?.status === "failed");
    if (allFailed) {
      const reason = after[0]?.evaluation?.error ?? "The evaluation service is unavailable.";
      await repo.finishEvaluation(sessionId, {
        ok: false,
        error: `${reason} Your answers are saved; try again shortly.`,
      });
    } else {
      await repo.finishEvaluation(sessionId, { ok: true });
    }
  } catch (error) {
    console.error(`[evaluation] run for session ${sessionId} crashed:`, error);
    // If the database itself is the problem this also fails; the claim then
    // expires on its own and the next request can run the evaluation again.
    await repo
      .finishEvaluation(sessionId, {
        ok: false,
        error: "The evaluation stopped unexpectedly. Your answers are saved; try again.",
      })
      .catch((finishError) => console.error(`[evaluation] could not record the failure:`, finishError));
  }
}

export type EvaluationRequestOutcome = "started" | "already_running" | "already_done";

/**
 * Entry point for `POST /evaluate`. Claims the run atomically; if this call
 * wins, `run` is handed back for the caller to execute after responding.
 */
export async function requestEvaluation(
  candidateId: string | null,
  sessionId: string,
): Promise<{ outcome: EvaluationRequestOutcome; run: (() => Promise<void>) | null }> {
  const session = await requireOwnedSession(candidateId, sessionId);
  if (session.status === "created" || session.status === "in_progress") {
    throw conflict("End the interview before requesting the evaluation.", "session_not_ended");
  }

  // A finished report can be re-run only to retry answers that failed.
  const report = session.status === "evaluated" ? await repo.findReport(sessionId) : null;
  const hasFailures = (report?.failedCount ?? 0) > 0;
  if (session.status === "evaluated" && !hasFailures) return { outcome: "already_done", run: null };

  const claimed = await repo.claimEvaluation(sessionId, { allowRerun: hasFailures });
  if (!claimed) return { outcome: "already_running", run: null };
  return { outcome: "started", run: () => runEvaluation(sessionId) };
}

// ---- Read ------------------------------------------------------------------

function toEvaluationDTO(evaluation: EvaluationRecord | null): AnswerEvaluationDTO | null {
  if (!evaluation) return null;
  return {
    status: evaluation.status,
    score: evaluation.score,
    criterionScores: evaluation.criterionScores,
    confidence: evaluation.confidence as Confidence | null,
    feedback: evaluation.feedback,
    strengths: evaluation.strengths,
    improvements: evaluation.improvements,
    missedPoints: evaluation.missedPoints,
    reason: evaluation.status === "not_evaluable" ? evaluation.unreliableReason : evaluation.error,
  };
}

export async function getReport(candidateId: string | null, sessionId: string): Promise<ReportDTO> {
  // Read side by side: this endpoint is polled while the evaluation runs.
  const [session, questions, storedReport] = await Promise.all([
    requireOwnedSession(candidateId, sessionId),
    repo.listQuestions(sessionId),
    repo.findReport(sessionId),
  ]);
  const answered = questions.filter((q) => q.status === "answered");
  const record = session.status === "evaluated" || session.status === "evaluation_failed" ? storedReport : null;

  // While a run is in flight, per-answer detail is withheld until the report is assembled.
  const showEvaluations = session.status === "evaluated" || session.status === "evaluation_failed";

  const report: ReportSummaryDTO | null =
    record && session.status === "evaluated"
      ? {
          overallScore: record.overallScore,
          confidence: record.confidence,
          summary: record.summary,
          summarySource: record.summarySource,
          strengths: record.strengths,
          improvements: record.improvements,
          criteriaAverages: record.criteriaAverages,
          counts: {
            total: record.totalQuestions,
            answered: record.answeredCount,
            skipped: record.skippedCount,
            unattempted: record.totalQuestions - record.answeredCount - record.skippedCount,
            evaluated: record.evaluatedCount,
            notEvaluable: record.notEvaluableCount,
            failed: record.failedCount,
          },
          evaluator: {
            provider: record.provider,
            model: record.model,
            isHeuristic: record.provider === "heuristic",
          },
          generatedAt: record.updatedAt,
        }
      : null;

  return {
    session: {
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
    },
    evaluation: {
      total: answered.length,
      done: answered.filter((q) => q.evaluation && q.evaluation.status !== "failed").length,
      error: session.evaluationError,
    },
    report,
    questions: questions.map((q) => ({
      id: q.id,
      position: q.position,
      text: q.text,
      category: q.category,
      topic: q.topic,
      difficulty: q.difficulty,
      kind: q.kind,
      status: q.status,
      answer: toAnswerDTO(q.answer),
      evaluation: showEvaluations ? toEvaluationDTO(q.evaluation) : null,
    })),
  };
}
