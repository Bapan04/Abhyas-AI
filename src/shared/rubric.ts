import type { Confidence, CriterionKey, CriterionScores, QuestionKind } from "./types";
import { CRITERION_KEYS } from "./types";

/**
 * The evaluation rubric. It is shared so that the report page can explain
 * exactly the criteria and weights the server scored with.
 */

export interface CriterionDefinition {
  key: CriterionKey;
  label: Record<QuestionKind, string>;
  description: Record<QuestionKind, string>;
  /** Weights per question kind. Each column sums to 1. */
  weight: Record<QuestionKind, number>;
}

export const RUBRIC: CriterionDefinition[] = [
  {
    key: "accuracy",
    label: { technical: "Technical accuracy", behavioral: "Substance" },
    description: {
      technical: "Are the facts, concepts and terminology correct? Wrong statements cost more than missing ones.",
      behavioral: "Is the answer concrete and credible: a real situation, the candidate's own actions, a result?",
    },
    weight: { technical: 0.3, behavioral: 0.2 },
  },
  {
    key: "depth",
    label: { technical: "Depth", behavioral: "Depth" },
    description: {
      technical: "Does it go beyond a definition: trade-offs, edge cases, complexity, why not just what?",
      behavioral: "Does it include specifics: decisions made, reasoning, numbers, what was learned?",
    },
    weight: { technical: 0.25, behavioral: 0.25 },
  },
  {
    key: "relevance",
    label: { technical: "Relevance", behavioral: "Relevance" },
    description: {
      technical: "Does it answer the question that was asked, without drifting?",
      behavioral: "Does the example actually address the question and the role?",
    },
    weight: { technical: 0.2, behavioral: 0.25 },
  },
  {
    key: "clarity",
    label: { technical: "Clarity", behavioral: "Clarity" },
    description: {
      technical: "Is the explanation organised and easy to follow?",
      behavioral: "Is there a clear structure (situation, action, result)?",
    },
    weight: { technical: 0.15, behavioral: 0.15 },
  },
  {
    key: "communication",
    label: { technical: "Communication", behavioral: "Communication" },
    description: {
      technical: "Concise, confident delivery. Transcription slips and filler words are not penalised.",
      behavioral: "Concise, confident, professional delivery. Transcription slips are not penalised.",
    },
    weight: { technical: 0.1, behavioral: 0.15 },
  },
];

export const MAX_CRITERION_SCORE = 10;

/** Answers shorter than this are not scored at all. */
export const MIN_EVALUABLE_WORDS = 5;

export function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed === "" ? 0 : trimmed.split(/\s+/).length;
}

export function clampCriterion(value: unknown): number {
  const n = typeof value === "number" && Number.isFinite(value) ? value : 0;
  return Math.min(MAX_CRITERION_SCORE, Math.max(0, Math.round(n)));
}

export function normalizeScores(raw: Partial<Record<CriterionKey, unknown>>): CriterionScores {
  return Object.fromEntries(CRITERION_KEYS.map((key) => [key, clampCriterion(raw[key])])) as CriterionScores;
}

/** Weighted mean of the criterion scores, scaled to 0-100 (one decimal). */
export function computeAnswerScore(scores: CriterionScores, kind: QuestionKind): number {
  const weighted = RUBRIC.reduce((sum, c) => sum + scores[c.key] * c.weight[kind], 0);
  return Math.round((weighted / MAX_CRITERION_SCORE) * 1000) / 10;
}

export function averageCriteria(all: CriterionScores[]): CriterionScores | null {
  if (all.length === 0) return null;
  return Object.fromEntries(
    CRITERION_KEYS.map((key) => {
      const mean = all.reduce((sum, s) => sum + s[key], 0) / all.length;
      return [key, Math.round(mean * 10) / 10];
    }),
  ) as CriterionScores;
}

export function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10;
}

const CONFIDENCE_RANK: Record<Confidence, number> = { low: 0, medium: 1, high: 2 };

/**
 * How much the overall score can be trusted. It is capped by coverage (how
 * many of the questions were actually scored) and by the weakest typical
 * per-answer confidence.
 */
export function overallConfidence(input: {
  totalQuestions: number;
  evaluatedCount: number;
  answerConfidences: Confidence[];
}): Confidence {
  const { totalQuestions, evaluatedCount, answerConfidences } = input;
  if (evaluatedCount === 0 || totalQuestions === 0) return "low";

  const coverage = evaluatedCount / totalQuestions;
  const coverageCap: Confidence = coverage >= 0.8 ? "high" : coverage >= 0.5 ? "medium" : "low";

  const lowShare = answerConfidences.filter((c) => c === "low").length / answerConfidences.length;
  const highShare = answerConfidences.filter((c) => c === "high").length / answerConfidences.length;
  const answerCap: Confidence = lowShare > 0.5 ? "low" : highShare >= 0.5 ? "high" : "medium";

  return CONFIDENCE_RANK[coverageCap] <= CONFIDENCE_RANK[answerCap] ? coverageCap : answerCap;
}

export function scoreBand(score: number): { label: string; tone: "good" | "ok" | "weak" } {
  if (score >= 75) return { label: "Strong", tone: "good" };
  if (score >= 50) return { label: "Developing", tone: "ok" };
  return { label: "Needs work", tone: "weak" };
}
