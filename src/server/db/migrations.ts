/**
 * Ordered, append-only schema migrations. Each entry runs once, inside a
 * transaction, and is recorded in `schema_migrations`.
 *
 * Conventions: ids are UUID text, timestamps are ISO-8601 UTC text, JSON
 * columns hold arrays/objects serialised by the repository, and every
 * status-like column has a CHECK constraint.
 *
 * Row level security is switched on for every table and no policy is added.
 * The app connects as the table owner, which is not subject to it. Hosted
 * Postgres services such as Supabase also publish tables through an HTTP API
 * for browser clients; with no policy, that API can read and write nothing.
 */
export const MIGRATIONS: { id: number; name: string; sql: string }[] = [
  {
    id: 1,
    name: "initial_schema",
    sql: `
      CREATE TABLE interview_sessions (
        id                    TEXT PRIMARY KEY,
        candidate_id          TEXT NOT NULL,
        -- Supplied by the client so a retried "create" returns the same session.
        client_request_id     TEXT NOT NULL UNIQUE,
        role                  TEXT,
        topics                TEXT NOT NULL,
        -- NULL means "mixed": no difficulty filter.
        difficulty            TEXT CHECK (difficulty IN ('easy','medium','hard')),
        question_count        INTEGER NOT NULL CHECK (question_count > 0),
        question_source       TEXT NOT NULL,
        notice                TEXT,
        status                TEXT NOT NULL DEFAULT 'created'
                              CHECK (status IN ('created','in_progress','completed',
                                                'evaluating','evaluated','evaluation_failed')),
        end_reason            TEXT CHECK (end_reason IN ('finished','ended_early')),
        -- Evaluation lock: who is running, since when, how many attempts.
        evaluation_started_at TEXT,
        evaluation_attempts   INTEGER NOT NULL DEFAULT 0,
        evaluation_error      TEXT,
        created_at            TEXT NOT NULL,
        started_at            TEXT,
        ended_at              TEXT,
        updated_at            TEXT NOT NULL
      );
      CREATE INDEX idx_sessions_candidate ON interview_sessions (candidate_id, created_at DESC);

      -- A snapshot of each question in interview order. The session keeps
      -- working (and the report stays stable) even if the question provider
      -- changes or is unavailable later.
      CREATE TABLE session_questions (
        id                 TEXT PRIMARY KEY,
        session_id         TEXT NOT NULL REFERENCES interview_sessions(id) ON DELETE CASCADE,
        position           INTEGER NOT NULL CHECK (position >= 0),
        source_question_id TEXT NOT NULL,
        text               TEXT NOT NULL,
        category           TEXT NOT NULL,
        topic              TEXT NOT NULL,
        difficulty         TEXT NOT NULL CHECK (difficulty IN ('easy','medium','hard')),
        kind               TEXT NOT NULL CHECK (kind IN ('technical','behavioral')),
        -- Answer key used for evaluation. Never sent to the browser mid-interview.
        expected_points    TEXT NOT NULL DEFAULT '[]',
        status             TEXT NOT NULL DEFAULT 'pending'
                           CHECK (status IN ('pending','answered','skipped')),
        asked_at           TEXT,
        resolved_at        TEXT,
        UNIQUE (session_id, position)
      );

      -- At most one answer per question: saving again overwrites (upsert).
      CREATE TABLE answers (
        id                  TEXT PRIMARY KEY,
        session_question_id TEXT NOT NULL UNIQUE REFERENCES session_questions(id) ON DELETE CASCADE,
        transcript          TEXT NOT NULL,
        transcript_source   TEXT NOT NULL CHECK (transcript_source IN ('server_stt','browser_stt','typed')),
        -- 1 when the candidate corrected the transcript by hand.
        edited              INTEGER NOT NULL DEFAULT 0 CHECK (edited IN (0,1)),
        duration_ms         INTEGER,
        revision            INTEGER NOT NULL DEFAULT 1,
        created_at          TEXT NOT NULL,
        updated_at          TEXT NOT NULL
      );

      -- Kept apart from answers so re-running evaluation never touches a transcript.
      CREATE TABLE answer_evaluations (
        id                TEXT PRIMARY KEY,
        answer_id         TEXT NOT NULL UNIQUE REFERENCES answers(id) ON DELETE CASCADE,
        status            TEXT NOT NULL CHECK (status IN ('evaluated','not_evaluable','failed')),
        -- 0-100. NULL unless status = 'evaluated': no number without a basis.
        score             DOUBLE PRECISION CHECK (score IS NULL OR (score >= 0 AND score <= 100)),
        criterion_scores  TEXT,
        confidence        TEXT CHECK (confidence IN ('high','medium','low')),
        feedback          TEXT,
        strengths         TEXT NOT NULL DEFAULT '[]',
        improvements      TEXT NOT NULL DEFAULT '[]',
        missed_points     TEXT NOT NULL DEFAULT '[]',
        unreliable_reason TEXT,
        error             TEXT,
        provider          TEXT NOT NULL,
        model             TEXT NOT NULL,
        created_at        TEXT NOT NULL,
        updated_at        TEXT NOT NULL,
        CHECK ((status = 'evaluated') = (score IS NOT NULL))
      );

      CREATE TABLE session_reports (
        session_id          TEXT PRIMARY KEY REFERENCES interview_sessions(id) ON DELETE CASCADE,
        overall_score       DOUBLE PRECISION CHECK (overall_score IS NULL OR (overall_score >= 0 AND overall_score <= 100)),
        confidence          TEXT NOT NULL CHECK (confidence IN ('high','medium','low')),
        summary             TEXT NOT NULL,
        summary_source      TEXT NOT NULL CHECK (summary_source IN ('llm','derived')),
        strengths           TEXT NOT NULL DEFAULT '[]',
        improvements        TEXT NOT NULL DEFAULT '[]',
        criteria_averages   TEXT,
        total_questions     INTEGER NOT NULL,
        answered_count      INTEGER NOT NULL,
        skipped_count       INTEGER NOT NULL,
        evaluated_count     INTEGER NOT NULL,
        not_evaluable_count INTEGER NOT NULL,
        failed_count        INTEGER NOT NULL,
        provider            TEXT NOT NULL,
        model               TEXT NOT NULL,
        created_at          TEXT NOT NULL,
        updated_at          TEXT NOT NULL
      );

      ALTER TABLE interview_sessions ENABLE ROW LEVEL SECURITY;
      ALTER TABLE session_questions  ENABLE ROW LEVEL SECURITY;
      ALTER TABLE answers            ENABLE ROW LEVEL SECURITY;
      ALTER TABLE answer_evaluations ENABLE ROW LEVEL SECURITY;
      ALTER TABLE session_reports    ENABLE ROW LEVEL SECURITY;
    `,
  },
];
