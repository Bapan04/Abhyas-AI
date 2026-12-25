# Architecture — Abhyas AI (AI Voice Mock Interview)

This document is the design the code was built from. It covers requirements, the
component layout, data flow, the data model, the API contract, the state machines,
reliability and security decisions, and the trade-offs behind each choice.

---

## 1. Requirements

### Functional (from the assignment brief)

| # | Requirement | Where it lives |
|---|---|---|
| A1 | Pick a target role and/or several topics | `/setup`, `GET /api/catalog` |
| A2 | Optional difficulty and question count | `/setup`, `POST /api/sessions` |
| A3 | Clear summary before starting | Pre-start screen on `/interview/[id]` |
| B1 | One question at a time, read aloud (TTS) | `useSpeaker`, `POST /api/tts` |
| B2 | Mic capture → transcript (STT), transcript visible | `useAnswerCapture`, `POST /api/stt` |
| B3 | Repeat, start/stop, submit, skip, end | Interview room controls |
| B4 | Ready / Speaking / Listening / Processing states, no duplicate submits | Client phase machine + idempotent APIs |
| B5 | Mic denied, no device, network loss, speech-service failure | `voiceErrors.ts`, typed-answer fallback, drafts |
| C1 | Per-answer evaluation on accuracy, depth, clarity, relevance, communication | `evaluationService`, `rubric.ts` |
| C2 | Structured report: questions, transcripts, feedback, scores, summary, strengths, improvements | `/report/[id]`, `GET /api/sessions/:id/report` |
| C3 | Explain criteria; say so when an answer cannot be judged | Rubric panel, `not_evaluable` status |
| C4 | Report survives refresh | Postgres + anonymous candidate cookie |

### Non-functional

- **Reliability over features.** A candidate must never lose an answer because a
  provider, the network or the tab failed.
- **Secrets stay on the server.** The browser never sees a provider key.
- **Runs with zero keys.** A reviewer can clone, `npm install`, `npm run dev` and
  complete an interview. Keys upgrade quality; they are not a prerequisite.
- **Small, readable codebase** sized for an 8–12 hour take-home.

### Out of scope (deliberately)

- Rebuilding MargdarshakAI's readiness report or question generation (the brief
  forbids it). Questions come through an adapter.
- Accounts and login. Ownership is an anonymous, httpOnly device cookie.
- Real-time duplex conversation (barge-in, follow-up questions).

---

## 2. High-level design

```mermaid
flowchart LR
  subgraph Browser["Browser (Next.js client components)"]
    UI[Pages: Home · Setup · Interview · Report]
    SPK[useSpeaker<br/>TTS playback]
    CAP[useAnswerCapture<br/>mic + live transcript]
    DRAFT[(localStorage<br/>answer drafts)]
    UI --> SPK
    UI --> CAP
    UI --> DRAFT
  end

  subgraph Server["Next.js server (Node runtime)"]
    API[Route handlers<br/>/api/*]
    SVC[Services<br/>session · evaluation · report]
    REPO[Repository<br/>SQL only]
    QP[QuestionProvider<br/>adapter]
    EV[AnswerEvaluator<br/>adapter]
    SP[SpeechProvider<br/>adapter]
    API --> SVC
    SVC --> REPO
    SVC --> QP
    SVC --> EV
    API --> SP
  end

  DB[(Postgres<br/>hosted or embedded)]
  REPO --> DB

  subgraph External["External services (keys only on server)"]
    CLAUDE[Claude API<br/>evaluation]
    OAI[OpenAI-compatible API<br/>STT · TTS · optional LLM]
    MARG[MargdarshakAI<br/>question generation]
  end

  UI -- "fetch JSON" --> API
  CAP -- "audio blob" --> API
  EV --> CLAUDE
  EV -.-> OAI
  SP --> OAI
  QP -. "no documented API yet → mock dataset" .-> MARG

  WS[Web Speech API<br/>built into the browser]
  SPK -. fallback .-> WS
  CAP -. fallback / live preview .-> WS
```

**One deployable unit.** Next.js serves the UI and the API from one process, so
there is no CORS, one build and one container. The layering inside the server is
strict and one-directional:

```
route handler → service → repository → Postgres
                   ↘ provider adapters (questions, LLM, speech)
```

- **Route handlers** parse and validate input (zod), resolve the candidate, call
  one service function, and map errors to HTTP. No SQL, no provider calls.
- **Services** hold the business rules: session state machine, question
  selection, evaluation orchestration, score aggregation.
- **Repository** is the only place that writes SQL.
- **Provider adapters** are the only place that knows a vendor's wire format.

### Source layout

```
src/
  app/                    pages + API route handlers (thin)
  components/             UI primitives and feature components
  client/                 browser-only: API client, voice hooks, drafts
  shared/                 types, zod schemas, rubric — imported by both sides
  server/
    env.ts                validated environment
    http/                 error mapping, candidate cookie, rate limit
    db/                   connection, migrations
    repositories/         SQL
    services/             business logic
    providers/
      questions/          QuestionProvider + mock dataset
      llm/                AnswerEvaluator: Claude, OpenAI-compatible, heuristic
      speech/             STT + TTS over an OpenAI-compatible API
tests/                    vitest: services, scoring, failure/recovery
```

---

## 3. The question-provider boundary

MargdarshakAI generates questions with `text`, `category`, `difficulty` and
`topic`. No documented API or integration endpoint was provided, and the brief
forbids reverse-engineering private endpoints, so the app talks to an interface:

```ts
interface QuestionProvider {
  readonly name: string;      // stored on every session for traceability
  readonly isMock: boolean;
  getCatalog(): Promise<QuestionCatalog>;
  selectQuestions(req: { topics; difficulty; count }): Promise<SelectedQuestions>;
}
```

`MockQuestionProvider` implements it over a hand-written dataset that mirrors the
MargdarshakAI shape and categories (Job Description, Behavioral, HR, Projects).
Swapping in the real product means writing one class and changing one line in
`providers/questions/index.ts`.

Two decisions keep the boundary honest:

1. **Questions are snapshotted into the session.** `session_questions` stores the
   text, category, topic, difficulty and expected points at creation time. A
   report never changes because the upstream question bank changed, and the
   interview keeps working if the provider is down mid-session.
2. **The answer key never reaches the browser during the interview.** Expected
   points are used server-side for evaluation and only shown in the report.

---

## 4. Voice pipeline

### Text-to-speech (interviewer voice)

```mermaid
flowchart LR
  Q[Question text] --> D{Server TTS configured?}
  D -- yes --> S[POST /api/tts → audio/mpeg] --> P[HTMLAudioElement]
  S -- "error / timeout" --> W
  D -- no --> W[speechSynthesis<br/>sentence-chunked]
  W -- unavailable --> T[Silent mode:<br/>question stays on screen]
```

### Speech-to-text (candidate answer)

```mermaid
flowchart LR
  M[Microphone] --> D{Server STT configured?}
  D -- yes --> R[MediaRecorder<br/>1s chunks] --> U[POST /api/stt] --> F[Final transcript]
  D -- yes --> L[SpeechRecognition<br/>live preview, desktop]
  U -- "fails twice" --> L2[Use live preview text<br/>flagged for review]
  U -- "fails, no preview" --> K[Keep audio in memory<br/>Retry / type instead]
  D -- no --> B[SpeechRecognition<br/>interim + final] --> F
  D -- "no API at all" --> TY[Typed answer]
```

The transcript always lands in an **editable review box** before submission. STT
makes mistakes; the candidate sees exactly what will be evaluated and can fix it.
An edited transcript is flagged (`edited = 1`) so the report is transparent.

### Client phase machine (one question)

```mermaid
stateDiagram-v2
  [*] --> Gate: page load / refresh
  Gate --> Speaking: Begin / Resume (user gesture unlocks audio)
  Speaking --> Ready: question finished or stopped
  Ready --> Speaking: Repeat question
  Ready --> Listening: Start answer
  Listening --> Processing: Stop
  Processing --> Review: transcript ready
  Processing --> Ready: capture failed (guidance shown)
  Ready --> Review: Type instead / restored draft
  Review --> Listening: Re-record
  Review --> Saving: Submit
  Saving --> Speaking: saved → next question
  Saving --> Review: save failed (draft kept, retry)
  Ready --> Saving: Skip
  Saving --> [*]: last question → report
```

Why a **gate**: browsers block audio playback until a user gesture. A hard
refresh mid-interview therefore always lands on a "Resume interview" screen,
which doubles as the pre-start summary required by the brief.

---

## 5. Session lifecycle (server)

```mermaid
stateDiagram-v2
  [*] --> created: POST /sessions
  created --> in_progress: POST /start
  in_progress --> completed: last question resolved, or POST /end
  created --> completed: POST /end (nothing answered)
  completed --> evaluating: POST /evaluate (atomic claim)
  evaluating --> evaluated: run finished
  evaluating --> evaluation_failed: every call failed / crash
  evaluation_failed --> evaluating: retry
  evaluated --> evaluating: retry failed answers only
  evaluating --> evaluating: stale lock (>3 min) re-claimed
```

Each question is `pending → answered | skipped`. "Current question" is derived
(first pending by position), never stored, so it cannot drift.

---

## 6. Data model

```mermaid
erDiagram
  interview_sessions ||--o{ session_questions : "ordered snapshot"
  session_questions ||--o| answers : "at most one"
  answers ||--o| answer_evaluations : "at most one"
  interview_sessions ||--o| session_reports : "one"

  interview_sessions {
    text id PK
    text candidate_id
    text client_request_id UK
    text role
    text topics "JSON array"
    text difficulty "null = mixed"
    int  question_count
    text question_source
    text status
    text end_reason
    text evaluation_started_at
    int  evaluation_attempts
    text evaluation_error
    text created_at
    text started_at
    text ended_at
  }
  session_questions {
    text id PK
    text session_id FK
    int  position "UNIQUE with session_id"
    text source_question_id
    text text
    text category
    text topic
    text difficulty
    text kind
    text expected_points "JSON, server-only"
    text status
    text asked_at
    text resolved_at
  }
  answers {
    text id PK
    text session_question_id FK "UNIQUE"
    text transcript
    text transcript_source
    int  edited
    int  duration_ms
    int  revision
    text created_at
    text updated_at
  }
  answer_evaluations {
    text id PK
    text answer_id FK "UNIQUE"
    text status "evaluated | not_evaluable | failed"
    real score "0-100, null unless evaluated"
    text criterion_scores "JSON"
    text confidence
    text feedback
    text strengths
    text improvements
    text missed_points
    text unreliable_reason
    text error
    text provider
    text model
  }
  session_reports {
    text session_id PK
    real overall_score "null when nothing could be scored"
    text confidence
    text summary
    text summary_source "llm | derived"
    text strengths
    text improvements
    text criteria_averages
    int  counts "answered/skipped/evaluated/…"
    text provider
    text model
  }
```

Key choices:

- **`UNIQUE(session_id, position)`** makes question order a database guarantee.
- **`UNIQUE(session_question_id)` on answers** turns "submit answer" into an
  upsert. A double-click, a retry after a timeout, or two tabs can never create
  two answers; the row's `revision` counts rewrites.
- **`client_request_id UNIQUE`** makes session creation idempotent the same way.
- **Evaluation is a separate table from the answer**, so re-running evaluation
  never touches captured transcripts, and a failed evaluation is a row with
  `status = 'failed'` rather than a missing one.
- **`score` is nullable on purpose.** `not_evaluable` and `failed` rows carry a
  reason instead of a number, and the report's `overall_score` is null when
  nothing could be scored.
- **CHECK constraints** on every status/enum column: bad states are rejected by
  the database, not only by TypeScript.
- **Timestamps** are ISO-8601 UTC strings on every lifecycle step.
- **Postgres**, reached through one small interface in `src/server/db/client.ts`
  (`query`, `exec`, `transaction`). With `DATABASE_URL` it is a hosted database
  through the `pg` driver; without it, PGlite runs Postgres inside the process
  and stores it in a folder, so a reviewer needs nothing installed. The same
  SQL runs in both.
- **One statement per write.** Creating a session with its questions, and
  saving an answer with its question status, are each a single statement
  (`WITH … INSERT … `), so they are atomic without a connection held across
  several round trips. Status changes are compare-and-set updates.
- **Hosted-database details:** no named prepared statements (transaction
  poolers do not support them), a small pool per instance, one retry when a
  statement fails because the connection was lost, an advisory lock around
  migrations so instances that start together take turns, and row level
  security on every table so the provider's public HTTP API cannot read them.
- The first version used SQLite. The Vercel deployment showed a local file is
  neither shared nor kept there; the move changed the client and the
  repository only.

---

## 7. API

All responses are JSON. Errors share one envelope:
`{ "error": { "code": "…", "message": "…" } }`.

| Method | Route | Purpose | Idempotent |
|---|---|---|---|
| GET | `/api/health` | Liveness + DB check | ✓ |
| GET | `/api/catalog` | Roles, topics, limits, active voice/LLM providers | ✓ |
| GET | `/api/sessions` | This candidate's sessions (history) | ✓ |
| POST | `/api/sessions` | Create a session, select and snapshot questions | ✓ via `clientRequestId` |
| GET | `/api/sessions/:id` | Session with questions, answers, progress | ✓ |
| POST | `/api/sessions/:id/start` | `created → in_progress` | ✓ |
| PUT | `/api/sessions/:id/questions/:qid/answer` | Save/overwrite the transcript | ✓ upsert |
| POST | `/api/sessions/:id/questions/:qid/skip` | Mark skipped | ✓ |
| POST | `/api/sessions/:id/end` | End early or finish | ✓ |
| POST | `/api/sessions/:id/evaluate` | Start or resume evaluation (returns 202) | ✓ atomic claim |
| GET | `/api/sessions/:id/report` | Report + evaluation progress | ✓ |
| POST | `/api/stt` | `multipart` audio → `{ transcript }` | — |
| POST | `/api/tts` | `{ text }` → `audio/mpeg` | ✓ |

Every state-changing route is safe to repeat. That is what allows the browser
client to retry on timeouts without asking "did the first one land?".

---

## 8. Evaluation design

```mermaid
sequenceDiagram
  participant B as Browser (report page)
  participant A as API
  participant S as evaluationService
  participant L as AnswerEvaluator (LLM)
  participant D as Postgres

  B->>A: POST /sessions/:id/evaluate
  A->>S: requestEvaluation()
  S->>D: UPDATE … SET status='evaluating' WHERE status IN (…)  (atomic claim)
  A-->>B: 202 Accepted
  Note over S: continues after the response (next/server after())
  loop each answered question, 3 at a time
    S->>S: pre-check (too short? → not_evaluable, no LLM call)
    S->>L: evaluateAnswer(question, expected points, transcript)
    L-->>S: scores + feedback | evaluable=false | error after retries
    S->>D: upsert answer_evaluations (persisted immediately)
  end
  S->>L: summarize(all evaluations)
  L-->>S: summary | error → derived summary
  S->>D: upsert session_reports, status='evaluated'
  loop every 2s
    B->>A: GET /sessions/:id/report
    A-->>B: status + progress (n of m) → final report
  end
```

**Rubric.** Five criteria, each scored 0–10 by the evaluator, weighted by
question kind (`src/shared/rubric.ts`):

| Criterion | Technical | Behavioral / HR / Projects |
|---|---|---|
| Accuracy (substance for behavioral) | 30% | 20% |
| Depth | 25% | 25% |
| Relevance | 20% | 25% |
| Clarity | 15% | 15% |
| Communication | 10% | 15% |

Answer score = weighted mean × 10 → 0–100. **Scores are computed by code, not by
the model**: the LLM returns criterion scores and prose; the arithmetic is
deterministic and unit-tested.

**Honesty rules** (requirement C3):

- A transcript under 5 words is `not_evaluable` without calling the LLM.
- The LLM can return `evaluable: false` with a reason (garbled transcript,
  cut-off audio). That is stored as `not_evaluable`, not a low score.
- Provider failure is `failed`, shown as "could not be evaluated — retry", never
  silently scored.
- Overall score = mean over **evaluated** answers only. The report states
  "based on N of M questions" and downgrades confidence when coverage is low.
  With zero evaluated answers there is no overall score at all.
- With no LLM key the heuristic evaluator runs. It is labelled as such in the
  report, always reports `low` confidence, and only measures expected-point
  coverage and answer length.

**Evaluator adapters.** `AnswerEvaluator` has three implementations: Claude
(official SDK, structured outputs validated against a zod schema),
OpenAI-compatible (JSON mode + zod validation), and the heuristic fallback.

---

## 9. Reliability

| Failure | Handling |
|---|---|
| Double-click / duplicate request | Buttons disable while in flight; server upserts; create is keyed by `clientRequestId` |
| Save-answer request times out | Client retries with backoff (safe: upsert). Draft stays in `localStorage` until the server confirms |
| Tab refresh / crash mid-interview | Session + answers are in the DB; unsent transcript is restored from the draft; gate screen resumes at the first pending question |
| Offline | Banner; submit is held; draft kept; resumes when `online` fires |
| Mic permission denied / no device / mic busy | Specific guidance per error + typed-answer fallback |
| Server STT fails | One retry → fall back to live browser transcript → keep audio for manual retry → type instead |
| Server TTS fails or is slow | Abort after timeout → browser `speechSynthesis` → silent mode |
| The request to start the evaluation fails | Report page shows the reason with a retry button and asks again every 10 seconds; answers stay saved |
| Browser speech engine ends without speaking, errors, or never starts | Retry once with the browser's default voice → tell the candidate the question could not be read aloud; question stays on screen |
| Partial transcript (recognition stops early) | Finalised segments are accumulated; recognition auto-restarts; recorder uses 1s chunks |
| LLM timeout / 429 / 5xx | Per-call timeout + bounded retries with backoff and jitter |
| LLM returns malformed JSON | Schema validation; one corrective retry; then `failed` for that answer only |
| Evaluation process dies mid-run | Each answer's result is already persisted; the lock goes stale after 3 minutes and the next `POST /evaluate` resumes only what is missing |
| Two tabs trigger evaluation | Atomic `UPDATE … WHERE status IN (…)` claim: exactly one run |
| Summary call fails | Deterministic summary derived from criterion averages (`summary_source = 'derived'`) |

---

## 10. Security

- Provider keys are read only in `src/server/env.ts`; no `NEXT_PUBLIC_*` secret
  exists. The browser sends audio/text to *our* API, which calls the provider.
- Every route validates input with zod (lengths, enums, counts, UUIDs).
- Sessions are scoped to an anonymous `candidate_id` in an httpOnly, SameSite=Lax
  cookie. Reading another candidate's session returns 404.
- `/api/stt`, `/api/tts` and `/evaluate` are rate-limited per candidate and
  require an owned session, so a public demo cannot be used as a free proxy.
- Uploads are capped (size + MIME allow-list); TTS text is length-capped.
- Errors returned to the client are generic; provider messages and stack traces
  stay in server logs. Transcripts are not logged.
- Security headers: `Permissions-Policy: microphone=(self)`,
  `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`.
- `.env*` is git-ignored; `.env.example` holds names and placeholders only.

---

## 11. Trade-offs and what I would revisit

| Decision | Why | Cost / revisit when |
|---|---|---|
| Next.js full-stack, one process | One deploy, shared types, no CORS | Split the API out if other clients need it |
| Postgres, embedded by default and hosted through `DATABASE_URL` | Zero setup locally, shared and durable when hosted, one SQL dialect | Embedded mode needs a disk and fits one instance; the server certificate is verified only when the provider's CA is supplied |
| In-process evaluation via `after()` | No queue to run for a take-home | A job queue (BullMQ / SQS) once runs must survive deploys |
| Polling the report every 2s | Trivial and robust | SSE if evaluation gets long |
| Browser Web Speech as the default | Free, instant, no key | Chromium/Safari only, accuracy varies; server STT is the quality path |
| Turn-based voice (click to answer) | Predictable, no echo of TTS into the mic | Streaming STT + VAD for a conversational feel |
| Anonymous cookie instead of login | Brief makes auth optional | Add real auth before any multi-device use |
| In-memory rate limiter | Enough for one instance | Per-instance on serverless; a database or Redis-backed limiter when it matters |
| Mock question dataset | No documented upstream API | Replace with the MargdarshakAI adapter when an endpoint exists |
