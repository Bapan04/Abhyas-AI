import { describe, expect, it } from "vitest";
import {
  RUBRIC,
  averageCriteria,
  clampCriterion,
  computeAnswerScore,
  countWords,
  normalizeScores,
  overallConfidence,
} from "@/shared/rubric";

describe("rubric", () => {
  it("has weights that sum to 1 for each question kind", () => {
    for (const kind of ["technical", "behavioral"] as const) {
      const total = RUBRIC.reduce((sum, c) => sum + c.weight[kind], 0);
      expect(total).toBeCloseTo(1, 10);
    }
  });

  it("computes a weighted 0-100 score", () => {
    const perfect = { accuracy: 10, depth: 10, relevance: 10, clarity: 10, communication: 10 };
    const zero = { accuracy: 0, depth: 0, relevance: 0, clarity: 0, communication: 0 };
    expect(computeAnswerScore(perfect, "technical")).toBe(100);
    expect(computeAnswerScore(zero, "behavioral")).toBe(0);
    // 8*.30 + 6*.25 + 9*.20 + 7*.15 + 7*.10 = 7.45 -> 74.5
    expect(
      computeAnswerScore({ accuracy: 8, depth: 6, relevance: 9, clarity: 7, communication: 7 }, "technical"),
    ).toBe(74.5);
  });

  it("weights accuracy more for technical questions than behavioral ones", () => {
    const accurateOnly = { accuracy: 10, depth: 0, relevance: 0, clarity: 0, communication: 0 };
    expect(computeAnswerScore(accurateOnly, "technical")).toBeGreaterThan(
      computeAnswerScore(accurateOnly, "behavioral"),
    );
  });

  it("clamps out-of-range and non-numeric model output", () => {
    expect(clampCriterion(14)).toBe(10);
    expect(clampCriterion(-3)).toBe(0);
    expect(clampCriterion(7.6)).toBe(8);
    expect(clampCriterion("9")).toBe(0);
    expect(clampCriterion(Number.NaN)).toBe(0);
    expect(normalizeScores({ accuracy: 99 })).toEqual({
      accuracy: 10, depth: 0, relevance: 0, clarity: 0, communication: 0,
    });
  });

  it("averages criteria and returns null for no data", () => {
    expect(averageCriteria([])).toBeNull();
    const avg = averageCriteria([
      { accuracy: 8, depth: 6, relevance: 8, clarity: 6, communication: 6 },
      { accuracy: 6, depth: 6, relevance: 7, clarity: 8, communication: 6 },
    ]);
    expect(avg).toEqual({ accuracy: 7, depth: 6, relevance: 7.5, clarity: 7, communication: 6 });
  });

  it("counts words", () => {
    expect(countWords("   ")).toBe(0);
    expect(countWords("one  two\nthree")).toBe(3);
  });

  it("lowers overall confidence when few questions were scored", () => {
    const high = ["high", "high", "high", "high", "high"] as const;
    expect(overallConfidence({ totalQuestions: 5, evaluatedCount: 5, answerConfidences: [...high] })).toBe("high");
    expect(overallConfidence({ totalQuestions: 5, evaluatedCount: 3, answerConfidences: ["high", "high", "high"] })).toBe("medium");
    expect(overallConfidence({ totalQuestions: 5, evaluatedCount: 1, answerConfidences: ["high"] })).toBe("low");
    expect(overallConfidence({ totalQuestions: 5, evaluatedCount: 0, answerConfidences: [] })).toBe("low");
  });

  it("is capped by weak per-answer confidence even with full coverage", () => {
    expect(
      overallConfidence({ totalQuestions: 3, evaluatedCount: 3, answerConfidences: ["low", "low", "high"] }),
    ).toBe("low");
  });
});
