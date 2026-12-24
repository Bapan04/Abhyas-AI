import { z } from "zod";
import type { Difficulty, QuestionKind } from "@/shared/types";

/**
 * The evaluation boundary. Services depend on `AnswerEvaluator` only, so the
 * model vendor can change without touching business logic.
 */

/**
 * What a model must return for one answer. Kept to plain JSON types so the
 * same schema works for structured outputs and for JSON-mode providers.
 * Scores are integers 0-10; the 0-100 answer score is computed by our code.
 */
export const answerJudgementSchema = z.object({
  evaluable: z.boolean(),
  unreliableReason: z.string(),
  confidence: z.enum(["high", "medium", "low"]),
  scores: z.object({
    accuracy: z.number(),
    depth: z.number(),
    relevance: z.number(),
    clarity: z.number(),
    communication: z.number(),
  }),
  feedback: z.string(),
  strengths: z.array(z.string()),
  improvements: z.array(z.string()),
  missedPoints: z.array(z.string()),
});
export type AnswerJudgement = z.infer<typeof answerJudgementSchema>;

export const sessionSummarySchema = z.object({
  summary: z.string(),
  strengths: z.array(z.string()),
  improvements: z.array(z.string()),
});
export type SessionSummary = z.infer<typeof sessionSummarySchema>;

export interface EvaluateAnswerInput {
  question: string;
  topic: string;
  category: string;
  difficulty: Difficulty;
  kind: QuestionKind;
  expectedPoints: string[];
  transcript: string;
}

export interface SummaryInput {
  role: string | null;
  topics: string[];
  overallScore: number | null;
  answers: {
    question: string;
    topic: string;
    score: number | null;
    status: "evaluated" | "not_evaluable" | "failed" | "skipped" | "unattempted";
    feedback: string | null;
    strengths: string[];
    improvements: string[];
  }[];
}

export interface AnswerEvaluator {
  readonly provider: string;
  readonly model: string;
  /** True for the keyword-based fallback: results are estimates, not judgements. */
  readonly isHeuristic: boolean;
  evaluateAnswer(input: EvaluateAnswerInput): Promise<AnswerJudgement>;
  /** Optional: when absent or failing, the summary is derived from the scores. */
  summarize?(input: SummaryInput): Promise<SessionSummary>;
}

export type EvaluatorErrorCode =
  | "auth"
  | "rate_limited"
  | "timeout"
  | "unavailable"
  | "invalid_output"
  | "refused";

/**
 * A provider failure with a message that is safe to store and show. The
 * vendor's raw error text stays in the server log.
 */
export class EvaluatorError extends Error {
  constructor(
    readonly code: EvaluatorErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "EvaluatorError";
  }
}
