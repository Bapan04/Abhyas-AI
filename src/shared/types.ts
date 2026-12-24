/**
 * Types shared by the browser and the server. These are the API contract:
 * route handlers return them and the client consumes them.
 */

export const DIFFICULTIES = ["easy", "medium", "hard"] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

export type QuestionKind = "technical" | "behavioral";

export type SessionStatus =
  | "created"
  | "in_progress"
  | "completed"
  | "evaluating"
  | "evaluated"
  | "evaluation_failed";

export type QuestionStatus = "pending" | "answered" | "skipped";

export const TRANSCRIPT_SOURCES = ["server_stt", "browser_stt", "typed"] as const;
export type TranscriptSource = (typeof TRANSCRIPT_SOURCES)[number];

export type EvaluationStatus = "evaluated" | "not_evaluable" | "failed";
export type Confidence = "high" | "medium" | "low";

export const CRITERION_KEYS = ["accuracy", "depth", "relevance", "clarity", "communication"] as const;
export type CriterionKey = (typeof CRITERION_KEYS)[number];
export type CriterionScores = Record<CriterionKey, number>;

// ---- Catalog ---------------------------------------------------------------

export interface TopicDTO {
  id: string;
  label: string;
  kind: QuestionKind;
  /** Category name as used by MargdarshakAI's question generator. */
  category: string;
  counts: Record<Difficulty, number>;
}

export interface RoleDTO {
  id: string;
  label: string;
  description: string;
  topicIds: string[];
}

export type SpeechMode = "server" | "browser";

export interface CatalogDTO {
  roles: RoleDTO[];
  topics: TopicDTO[];
  limits: { minQuestions: number; maxQuestions: number; defaultQuestions: number };
  questionSource: { name: string; isMock: boolean };
  voice: { stt: SpeechMode; tts: SpeechMode };
  evaluator: { provider: string; model: string; isHeuristic: boolean };
}

// ---- Sessions --------------------------------------------------------------

export interface AnswerDTO {
  transcript: string;
  source: TranscriptSource;
  edited: boolean;
  durationMs: number | null;
  revision: number;
  updatedAt: string;
}

export interface SessionQuestionDTO {
  id: string;
  position: number;
  text: string;
  category: string;
  topic: string;
  difficulty: Difficulty;
  kind: QuestionKind;
  status: QuestionStatus;
  answer: AnswerDTO | null;
}

export interface SessionProgress {
  total: number;
  answered: number;
  skipped: number;
  pending: number;
}

export interface SessionDTO {
  id: string;
  role: string | null;
  topics: string[];
  /** null means "mixed": no difficulty filter was applied. */
  difficulty: Difficulty | null;
  questionCount: number;
  questionSource: string;
  status: SessionStatus;
  endReason: "finished" | "ended_early" | null;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
  questions: SessionQuestionDTO[];
  progress: SessionProgress;
  /** Set when fewer questions matched the filters than were requested. */
  notice?: string;
}

export interface SessionListItemDTO {
  id: string;
  role: string | null;
  topics: string[];
  difficulty: Difficulty | null;
  questionCount: number;
  status: SessionStatus;
  createdAt: string;
  endedAt: string | null;
  answered: number;
  overallScore: number | null;
}

// ---- Report ----------------------------------------------------------------

export interface AnswerEvaluationDTO {
  status: EvaluationStatus;
  /** 0-100. Null unless status is "evaluated". */
  score: number | null;
  criterionScores: CriterionScores | null;
  confidence: Confidence | null;
  feedback: string | null;
  strengths: string[];
  improvements: string[];
  missedPoints: string[];
  /** Why the answer could not be scored (not_evaluable / failed). */
  reason: string | null;
}

export interface ReportQuestionDTO {
  id: string;
  position: number;
  text: string;
  category: string;
  topic: string;
  difficulty: Difficulty;
  kind: QuestionKind;
  status: QuestionStatus;
  answer: AnswerDTO | null;
  evaluation: AnswerEvaluationDTO | null;
}

export interface ReportSummaryDTO {
  /** 0-100. Null when no answer could be evaluated. */
  overallScore: number | null;
  confidence: Confidence;
  summary: string;
  /** "llm" = written by the model; "derived" = built from the scores by code. */
  summarySource: "llm" | "derived";
  strengths: string[];
  improvements: string[];
  criteriaAverages: CriterionScores | null;
  counts: {
    total: number;
    answered: number;
    skipped: number;
    unattempted: number;
    evaluated: number;
    notEvaluable: number;
    failed: number;
  };
  evaluator: { provider: string; model: string; isHeuristic: boolean };
  generatedAt: string;
}

export interface ReportDTO {
  session: Omit<SessionDTO, "questions" | "progress" | "notice">;
  /** Progress of the evaluation run, for the "evaluating" state. */
  evaluation: { total: number; done: number; error: string | null };
  report: ReportSummaryDTO | null;
  questions: ReportQuestionDTO[];
}

// ---- Errors ----------------------------------------------------------------

export interface ApiErrorBody {
  error: { code: string; message: string };
}
