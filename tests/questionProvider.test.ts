import { describe, expect, it } from "vitest";
import { MOCK_QUESTIONS, MOCK_TOPICS } from "@/server/providers/questions/mockData";
import { MockQuestionProvider } from "@/server/providers/questions/mockProvider";

const provider = new MockQuestionProvider();
const RANK = { easy: 0, medium: 1, hard: 2 } as const;

describe("mock question provider", () => {
  it("exposes every topic with per-difficulty counts", async () => {
    const catalog = await provider.getCatalog();
    expect(catalog.topics.map((t) => t.id)).toEqual(MOCK_TOPICS.map((t) => t.id));
    const react = catalog.topics.find((t) => t.id === "react")!;
    expect(react.counts).toEqual({ easy: 3, medium: 3, hard: 3 });
    for (const role of catalog.roles) {
      for (const topicId of role.topicIds) expect(MOCK_TOPICS.some((t) => t.id === topicId)).toBe(true);
    }
  });

  it("has unique ids and an answer key for every question", () => {
    expect(new Set(MOCK_QUESTIONS.map((q) => q.id)).size).toBe(MOCK_QUESTIONS.length);
    for (const question of MOCK_QUESTIONS) expect(question.expectedPoints.length).toBeGreaterThanOrEqual(3);
  });

  it("balances questions across the selected topics", async () => {
    const { questions, notice } = await provider.selectQuestions({
      topicIds: ["react", "sql", "dsa"], difficulty: null, count: 6,
    });
    expect(notice).toBeNull();
    expect(questions).toHaveLength(6);
    for (const topic of ["react", "sql", "dsa"]) {
      expect(questions.filter((q) => q.topic === topic)).toHaveLength(2);
    }
    expect(new Set(questions.map((q) => q.id)).size).toBe(6);
  });

  it("orders the interview from easy to hard", async () => {
    const { questions } = await provider.selectQuestions({ topicIds: ["react"], difficulty: null, count: 9 });
    const ranks = questions.map((q) => RANK[q.difficulty]);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });

  it("honours the difficulty when enough questions exist", async () => {
    const { questions, notice } = await provider.selectQuestions({
      topicIds: ["react", "sql"], difficulty: "hard", count: 5,
    });
    expect(questions.every((q) => q.difficulty === "hard")).toBe(true);
    expect(notice).toBeNull();
  });

  it("fills from the nearest difficulty and says so when a level runs out", async () => {
    const { questions, notice } = await provider.selectQuestions({
      topicIds: ["sql"], difficulty: "hard", count: 5,
    });
    expect(questions).toHaveLength(5);
    expect(questions.filter((q) => q.difficulty === "hard")).toHaveLength(3);
    expect(questions.filter((q) => q.difficulty === "medium")).toHaveLength(2);
    expect(notice).toMatch(/different difficulty/);
  });

  it("returns fewer questions, with a notice, when the pool is too small", async () => {
    const { questions, notice } = await provider.selectQuestions({
      topicIds: ["projects"], difficulty: null, count: 10,
    });
    expect(questions).toHaveLength(4);
    expect(notice).toMatch(/Only 4 questions are available/);
  });
});
