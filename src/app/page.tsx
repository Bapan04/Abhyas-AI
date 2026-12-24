"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/client/api";
import { STATUS_LABEL, difficultyLabel, formatDateTime } from "@/client/format";
import { Alert, Badge, Button, Card, Skeleton } from "@/components/ui";
import type { SessionListItemDTO, SessionStatus } from "@/shared/types";

const STATUS_TONE: Record<SessionStatus, "neutral" | "brand" | "green" | "amber" | "red"> = {
  created: "neutral",
  in_progress: "brand",
  completed: "amber",
  evaluating: "amber",
  evaluated: "green",
  evaluation_failed: "red",
};

const STEPS = [
  { title: "Choose what to practise", body: "Pick a role or topics, a difficulty and how many questions." },
  { title: "Answer out loud", body: "The interviewer reads each question. You answer by voice and see the transcript." },
  { title: "Get a clear report", body: "Each answer is scored on five explained criteria, with strengths and next steps." },
];

function SessionRow({ session }: { session: SessionListItemDTO }) {
  const active = session.status === "created" || session.status === "in_progress";
  const href = active ? `/interview/${session.id}` : `/report/${session.id}`;
  const action = active
    ? session.status === "created"
      ? "Start"
      : "Resume"
    : session.status === "evaluated"
      ? "View report"
      : "Open";

  return (
    <li className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <p className="truncate font-medium text-ink-900">{session.role ?? session.topics.join(", ")}</p>
          <Badge tone={STATUS_TONE[session.status]}>{STATUS_LABEL[session.status]}</Badge>
        </div>
        <p className="mt-1 text-sm text-ink-600">
          {session.role ? `${session.topics.join(", ")} · ` : ""}
          {difficultyLabel(session.difficulty)} · {session.answered} of {session.questionCount} answered ·{" "}
          <time dateTime={session.createdAt}>{formatDateTime(session.createdAt)}</time>
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-4">
        {session.status === "evaluated" && (
          <p className="text-sm text-ink-600">
            <span className="text-xl font-semibold tabular-nums text-ink-900">
              {session.overallScore === null ? "—" : Math.round(session.overallScore)}
            </span>
            {session.overallScore !== null && <span className="text-ink-400"> /100</span>}
          </p>
        )}
        <Link
          href={href}
          className="inline-flex min-h-10 items-center rounded-md border border-ink-300 bg-surface px-4 text-sm font-medium text-ink-800 hover:bg-ink-50"
        >
          {action}
          <span className="sr-only">: {session.role ?? session.topics.join(", ")}</span>
        </Link>
      </div>
    </li>
  );
}

export default function HomePage() {
  const [sessions, setSessions] = useState<SessionListItemDTO[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setSessions(await api.listSessions());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load your interviews.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-10">
      <section className="border-b border-ink-200 pb-10 pt-2 sm:pt-6">
        <h1 className="max-w-3xl text-4xl font-semibold leading-tight text-ink-900 sm:text-5xl">
          Practise interviews out loud, and find out how you really did.
        </h1>
        <p className="mt-4 max-w-2xl text-lg text-ink-600">
          A voice interviewer asks the questions. You answer by speaking. Every answer is transcribed, evaluated
          against clear criteria, and turned into a report you can come back to.
        </p>
        <Link
          href="/setup"
          className="mt-7 inline-flex min-h-12 items-center rounded-md bg-brand-600 px-5 font-medium text-white hover:bg-brand-700"
        >
          Start a mock interview
        </Link>
      </section>

      <section aria-labelledby="how-heading">
        <h2 id="how-heading" className="sr-only">
          How it works
        </h2>
        <ol className="grid gap-4 sm:grid-cols-3">
          {STEPS.map((step, index) => (
            <li key={step.title} className="rounded-lg border border-ink-200 bg-surface p-5">
              <span className="grid h-8 w-8 place-items-center rounded-full bg-brand-50 text-sm font-semibold text-brand-700">
                {index + 1}
              </span>
              <h3 className="mt-3 font-semibold">{step.title}</h3>
              <p className="mt-1 text-sm text-ink-600">{step.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="history-heading">
        <h2 id="history-heading" className="text-xl font-semibold">
          My interviews
        </h2>
        <p className="mt-1 text-sm text-ink-600">
          Saved on the server and linked to this browser, so they are still here after a refresh.
        </p>

        <Card className="mt-4 !py-2">
          {error ? (
            <div className="py-4">
              <Alert tone="error" title="Could not load your interviews" actions={<Button onClick={load}>Try again</Button>}>
                <p>{error}</p>
              </Alert>
            </div>
          ) : sessions === null ? (
            <div role="status" className="space-y-4 py-4">
              <span className="sr-only">Loading your interviews…</span>
              <Skeleton className="h-12" />
              <Skeleton className="h-12" />
            </div>
          ) : sessions.length === 0 ? (
            <div className="py-10 text-center">
              <p className="font-medium">No interviews yet</p>
              <p className="mt-1 text-sm text-ink-600">Your first report will appear here when you finish one.</p>
              <Link
                href="/setup"
                className="mt-4 inline-flex min-h-10 items-center rounded-md bg-brand-600 px-4 text-sm font-medium text-white hover:bg-brand-700"
              >
                Start your first interview
              </Link>
            </div>
          ) : (
            <ul className="divide-y divide-ink-200">
              {sessions.map((session) => (
                <SessionRow key={session.id} session={session} />
              ))}
            </ul>
          )}
        </Card>
      </section>
    </div>
  );
}
