import type { Difficulty } from "@/shared/types";
import { DIFFICULTIES } from "@/shared/types";
import { MOCK_QUESTIONS, MOCK_ROLES, MOCK_TOPICS } from "./mockData";
import type {
  QuestionCatalog,
  QuestionProvider,
  SelectQuestionsRequest,
  SelectedQuestions,
  SourceQuestion,
} from "./types";

const DIFFICULTY_RANK: Record<Difficulty, number> = { easy: 0, medium: 1, hard: 2 };

function shuffle<T>(items: T[], random: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j] as T, copy[i] as T];
  }
  return copy;
}

/**
 * Serves questions from the in-repo mock dataset.
 *
 * Selection rules:
 *  - questions are drawn round-robin across the selected topics, so a
 *    multi-topic interview is balanced rather than dominated by one topic;
 *  - when a difficulty is chosen and a topic runs out of questions at that
 *    level, the nearest other level is used and the caller is told;
 *  - the final order is easy to hard, so the interview warms up.
 */
export class MockQuestionProvider implements QuestionProvider {
  readonly name = "mock-dataset";
  readonly isMock = true;

  constructor(
    private readonly questions: SourceQuestion[] = MOCK_QUESTIONS,
    private readonly random: () => number = Math.random,
  ) {}

  async getCatalog(): Promise<QuestionCatalog> {
    const topics = MOCK_TOPICS.map((topic) => ({
      ...topic,
      counts: Object.fromEntries(
        DIFFICULTIES.map((difficulty) => [
          difficulty,
          this.questions.filter((q) => q.topic === topic.id && q.difficulty === difficulty).length,
        ]),
      ) as Record<Difficulty, number>,
    }));
    return { roles: MOCK_ROLES, topics };
  }

  async selectQuestions(request: SelectQuestionsRequest): Promise<SelectedQuestions> {
    const { topicIds, difficulty, count } = request;

    // Per topic: preferred difficulty first (shuffled), then nearest levels.
    const queues = topicIds.map((topicId) => {
      const pool = this.questions.filter((q) => q.topic === topicId);
      if (difficulty === null) return shuffle(pool, this.random);
      const distance = (q: SourceQuestion) =>
        Math.abs(DIFFICULTY_RANK[q.difficulty] - DIFFICULTY_RANK[difficulty]);
      return shuffle(pool, this.random).sort((a, b) => distance(a) - distance(b));
    });

    const picked: SourceQuestion[] = [];
    while (picked.length < count && queues.some((queue) => queue.length > 0)) {
      for (const queue of queues) {
        if (picked.length >= count) break;
        const next = queue.shift();
        if (next) picked.push(next);
      }
    }

    const notices: string[] = [];
    if (picked.length < count) {
      notices.push(
        `Only ${picked.length} question${picked.length === 1 ? " is" : "s are"} available for this selection, so the interview has ${picked.length} instead of ${count}.`,
      );
    }
    if (difficulty !== null) {
      const offLevel = picked.filter((q) => q.difficulty !== difficulty).length;
      if (offLevel > 0) {
        notices.push(
          `${offLevel} question${offLevel === 1 ? " is" : "s are"} at a different difficulty because there were not enough ${difficulty} questions for the selected topics.`,
        );
      }
    }

    const ordered = [...picked].sort(
      (a, b) => DIFFICULTY_RANK[a.difficulty] - DIFFICULTY_RANK[b.difficulty],
    );
    return { questions: ordered, notice: notices.length > 0 ? notices.join(" ") : null };
  }
}
