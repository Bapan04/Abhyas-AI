import type { Difficulty, QuestionKind, RoleDTO, TopicDTO } from "@/shared/types";

/**
 * The integration boundary with MargdarshakAI's question generation.
 *
 * MargdarshakAI produces questions with a text, category, difficulty and
 * topic. No documented API was provided for the assignment, so the rest of
 * the app depends only on this interface. Replacing the mock dataset with the
 * real product means implementing `QuestionProvider` once and returning it
 * from `getQuestionProvider()`; no other file changes.
 */

export interface SourceQuestion {
  /** Stable id in the source system, stored on the session for traceability. */
  id: string;
  text: string;
  /** MargdarshakAI category: Resume, Job Description, Company, HR, Behavioral, Projects. */
  category: string;
  /** Topic id, e.g. "react". */
  topic: string;
  difficulty: Difficulty;
  kind: QuestionKind;
  /**
   * Points a good answer should cover. Used as the answer key during
   * evaluation and never sent to the browser while the interview is running.
   */
  expectedPoints: string[];
}

export interface QuestionCatalog {
  roles: RoleDTO[];
  topics: TopicDTO[];
}

export interface SelectQuestionsRequest {
  topicIds: string[];
  /** null = mixed difficulty. */
  difficulty: Difficulty | null;
  count: number;
}

export interface SelectedQuestions {
  questions: SourceQuestion[];
  /** Human-readable note when the request could not be met exactly. */
  notice: string | null;
}

export interface QuestionProvider {
  readonly name: string;
  readonly isMock: boolean;
  getCatalog(): Promise<QuestionCatalog>;
  selectQuestions(request: SelectQuestionsRequest): Promise<SelectedQuestions>;
}
