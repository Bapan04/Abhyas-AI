"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api } from "@/client/api";
import { SOURCE_LABEL, difficultyLabel, formatDateTime } from "@/client/format";
import { MIN_EVALUABLE_WORDS, RUBRIC, scoreBand } from "@/shared/rubric";
import type { Confidence, ReportDTO, ReportQuestionDTO } from "@/shared/types";
import { Alert, Badge, Button, Card, Meter, ScoreRing, StateMessage, cx, toneForPercent } from "./ui";

const POLL_INTERVAL_MS = 2_000;
/** While evaluating, re-send the (idempotent) request this often to revive a stalled run. */
const NUDGE_EVERY_POLLS = 45;
/** While the evaluation has not started at all, ask again this often. */
const START_RETRY_EVERY_POLLS = 5;

const CONFIDENCE_COPY: Record<Confidence, { label: string; tone: "green" | "amber" | "red"; text: string }> = {
  high: { label: "High confidence", tone: "green", text: "Most questions were answered and the transcripts were clear." },
  medium: { label: "Medium confidence", tone: "amber", text: "Some questions were not scored, or parts of the transcripts were unclear." },
  low: { label: "Low confidence", tone: "red", text: "Few answers could be scored, so treat this result as a rough indication only." },
};

const SCORE_TEXT = { good: "text-emerald-700", ok: "text-amber-700", weak: "text-rose-700" } as const;

function BulletList({ title, items, empty }: { title: string; items: string[]; empty: string }) {
  return (
    <div>
      <h3 className="font-semibold">{title}</h3>
      {items.length > 0 ? (
        <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm text-ink-700">
          {items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-ink-500">{empty}</p>
      )}
    </div>
  );
}

function QuestionCard({ question }: { question: ReportQuestionDTO }) {
  const { evaluation, answer } = question;
  const scored = evaluation?.status === "evaluated" && evaluation.score !== null;

  let statusBadge: React.ReactNode;
  if (question.status === "skipped") statusBadge = <Badge>Skipped</Badge>;
  else if (question.status === "pending") statusBadge = <Badge>Not attempted</Badge>;
  else if (!evaluation) statusBadge = <Badge tone="amber">Not evaluated yet</Badge>;
  else if (evaluation.status === "not_evaluable") statusBadge = <Badge tone="amber">Could not be scored</Badge>;
  else if (evaluation.status === "failed") statusBadge = <Badge tone="red">Evaluation failed</Badge>;
  else statusBadge = null;

  return (
    <li>
      <details className="group rounded-lg border border-ink-200 bg-surface">
        <summary className="flex cursor-pointer list-none items-start gap-4 p-5 [&::-webkit-details-marker]:hidden">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-ink-100 text-sm font-semibold text-ink-700">
            {question.position + 1}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-medium text-ink-900">{question.text}</span>
            <span className="mt-2 flex flex-wrap items-center gap-1.5">
              <Badge tone="brand">{question.topic}</Badge>
              <Badge>{difficultyLabel(question.difficulty)}</Badge>
              {statusBadge}
            </span>
          </span>
          <span className="shrink-0 text-right">
            {scored ? (
              <span className={cx("text-2xl font-bold tabular-nums", SCORE_TEXT[toneForPercent(evaluation.score!)])}>
                {Math.round(evaluation.score!)}
                <span className="text-sm font-normal text-ink-400">/100</span>
              </span>
            ) : (
              <span className="text-2xl font-bold text-ink-300" aria-label="No score">
                —
              </span>
            )}
            <span aria-hidden="true" className="mt-1 block text-xs text-brand-700 group-open:hidden">
              Show details
            </span>
            <span aria-hidden="true" className="mt-1 hidden text-xs text-brand-700 group-open:block">
              Hide details
            </span>
          </span>
        </summary>

        <div className="space-y-5 border-t border-ink-200 p-5">
          <div>
            <h4 className="text-sm font-semibold">Your answer</h4>
            {answer ? (
              <>
                <blockquote className="mt-2 whitespace-pre-wrap rounded-md bg-ink-50 p-3 text-sm leading-relaxed text-ink-800">
                  {answer.transcript}
                </blockquote>
                <p className="mt-1 text-xs text-ink-500">
                  {SOURCE_LABEL[answer.source]}
                  {answer.edited && " · edited by you"}
                  {answer.durationMs !== null && ` · ${Math.round(answer.durationMs / 1000)}s`}
                </p>
              </>
            ) : (
              <p className="mt-2 text-sm text-ink-500">
                {question.status === "skipped"
                  ? "You skipped this question, so it is not scored."
                  : "The interview ended before this question, so it is not scored."}
              </p>
            )}
          </div>

          {evaluation && evaluation.status !== "evaluated" && (
            <Alert tone={evaluation.status === "failed" ? "error" : "warning"}
              title={evaluation.status === "failed" ? "This answer could not be evaluated" : "No score for this answer"}>
              <p>{evaluation.reason ?? "The answer could not be assessed reliably."}</p>
              {evaluation.status === "not_evaluable" && (
                <p>Rather than guess, no score is given. It does not count towards your overall score.</p>
              )}
            </Alert>
          )}

          {scored && evaluation.criterionScores && (
            <>
              <div>
                <h4 className="text-sm font-semibold">
                  Feedback
                  {evaluation.confidence && (
                    <span className="ml-2 font-normal text-ink-500">({evaluation.confidence} confidence)</span>
                  )}
                </h4>
                <p className="mt-2 text-sm leading-relaxed text-ink-700">{evaluation.feedback}</p>
              </div>

              <div className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
                {RUBRIC.map((criterion) => (
                  <Meter
                    key={criterion.key}
                    label={criterion.label[question.kind]}
                    value={evaluation.criterionScores![criterion.key]}
                  />
                ))}
              </div>

              <div className="grid gap-5 sm:grid-cols-2">
                <BulletList title="What worked" items={evaluation.strengths} empty="Nothing specific was noted." />
                <BulletList title="What to improve" items={evaluation.improvements} empty="Nothing specific was noted." />
              </div>

              {evaluation.missedPoints.length > 0 && (
                <BulletList title="Points a strong answer would also cover" items={evaluation.missedPoints} empty="" />
              )}
            </>
          )}
        </div>
      </details>
    </li>
  );
}

export function ReportView({ sessionId }: { sessionId: string }) {
  const [data, setData] = useState<ReportDTO | null>(null);
  const [error, setError] = useState<{ message: string; notFound: boolean } | null>(null);
  const [retrying, setRetrying] = useState(false);
  /** Set when asking the server to start the evaluation failed. */
  const [startError, setStartError] = useState<string | null>(null);
  const requestedRef = useRef(false);
  const pollCount = useRef(0);

  const load = useCallback(async (): Promise<ReportDTO | null> => {
    try {
      const report = await api.getReport(sessionId);
      setData(report);
      setError(null);
      return report;
    } catch (err) {
      setError({
        message: err instanceof Error ? err.message : "Could not load the report.",
        notFound: err instanceof ApiError && err.status === 404,
      });
      return null;
    }
  }, [sessionId]);

  const status = data?.session.status;

  /** Asks the server to start (or resume) the evaluation and records a failure. */
  const requestStart = useCallback(async (): Promise<boolean> => {
    try {
      await api.requestEvaluation(sessionId);
      setStartError(null);
      return true;
    } catch (err) {
      setStartError(err instanceof Error ? err.message : "The evaluation could not be started.");
      return false;
    }
  }, [sessionId]);

  // First load, and kick off the evaluation once if it has not run yet.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const report = await load();
      if (cancelled || !report || requestedRef.current) return;
      if (report.session.status === "completed") {
        requestedRef.current = true;
        await requestStart();
        if (!cancelled) void load();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [load, requestStart]);

  // Poll while the evaluation is running.
  useEffect(() => {
    if (status !== "evaluating" && status !== "completed") return;
    const timer = window.setInterval(() => {
      pollCount.current += 1;
      // "completed" means no run has claimed the session yet, so keep asking;
      // "evaluating" only needs a nudge in case the run died.
      const every = status === "completed" ? START_RETRY_EVERY_POLLS : NUDGE_EVERY_POLLS;
      if (pollCount.current % every === 0) void requestStart();
      void load();
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [load, requestStart, status]);

  const retryEvaluation = async () => {
    if (retrying) return;
    setRetrying(true);
    try {
      await api.requestEvaluation(sessionId);
      setStartError(null);
      await load();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not restart the evaluation.";
      if (data?.session.status === "completed") setStartError(message);
      else setError({ message, notFound: false });
    } finally {
      setRetrying(false);
    }
  };

  const printReport = () => {
    // Expand every answer so the printed / PDF copy is complete.
    document.querySelectorAll("details").forEach((element) => {
      element.open = true;
    });
    window.print();
  };

  // ---- States ---------------------------------------------------------------

  if (error?.notFound) {
    return (
      <StateMessage
        title="Report not found"
        description="It may belong to a different browser, or the link is incorrect."
        action={
          <Link href="/" className="inline-flex min-h-10 items-center rounded-md bg-brand-600 px-4 text-sm font-medium text-white hover:bg-brand-700">
            Back to my interviews
          </Link>
        }
      />
    );
  }
  if (!data) {
    return error ? (
      <StateMessage title="Could not load the report" description={error.message} action={<Button onClick={() => void load()}>Try again</Button>} />
    ) : (
      <StateMessage busy title="Loading your report…" />
    );
  }

  const { session, report, questions, evaluation } = data;

  if (session.status === "created" || session.status === "in_progress") {
    return (
      <StateMessage
        title="This interview is still in progress"
        description="Finish or end the interview to get your report."
        action={
          <Link href={`/interview/${session.id}`} className="inline-flex min-h-10 items-center rounded-md bg-brand-600 px-4 text-sm font-medium text-white hover:bg-brand-700">
            Continue the interview
          </Link>
        }
      />
    );
  }

  if (session.status === "completed" && startError) {
    return (
      <div className="mx-auto max-w-xl py-10">
        <Alert tone="error" title="The evaluation could not be started">
          <p>{startError}</p>
          <p className="mt-2">
            Nothing was lost: your answers are saved. The page keeps trying on its own, or you can try again now.
          </p>
        </Alert>
        <div className="mt-5">
          <Button onClick={retryEvaluation} disabled={retrying}>
            {retrying ? "Trying…" : "Try the evaluation again"}
          </Button>
        </div>
      </div>
    );
  }

  if (session.status === "completed" || session.status === "evaluating") {
    return (
      <div className="mx-auto max-w-md py-14 text-center" role="status" aria-live="polite">
        <StateMessage
          busy
          title="Evaluating your answers…"
          description={
            evaluation.total > 0
              ? `${evaluation.done} of ${evaluation.total} answers evaluated. This usually takes under a minute.`
              : "Putting your report together."
          }
        />
        {evaluation.total > 0 && (
          <div
            role="progressbar"
            aria-label="Evaluation progress"
            aria-valuemin={0}
            aria-valuemax={evaluation.total}
            aria-valuenow={evaluation.done}
            className="mx-auto -mt-8 h-2 max-w-xs overflow-hidden rounded-full bg-ink-200"
          >
            <div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: `${(evaluation.done / evaluation.total) * 100}%` }} />
          </div>
        )}
        <p className="mt-6 text-sm text-ink-500">You can leave this page. Your answers are saved and the report will be here when you return.</p>
      </div>
    );
  }

  if (session.status === "evaluation_failed" || !report) {
    return (
      <div className="mx-auto max-w-2xl">
        <h1 className="text-2xl font-semibold tracking-tight">Interview report</h1>
        <Alert
          tone="error"
          title="We could not evaluate your answers"
          className="mt-6"
          actions={
            <Button variant="primary" loading={retrying} onClick={retryEvaluation}>
              Try the evaluation again
            </Button>
          }
        >
          <p>{evaluation.error ?? "The evaluation service did not respond."}</p>
          <p>Nothing was lost: all {evaluation.total} of your answers are saved and shown below.</p>
        </Alert>
        <h2 className="mt-8 text-lg font-semibold">Your answers</h2>
        <ul className="mt-3 space-y-3">
          {questions.map((question) => (
            <QuestionCard key={question.id} question={question} />
          ))}
        </ul>
      </div>
    );
  }

  // ---- The report -----------------------------------------------------------

  const { counts } = report;
  const band = report.overallScore === null ? null : scoreBand(report.overallScore);
  const confidence = CONFIDENCE_COPY[report.confidence];
  const notScored = counts.total - counts.evaluated;

  return (
    <article className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Interview report</h1>
          <p className="mt-1 text-sm text-ink-600">
            {session.role ? `${session.role} · ` : ""}
            {session.topics.join(", ")} · {difficultyLabel(session.difficulty)} ·{" "}
            <time dateTime={session.endedAt ?? session.createdAt}>{formatDateTime(session.endedAt ?? session.createdAt)}</time>
          </p>
        </div>
        <div className="no-print flex gap-2">
          <Button onClick={printReport}>Print or save as PDF</Button>
          <Link href="/setup" className="inline-flex min-h-10 items-center rounded-md bg-brand-600 px-4 text-sm font-medium text-white hover:bg-brand-700">
            New interview
          </Link>
        </div>
      </header>

      {report.evaluator.isHeuristic && (
        <Alert tone="warning" title="These scores are an automated estimate, not an AI evaluation">
          <p>
            No AI model is configured on this server, so answers were scored by a keyword and length heuristic. It
            cannot tell whether what you said was correct. Use the transcripts and expected points for self-review.
          </p>
        </Alert>
      )}

      {counts.failed > 0 && (
        <Alert
          tone="error"
          title={`${counts.failed} answer${counts.failed === 1 ? "" : "s"} could not be evaluated`}
          actions={
            <Button loading={retrying} onClick={retryEvaluation}>
              Retry {counts.failed === 1 ? "that answer" : "those answers"}
            </Button>
          }
        >
          <p>The evaluation service failed for {counts.failed === 1 ? "it" : "them"}. Your transcripts are saved; the score below excludes {counts.failed === 1 ? "it" : "them"}.</p>
        </Alert>
      )}

      <Card>
        <div className="flex flex-col gap-6 sm:flex-row sm:items-center">
          <ScoreRing score={report.overallScore} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-semibold">{!band ? "Not enough to score" : report.evaluator.isHeuristic ? "Estimated score" : band.label}</h2>
              <Badge tone={confidence.tone}>{confidence.label}</Badge>
            </div>
            <p className="mt-1 text-sm text-ink-600">
              {counts.evaluated === 0
                ? "No answer could be scored, so there is no overall score."
                : `Based on ${counts.evaluated} of ${counts.total} questions.`}{" "}
              {confidence.text}
            </p>
            <p className="mt-3 leading-relaxed text-ink-800">{report.summary}</p>
            {report.summarySource === "derived" && !report.evaluator.isHeuristic && (
              <p className="mt-2 text-xs text-ink-500">This summary was generated from your scores because the written summary was unavailable.</p>
            )}
          </div>
        </div>

        <dl className="mt-6 grid grid-cols-2 gap-3 border-t border-ink-200 pt-5 text-center sm:grid-cols-4">
          {[
            ["Answered", counts.answered],
            ["Scored", counts.evaluated],
            ["Skipped", counts.skipped],
            ["Not attempted", counts.unattempted],
          ].map(([label, value]) => (
            <div key={label}>
              <dd className="text-2xl font-semibold tabular-nums">{value}</dd>
              <dt className="text-xs text-ink-500">{label}</dt>
            </div>
          ))}
        </dl>
      </Card>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <BulletList title="Strengths" items={report.strengths} empty="Not enough evidence to name a strength yet." />
        </Card>
        <Card>
          <BulletList title="Areas to improve" items={report.improvements} empty="Nothing specific to improve was identified." />
        </Card>
      </div>

      <Card>
        <h2 className="text-lg font-semibold">How your answers were scored</h2>
        <p className="mt-1 text-sm text-ink-600">
          Every answer is rated from 0 to 10 on five criteria. The criteria are weighted and combined into a score out
          of 100. Your overall score is the average of the answers that could be scored.
        </p>

        {report.criteriaAverages && (
          <div className="mt-5 grid gap-x-8 gap-y-4 sm:grid-cols-2">
            {RUBRIC.map((criterion) => (
              <Meter
                key={criterion.key}
                label={`${criterion.label.technical} (average)`}
                value={report.criteriaAverages![criterion.key]}
                hint={criterion.description.technical}
              />
            ))}
          </div>
        )}

        <details className="mt-5 rounded-md bg-ink-50 p-4 text-sm">
          <summary className="cursor-pointer font-medium text-ink-800">Weights and rules</summary>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-96 text-left">
              <caption className="sr-only">Weight of each criterion by question type</caption>
              <thead className="text-ink-500">
                <tr>
                  <th scope="col" className="py-1.5 pr-4 font-medium">Criterion</th>
                  <th scope="col" className="py-1.5 pr-4 font-medium">Technical questions</th>
                  <th scope="col" className="py-1.5 font-medium">Behavioral, HR and project questions</th>
                </tr>
              </thead>
              <tbody>
                {RUBRIC.map((criterion) => (
                  <tr key={criterion.key} className="border-t border-ink-200">
                    <th scope="row" className="py-1.5 pr-4 font-normal text-ink-800">
                      {criterion.label.technical}
                      {criterion.label.behavioral !== criterion.label.technical && ` / ${criterion.label.behavioral}`}
                    </th>
                    <td className="py-1.5 pr-4 tabular-nums">{Math.round(criterion.weight.technical * 100)}%</td>
                    <td className="py-1.5 tabular-nums">{Math.round(criterion.weight.behavioral * 100)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="mt-3 list-disc space-y-1 pl-5 text-ink-700">
            <li>Transcription mistakes and filler words are not penalised: answers are judged on what you meant.</li>
            <li>An answer under {MIN_EVALUABLE_WORDS} words, or a transcript too unclear to understand, gets no score instead of a guessed one.</li>
            <li>Skipped and unattempted questions are listed but do not lower the score; they lower the confidence instead.</li>
            <li>
              Evaluated by: {report.evaluator.isHeuristic ? "keyword heuristic" : `${report.evaluator.provider} (${report.evaluator.model})`}. AI
              feedback can be wrong, so use it as coaching rather than a verdict.
            </li>
          </ul>
        </details>
      </Card>

      <section aria-labelledby="questions-heading">
        <h2 id="questions-heading" className="text-lg font-semibold">
          Question by question
        </h2>
        {notScored > 0 && (
          <p className="mt-1 text-sm text-ink-600">
            {notScored} of {counts.total} questions {notScored === 1 ? "has" : "have"} no score. Open {notScored === 1 ? "it" : "each one"} to see why.
          </p>
        )}
        <ul className="mt-3 space-y-3">
          {questions.map((question) => (
            <QuestionCard key={question.id} question={question} />
          ))}
        </ul>
      </section>
    </article>
  );
}
