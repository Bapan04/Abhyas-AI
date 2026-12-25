<img src="docs/brand/abhyas-ai-logo.svg" alt="Abhyas AI" width="260">

# Abhyas AI — AI mock interview with a voice agent

_Abhyas (अभ्यास) is Hindi for practice. The logo is अ, its first letter; the letter outline comes from Noto Sans Devanagari (SIL Open Font License 1.1)._

A candidate picks a role or topics, a voice interviewer asks one question at a
time, the spoken answer is transcribed, and every answer is evaluated into a
structured report that survives a refresh.

Built for the *Full Stack Developer Assignment — AI Mock Interview with a voice
agent*. The full design is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and
the test evidence in [docs/TESTING.md](docs/TESTING.md).

- **Demo URL:** _add after deployment_
- **Demo video:** _add link_

## What it does

| Brief requirement | Where |
|---|---|
| Choose a role or several topics, optional difficulty and question count, summary before starting | `/setup`, then the summary screen at `/interview/:id` |
| Question read aloud (TTS), microphone answer transcribed (STT) and shown | `src/components/InterviewRoom.tsx`, `src/client/useSpeaker.ts`, `src/client/browserSpeech.ts`, `src/client/useAnswerCapture.ts` |
| Repeat, start/stop, submit, skip, end; Ready / Listening / Processing / Speaking states | Interview room status pill and controls |
| No duplicate submissions | Client in-flight guard + idempotent server routes |
| Microphone denied, no device, network loss, speech-service failure | Guided recovery messages, typed-answer fallback, saved drafts |
| Per-answer scores on accuracy, depth, clarity, relevance, communication | `src/shared/rubric.ts`, `src/server/services/evaluationService.ts` |
| Report with transcripts, feedback, overall score, strengths, improvements, criteria explained | `/report/:id` |
| "Say so" when an answer cannot be evaluated reliably | Answers are `evaluated`, `not_evaluable` or `failed`; only the first kind has a score |
| Persistence of sessions, order, transcripts, evaluations, timestamps | Postgres, five tables |

## Quick start

Requires Node.js 20.9 or newer.

```bash
npm install
cp .env.example .env.local   # optional: every variable has a working default
npm run dev                  # http://localhost:3000
```

With no keys set the app still runs end to end: the browser reads the question
and transcribes the answer (Web Speech API, best in Chrome or Edge), and answers
are scored by a clearly labelled keyword estimate instead of an AI model.

Other commands:

```bash
npm test            # 95 unit and service tests (in-memory Postgres, no network)
npm run typecheck
npm run build && npm start
npm run dev:mock-ai # app on :3211 against a local test double for the AI APIs
```

## Environment variables

Names and placeholders only. Copy `.env.example`; never commit a real value.
All of them are read on the server in one file (`src/server/env.ts`). There is
no `NEXT_PUBLIC_` variable, so nothing here reaches the browser bundle.

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | unset | Connection string of a hosted Postgres (Supabase, Neon, Railway). Required on serverless hosts such as Vercel |
| `DATABASE_PASSWORD` | unset | Optional: the database password on its own. `DATABASE_URL` can then be pasted as the dashboard shows it, placeholder included |
| `DATABASE_PATH` | `./data/pg` | Used only when `DATABASE_URL` is unset: folder for the Postgres that runs inside the app |
| `DATABASE_CA_CERT` | unset | Optional CA certificate (PEM) of the database provider, to verify the server |
| `DATABASE_POOL_MAX` | `3` | Database connections kept per server instance |
| `LLM_PROVIDER` | `auto` | `auto`, `anthropic`, `openai` or `heuristic` |
| `ANTHROPIC_API_KEY` | unset | Enables Claude for evaluation |
| `ANTHROPIC_MODEL` | `claude-opus-5-6` | Evaluation model |
| `OPENAI_API_KEY` | unset | Enables server-side STT and TTS, and the LLM when no Anthropic key is set |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | Any OpenAI-compatible API (OpenAI, Groq, a gateway) |
| `OPENAI_LLM_MODEL` | `gpt-4o-mini` | Evaluation model for the OpenAI-compatible provider |
| `STT_PROVIDER` / `TTS_PROVIDER` | `auto` | `auto`, `browser` or `openai` |
| `OPENAI_STT_MODEL`, `OPENAI_TTS_MODEL`, `OPENAI_TTS_VOICE` | `whisper-1`, `tts-1`, `alloy` | Speech models |
| `LLM_TIMEOUT_MS`, `SPEECH_TIMEOUT_MS` | `60000`, `30000` | Upstream deadlines |

Anthropic credentials for local development:

```bash
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
```

On a deployed server use `ANTHROPIC_API_KEY` from the host's secret store.
`claude-opus-5-6` needs an organisation with 30-day data retention; set
`ANTHROPIC_MODEL=claude-opus-5-5` under zero data retention.

## Architecture in one page

```
Browser (Next.js client components)
  setup → interview room → report
  mic capture, speech playback, drafts in localStorage, retrying API client
        │  JSON over HTTPS (same origin, httpOnly candidate cookie)
        ▼
Next.js route handlers (src/app/api)     validation, ownership, rate limits
        ▼
Services (src/server/services)           session state machine, evaluation run
        ▼
Repositories (src/server/repositories)   the only SQL in the codebase
        ▼
Postgres                                 hosted (pg driver) or embedded (PGlite)

Provider adapters (src/server/providers)
  questions/  QuestionProvider  → MockQuestionProvider
  llm/        AnswerEvaluator   → Claude | OpenAI-compatible | heuristic
  speech/     transcribe / synthesize → OpenAI-compatible audio API
```

One Next.js application holds the frontend and the API. Business rules live in
services that do not know about HTTP, and each third party sits behind an
interface, so changing the model vendor or the question source is a one-file
change. Diagrams, state machines and the reasoning are in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

### MargdarshakAI integration boundary

The brief says not to rebuild question generation and not to reverse-engineer
private endpoints. I had no documented MargdarshakAI API and no account access,
so the question source is an isolated adapter:

- `src/server/providers/questions/types.ts` defines `QuestionProvider`
  (`getCatalog()` and `selectQuestions()`), returning the brief's fields: text,
  category, difficulty, topic, plus optional expected points.
- `MockQuestionProvider` serves a small synthetic dataset
  (`mockData.ts`: 9 topics, 69 questions, 4 roles).
- `providers/questions/index.ts` is the only place that chooses the provider. A
  `MargdarshakQuestionProvider` that calls the real API would be registered
  there; nothing else changes.

Assumptions: questions can be fetched by topic and difficulty before the
interview starts; an answer key is optional (evaluation works without one).
Selected questions are copied into `session_questions`, so a report stays
correct even if the upstream question bank changes later. Expected points are
never sent to the browser during an interview.

## API routes

All responses are JSON; errors are `{ "error": { "code", "message" } }`.

| Method | Route | Purpose |
|---|---|---|
| GET | `/api/health` | Liveness and database check |
| GET | `/api/catalog` | Roles, topics, limits, active providers |
| GET | `/api/sessions` | This browser's interviews |
| POST | `/api/sessions` | Create an interview (idempotent on `clientRequestId`) |
| GET | `/api/sessions/:id` | Interview with questions, answers, progress |
| POST | `/api/sessions/:id/start` | Begin the interview |
| PUT | `/api/sessions/:id/questions/:qid/answer` | Save or replace a transcript |
| POST | `/api/sessions/:id/questions/:qid/skip` | Skip a question |
| POST | `/api/sessions/:id/end` | End early or finish |
| POST | `/api/sessions/:id/evaluate` | Start or resume evaluation (202) |
| GET | `/api/sessions/:id/report` | Report and evaluation progress |
| POST | `/api/stt` | Multipart audio to `{ transcript }` |
| POST | `/api/tts` | `{ text }` to `audio/mpeg` |

Every state-changing route can be repeated safely, which is what lets the
client retry after a timeout.

## Database schema

Postgres, created by `src/server/db/migrations.ts` on first start.

| Table | Holds | Notes |
|---|---|---|
| `interview_sessions` | Role, topics, difficulty, status, start/end times, evaluation lock | `client_request_id` is unique: a repeated create returns the same session |
| `session_questions` | Snapshot of each question with its `position` | `UNIQUE(session_id, position)` keeps the order; status `pending`, `answered` or `skipped` |
| `answers` | Transcript, source (`server_stt`, `browser_stt`, `typed`), edited flag, duration, revision | One per question (`UNIQUE(session_question_id)`), so a resubmission updates instead of duplicating |
| `answer_evaluations` | Status, score, five criterion scores, feedback, strengths, improvements, missed points, confidence, evaluator | A database `CHECK` allows a score only when status is `evaluated` |
| `session_reports` | Overall score, confidence, summary, strengths, improvements, counts | One per session |

Every table has created/updated timestamps and foreign keys with cascade.

The same Postgres SQL runs in two ways, chosen by one variable:

- **`DATABASE_URL` set:** a hosted Postgres reached with the `pg` driver.
  Every server instance sees the same data, which a serverless host needs.
- **`DATABASE_URL` unset:** Postgres embedded in the app process (PGlite),
  stored in a local folder. A reviewer can run the project with nothing to
  install, and the tests use the same engine in memory.

The first version used SQLite. It was replaced after the Vercel deployment
showed that a local file is neither shared between functions nor kept (see
`docs/TESTING.md`, section 3.7). Only the database client and the repository
changed; the rules in the services did not.

Each write is a single statement (the session with its questions, the answer
with its question status), so each is atomic without holding a connection
across round trips. Row level security is enabled on every table with no
policy, so a hosted provider's public HTTP API cannot read them; the app
connects as the table owner.

## Evaluation

Each answer is rated 0 to 10 on five criteria and combined in code, not by the
model:

| Criterion | Technical questions | Behavioral, HR and project questions |
|---|---|---|
| Technical accuracy / Substance | 30% | 20% |
| Depth | 25% | 25% |
| Relevance | 20% | 25% |
| Clarity | 15% | 15% |
| Communication | 10% | 15% |

Honesty rules:

- An answer under 5 words is not sent to the model and gets **no score**.
- The model can return `evaluable: false` with a reason (garbled or cut-off
  transcript); that answer also gets no score.
- A provider failure marks the answer `failed`, never a zero.
- The overall score averages only the answers that were scored, shows "based on
  N of M questions", and its confidence drops as coverage drops.
- Without an AI key, the report says in a banner that scores are a keyword
  estimate that cannot judge correctness.

## Provider choices and trade-offs

| Concern | Choice | Why | Cost |
|---|---|---|---|
| LLM | Claude via the official SDK with schema-enforced output; OpenAI-compatible JSON mode as an alternative | Structured output removes parsing failures; one interface keeps vendors swappable | Evaluation takes seconds per answer, so it runs after the response and the report page polls |
| STT | Server: OpenAI-compatible transcription of the recorded answer. Fallback: browser `SpeechRecognition` | Server STT is consistent across browsers and keeps the key private; the browser fallback needs no key | Server STT is not live (the transcript appears after Stop); browser STT is Chrome/Edge only and sends audio to the browser vendor |
| TTS | Server: OpenAI-compatible speech. Fallback: browser `speechSynthesis` | Natural voice when a key exists, zero-cost fallback otherwise | Browser voices vary by device. A browser that cannot speak (muted, no voice installed, page in the background) is detected and the candidate is told; the question stays on screen |
| Identity | Anonymous httpOnly cookie, no login | The brief does not ask for accounts | Interviews are tied to one browser |

## Security

- Keys are read only on the server; the browser talks to `/api/stt`, `/api/tts`
  and `/api/sessions/*`, never to a provider.
- Every input is validated with zod (`src/shared/schemas.ts`); sizes are capped
  (transcript 8,000 characters, audio 12 MB, TTS text 600 characters).
- Sessions are scoped to the candidate cookie; someone else's id returns 404.
- STT, TTS, evaluation and session creation are rate limited per candidate.
- The transcript is passed to the model as data, with an instruction not to
  follow anything written inside it.
- Logs carry error codes only, no transcripts or upstream bodies.
- `.gitignore` excludes `.env*` (except `.env.example`) and the database.

## Deployment

Two supported setups:

- **Serverless (Vercel) with a hosted Postgres:** set `DATABASE_URL`.
- **A Node server or container with a disk** (Railway, Render, Fly.io, a VPS):
  either set `DATABASE_URL`, or leave it unset and mount a volume at
  `DATABASE_PATH` for the embedded database.

```bash
docker build -t abhyas-ai .
docker run -p 3000:3000 -v abhyas-data:/app/data --env-file .env.local abhyas-ai
```

The microphone only works on HTTPS or `localhost`, so the demo URL must be HTTPS.

### Vercel with Supabase

1. Create a Supabase project. Choose a region close to the Vercel function
   region (Vercel: Settings, Functions), because every request makes several
   database round trips.
2. In Supabase press **Connect**, choose **Transaction pooler**, and copy the
   string (port 6543). Replace the password placeholder with the database
   password. Supabase recommends this pooler for serverless functions; its
   direct connection is IPv6 only on the free plan.
3. In Vercel add `DATABASE_URL` with that string, then redeploy. The tables are
   created on the first request. Instead of editing the string, it can be
   pasted unchanged and the password given in `DATABASE_PASSWORD`.
4. Open `/api/health`: it answers `"database":"postgres"` when the hosted
   database is in use, and `"embedded"` when the variable was not picked up.

Notes:

- The connection is always encrypted. Supabase signs its certificate with its
  own CA, so the server's identity is verified only when that certificate is
  supplied in `DATABASE_CA_CERT`. That option has not been tried against
  Supabase.
- Without `DATABASE_URL` the app falls back to the embedded database. On
  Vercel that is neither shared between function instances nor kept, and the
  combination has not been tried.
- Supabase pauses a free project after a week without activity.

The heading typeface (Source Serif 4) is downloaded from Google Fonts once, at
build time, and then served from the app itself, so the build step needs
internet access but visitors make no request to Google.

## Known limitations

- Question data is a synthetic mock set, not MargdarshakAI's generated questions.
- No accounts: an interview cannot be opened from another browser or device.
- The rate limiter is in-process, so its limits apply per server instance.
  The evaluation run also happens inside the instance that claimed it; the
  claim itself is one database statement, so two instances cannot both run it.
- Evaluation continues after the HTTP response. If the process restarts
  mid-run, the report page re-requests it after the 3-minute lock expires.
- Server STT returns the transcript after the answer ends rather than live.
- Browser speech recognition is unavailable in Firefox and Safari; the app
  detects that and offers typing.
- AI feedback can be wrong. The report says so and shows the evidence
  (transcript, criteria, missed points) beside each score.

## Submission note

**Completed:** configuration with summary, the full voice loop with all four
states and controls, error recovery for microphone, device, network and speech
failures, per-answer evaluation on five criteria, a persistent report,
idempotent APIs, a documented schema, 95 automated tests, and browser-verified
flows including a provider outage and recovery.

**Would improve with more time:** a real MargdarshakAI question adapter, live
streaming transcription, accounts with interview history across devices, a job
queue for evaluation, follow-up questions that react to the answer, and an
end-to-end browser test suite with a fake microphone.

**Assumptions and third-party services:** no documented MargdarshakAI API was
available, so questions come from the mock adapter described above. Optional
services are Anthropic (evaluation) and an OpenAI-compatible API (speech and
optionally evaluation). With neither configured, speech runs in the browser and
scoring is a labelled estimate. All candidate data in the repository, tests and
screenshots is synthetic.

**What was and was not verified** is listed precisely in
[docs/TESTING.md](docs/TESTING.md): in particular, live calls to Anthropic and
OpenAI and real microphone audio were not exercised in development because no
keys or microphone were available there.
