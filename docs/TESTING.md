# Testing evidence

Run on 24 and 25 December 2026, Windows 11, Node 24.18, Chromium-based browser pane.
All candidate data used is synthetic.

## 1. Automated tests

`npm test` runs 95 tests in 9 files against an in-memory Postgres (PGlite) with
no network access. One file goes through the `pg` driver over a local socket.

| File | Covers |
|---|---|
| `tests/rubric.test.ts` | Weights sum to 1, score maths, clamping, confidence, score bands |
| `tests/questionProvider.test.ts` | Topic round-robin, difficulty fill with notice, ordering, no duplicates |
| `tests/retry.test.ts` | Backoff retry, non-retriable errors, concurrency cap, rate limiter window |
| `tests/sessionService.test.ts` | Create idempotency, state machine, answer upsert and revision, skip, end, ownership |
| `tests/logging.test.ts` | Log lines are single-line and never contain an upstream response body |
| `tests/browserSpeech.test.ts` | Question voice against a fake speech engine: installed voice preferred over a network voice, late voice list, an engine that ends without speaking (retry, then reported as unavailable, never as finished), an engine that never starts, cancel and the gap before the next speak |
| `tests/evaluationService.test.ts` | Happy path, honesty cases, provider outage and recovery, partial failure, single claim under concurrent requests, stale lock, database constraints, session and questions created together or not at all, row level security on every table |
| `tests/databaseUrl.test.ts` | Reading `DATABASE_URL`: encoded passwords, defaults, options in the address ignored, the dashboard's password placeholder rejected, a password given as a separate setting, errors never repeat the address |
| `tests/postgresDriver.test.ts` | The same services through the `pg` driver against a local Postgres server, with a pool of one connection: schema creation, a whole interview and report, numbers returned as numbers, one winner among simultaneous evaluation requests, recovery after every connection was dropped |

`npm run typecheck` and `npm run build` pass.

## 2. Manual run in the browser (no API keys)

Server started with no keys: browser speech + heuristic evaluator.

| Step | Result |
|---|---|
| Home page, empty state | "No interviews yet" shown, no console errors |
| Setup: pick "Full Stack Developer" | Topics prefilled (React, Node.js, SQL, Projects), summary card updates |
| Continue | Interview created, summary screen shown before the first question |
| Finish with 3 answered, 1 skipped, 1 not attempted | Report generated (details in section 4) |
| Reload the report page | Same report served from the database |
| Home page afterwards | Interview listed as "Report ready" with its score |
| 375 px wide viewport | No horizontal scrolling on home, setup, interview or report |

## 3. Failure and recovery scenarios

### 3.1 Microphone access blocked (real, in the browser)

The test browser blocks microphone access, so this ran against the real
`getUserMedia` rejection.

1. "Test microphone" on the summary screen → alert **"Microphone access is
   blocked"** with three steps: allow the microphone in the address bar, press
   Start answer again or reload (progress is saved), or type the answer.
2. "Start answer" on question 1 → the same guidance, with **Try again**,
   **Type instead** and **Dismiss**. The state returns to Ready, not stuck in
   Listening.
3. "Type instead" → the answer was typed, submitted and evaluated normally.

### 3.2 Refresh in the middle of an answer

1. Typed a 68-word answer to question 1 and reloaded the page without submitting.
2. The app showed **"Resume your interview"** with "0 answered, 0 skipped, 5 to go".
3. After Resume, question 1 reappeared with the text restored and the note
   "We restored the answer you had not submitted yet."

### 3.3 Duplicate submission

Double-clicked **Submit answer** on question 2. The interview advanced to
question 3 only (not 4), and the database holds one answer for question 2.
Repeating the same `PUT …/answer` request by script returned 200 both times with
one stored row.

### 3.4 Evaluation provider outage, then recovery

Run with `npm run dev:mock-ai`, which points the server's OpenAI-compatible
evaluator at `scripts/mock-ai-gateway.mjs`, a local **test double** that can be
switched into a simulated outage. This exercises the real HTTP path, retries
and JSON validation, but the gateway is not an AI model and its scores are
canned.

1. Created an interview, answered all 3 questions, then switched the gateway to
   return HTTP 503.
2. Opened the report. After the retries were exhausted the page showed
   **"We could not evaluate your answers — The evaluation service returned an
   error. Your answers are saved; try again shortly. Nothing was lost: all 3 of
   your answers are saved and shown below."** Each answer was labelled
   "Evaluation failed" with no score.
3. Switched the gateway back on and pressed **Try the evaluation again**.
4. The report appeared with 3 of 3 answers scored. No answer was re-entered.

Failed answers are logged as one line each, in the form
`[evaluation] question <id> failed: EvaluatorError code=unavailable … <- HttpStatusError status=503 …`
(format covered by `tests/logging.test.ts`).

### 3.5 Transcription service failure

Same setup, calling `POST /api/stt` with a synthetic audio blob:

| Case | Response |
|---|---|
| Interview not started | 409 `session_ended` |
| Valid upload | 200 with the gateway's transcript |
| No audio | 400 `empty_audio` |
| `text/plain` upload | 415 `unsupported_audio` |
| Gateway in outage | 502 `stt_failed`, "The transcription service is having trouble right now." |
| Gateway restored | 200 |

### 3.6 Question voice produces no sound

Reported during manual testing: pressing Repeat question gave no sound and no
message. Reproduced in the desktop app's built-in browser with the page loaded
in a background tab: the speech engine fired `end` 8 ms after `speak()` with no
`start` event, and the app treated that as "question read".

After the fix (`src/client/browserSpeech.ts`), the same background-tab run
logged two attempts (the installed voice, then the browser's default voice),
both ending without a `start`, and the page showed: "This browser could not
read the question aloud. Check that the tab and your device are not muted, then
press Repeat question. You can always read the question on screen." The
interview continued in the Ready state.

In a foreground tab the engine reported `start` after about 50 ms and `end`
after 1.4 to 2 seconds for a one-word test, and the status showed Speaking for
the length of the question.

### 3.7 Evaluation never starts on the deployed site

Reported on the Vercel deployment: the report page stayed on "Evaluating your
answers… 0 of 2 answers evaluated". Cause: the evaluate route declared its own
`maxDuration`, so Vercel packaged it as a separate function with its own
`/tmp`, where the SQLite file did not contain the interview. The request to
start the evaluation failed with "not found", and the page ignored that
failure and kept polling.

Two changes: the per-route setting was removed so every API route shares one
function, and the report page now reports a failed start. Checked locally by
forcing the start request to return 404: the page showed "The evaluation could
not be started" with a retry button, asked again on its own after 10 seconds,
and once the request was allowed through it showed the finished report. The
fix has not been verified on Vercel itself from this machine.

### 3.8 Data not kept on a serverless host

The same deployment kept its data in a local file, which Vercel neither shares
between function instances nor keeps. The storage was moved to Postgres with a
hosted database selected by `DATABASE_URL`.

Checked on the production build (`.next/standalone`), driven over HTTP:

| Check | Hosted mode (`pg` driver to a local Postgres server) | Embedded mode |
|---|---|---|
| `/api/health` | `"database":"postgres"` | `"database":"embedded"` |
| Create, start, answer, skip, answer | Completed, 2 answered and 1 skipped | Same |
| Evaluate | 202 `started`, then `evaluated` with a numeric score | Same |
| Stop the app and start it again | Report and interview list still there | Same |
| Same report without the cookie | 404 | 404 |

A full interview was also run in the browser on the dev server (embedded
mode): typed answer, skip, page refresh mid-interview ("1 answered, 1 skipped,
3 to go"), end early, report shown, no console or server errors.

Not covered: a real Supabase project. The hosted path was exercised with the
real `pg` driver, but against a local Postgres server without TLS, a pooler
or network latency.

## 4. Honest evaluation

From the run in section 2 (heuristic evaluator):

| Question | What happened | Shown in the report |
|---|---|---|
| 1 | 68-word answer | Score with five criteria and feedback marked "Automated estimate" |
| 2 | "I am not sure" (4 words) | **Could not be scored**: "The captured answer is only 4 words long, which is too little to assess reliably. Rather than guess, no score is given." |
| 3 | Skipped | **Skipped**, no score |
| 4 | 55-word answer | Score, plus one expected point listed as not covered |
| 5 | Interview ended first | **Not attempted**, no score |

The overall score read "Based on 2 of 5 questions", with **Low confidence** and
a banner stating the scores are a keyword estimate, not an AI evaluation.

## 5. API checks

| Check | Result |
|---|---|
| Report requested without the owner's cookie | 404 |
| Malformed session id | 404 `not_found` |
| Create with no topics and 99 questions | 400 `validation_error` |
| Same create request sent twice | Second call returns 200 with the same session id |
| Answer after the interview ended | 409 `session_ended` |
| 9,000-character transcript | 400 `validation_error` |
| Session payload during an interview | Does not contain `expectedPoints` |
| Response headers | `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy: microphone=(self)` |

## 6. Not verified

These could not be exercised in the development environment and should be
checked once keys and a microphone are available:

- **Live Anthropic and OpenAI calls.** No API keys were present. The Claude
  evaluator compiles against the installed SDK types and its error mapping is
  written, but it has not made a real request. The OpenAI-compatible evaluator
  and transcription client were exercised only against the local test double.
- **Real microphone audio**, in both capture modes (recorded upload and browser
  speech recognition), and the live transcript display while speaking.
- **Audible speech output.** In a foreground tab the browser speech engine
  reported `start` and `end` events with realistic durations, but the audio
  itself was not listened to, and this was checked only in the desktop app's
  built-in Chromium browser on Windows, not in Chrome, Edge, Firefox or Safari.
  The server TTS route was not called.
- **A real hosted database.** No Supabase (or other hosted Postgres) project
  was available from the development machine, so TLS to the provider, its
  transaction pooler and the optional CA certificate check are untested.
- **The Docker image.** Docker is not installed on the development machine, so
  the Dockerfile has not been built.
- **Firefox and Safari.**
