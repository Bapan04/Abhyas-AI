"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api } from "@/client/api";
import { clearDraft, loadDraft, saveDraft, type AnswerDraft } from "@/client/drafts";
import { SOURCE_LABEL, difficultyLabel, formatClock } from "@/client/format";
import { useAnswerCapture } from "@/client/useAnswerCapture";
import { useOnlineStatus } from "@/client/useOnlineStatus";
import { useSpeaker } from "@/client/useSpeaker";
import type { VoiceIssue } from "@/client/voiceErrors";
import { countWords } from "@/shared/rubric";
import { LIMITS } from "@/shared/schemas";
import type { CatalogDTO, SessionDTO, SessionQuestionDTO } from "@/shared/types";
import { Alert, Badge, Button, Card, ConfirmDialog, Spinner, cx } from "./ui";

/**
 * The voice interview.
 *
 * One question at a time moves through these phases:
 *
 *   gate -> speaking -> ready -> listening -> processing -> review -> saving
 *
 * "gate" exists because browsers only allow audio after a user gesture: a
 * page load (including a refresh mid-interview) always starts here, which is
 * also where the interview summary is shown.
 */
type Phase = "gate" | "speaking" | "ready" | "listening" | "processing" | "review" | "saving";

const PHASE_STATUS: Record<Exclude<Phase, "gate">, { label: string; hint: string; className: string }> = {
  speaking: { label: "Speaking", hint: "The interviewer is reading the question.", className: "bg-brand-50 text-brand-700" },
  ready: { label: "Ready", hint: "Start your answer when you are ready.", className: "bg-emerald-50 text-emerald-700" },
  listening: { label: "Listening", hint: "Speak now. Press Stop when you have finished.", className: "bg-rose-50 text-rose-700" },
  processing: { label: "Processing", hint: "Turning your answer into text.", className: "bg-amber-50 text-amber-800" },
  review: { label: "Review", hint: "Check the transcript, then submit.", className: "bg-brand-50 text-brand-700" },
  saving: { label: "Saving", hint: "Saving your progress.", className: "bg-amber-50 text-amber-800" },
};

const firstPending = (session: SessionDTO): SessionQuestionDTO | null =>
  session.questions.find((question) => question.status === "pending") ?? null;

function MicIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={className ?? "h-5 w-5"}>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" strokeLinecap="round" />
    </svg>
  );
}

const VOICE_UNAVAILABLE =
  "This browser could not read the question aloud. Check that the tab and your device are not muted, then press Repeat question. You can always read the question on screen.";

export function InterviewRoom({
  initialSession,
  voice,
}: {
  initialSession: SessionDTO;
  voice: CatalogDTO["voice"];
}) {
  const router = useRouter();
  const sessionId = initialSession.id;

  const [session, setSession] = useState(initialSession);
  const [phase, setPhase] = useState<Phase>("gate");
  const [draft, setDraft] = useState<AnswerDraft | null>(null);
  const [issue, setIssue] = useState<VoiceIssue | null>(null);
  const [transcriptNotice, setTranscriptNotice] = useState<string | null>(null);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [micStarting, setMicStarting] = useState(false);
  const [micCheck, setMicCheck] = useState<"idle" | "checking" | "ok" | VoiceIssue>("idle");
  const [endDialogOpen, setEndDialogOpen] = useState(false);
  const [ending, setEnding] = useState(false);

  // Synchronous guards: state updates are too late to stop a fast double click.
  const mutationInFlight = useRef(false);
  const askToken = useRef(0);
  const phaseRef = useRef<Phase>("gate");
  const transcriptRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  const online = useOnlineStatus();
  const current = firstPending(session);
  const total = session.questions.length;
  const resolved = session.progress.answered + session.progress.skipped;

  const speaker = useSpeaker({ sessionId, serverTts: voice.tts === "server" });

  const applyTranscript = useCallback(
    (questionId: string, next: AnswerDraft, notice: string | null) => {
      setDraft(next);
      saveDraft(sessionId, questionId, next);
      setTranscriptNotice(notice);
      setPhase("review");
    },
    [sessionId],
  );

  const stopAnswerRef = useRef<() => void>(() => {});

  const capture = useAnswerCapture({
    sessionId,
    sttMode: voice.stt,
    maxSeconds: LIMITS.maxAnswerSeconds,
    onInterrupted: (problem, partialTranscript) => {
      setIssue(problem);
      const question = firstPending(session);
      if (partialTranscript && question) {
        // Partial transcript: keep what was captured before the failure.
        applyTranscript(
          question.id,
          { transcript: partialTranscript, source: "browser_stt", edited: false, durationMs: null },
          "Listening stopped early. The part that was captured is below: edit it, record again, or submit it.",
        );
      } else {
        setPhase("ready");
      }
    },
    onTimeLimit: () => stopAnswerRef.current(),
  });

  // ---- Asking ---------------------------------------------------------------

  const ask = useCallback(
    async (question: SessionQuestionDTO, questionTotal: number) => {
      const token = ++askToken.current;
      setIssue(null);
      setActionError(null);

      // An answer captured but never submitted (refresh, crash, failed save).
      const restored = loadDraft(sessionId, question.id);
      if (restored) {
        setDraft(restored);
        setTranscriptNotice("We restored the answer you had not submitted yet.");
        setPhase("review");
        return;
      }

      setDraft(null);
      setTranscriptNotice(null);
      setPhase("speaking");
      const outcome = await speaker.speak(`Question ${question.position + 1} of ${questionTotal}. ${question.text}`);
      if (token !== askToken.current) return;
      if (outcome === "unavailable") setVoiceNotice(VOICE_UNAVAILABLE);
      else if (outcome === "finished") setVoiceNotice(null);
      setPhase((p) => (p === "speaking" ? "ready" : p));
    },
    [sessionId, speaker],
  );

  const repeatQuestion = useCallback(async () => {
    if (!current) return;
    const token = ++askToken.current;
    const returnTo: Phase = phaseRef.current === "review" ? "review" : "ready";
    setPhase("speaking");
    const outcome = await speaker.speak(current.text);
    if (token !== askToken.current) return;
    if (outcome === "unavailable") setVoiceNotice(VOICE_UNAVAILABLE);
    else if (outcome === "finished") setVoiceNotice(null);
    setPhase((p) => (p === "speaking" ? returnTo : p));
  }, [current, speaker]);

  const goToReport = useCallback(() => router.push(`/report/${sessionId}`), [router, sessionId]);

  /** After a question is resolved: next question, or the report. */
  const proceed = useCallback(
    (updated: SessionDTO) => {
      setSession(updated);
      const next = firstPending(updated);
      if (updated.status !== "in_progress" || !next) {
        goToReport();
        return;
      }
      void ask(next, updated.questions.length);
    },
    [ask, goToReport],
  );

  const begin = async () => {
    if (starting) return;
    setStarting(true);
    setActionError(null);
    try {
      proceed(await api.startSession(sessionId));
    } catch (error) {
      if (error instanceof ApiError && error.code === "session_ended") return goToReport();
      setActionError(error instanceof Error ? error.message : "Could not start the interview.");
    } finally {
      setStarting(false);
    }
  };

  // ---- Answering ------------------------------------------------------------

  const startAnswer = async () => {
    if (micStarting || !current) return;
    askToken.current += 1; // a late "speaking finished" must not change the phase
    speaker.stop();
    setIssue(null);
    setActionError(null);
    setTranscriptNotice(null);
    setMicStarting(true);
    const problem = await capture.start();
    setMicStarting(false);
    if (problem) {
      setIssue(problem);
      setPhase((p) => (p === "review" ? "review" : "ready"));
      return;
    }
    clearDraft(sessionId, current.id);
    setDraft(null);
    setPhase("listening");
  };

  const handleCaptureOutcome = (outcome: Awaited<ReturnType<typeof capture.stop>>, questionId: string) => {
    if (outcome.result) {
      const { transcript, source, durationMs, notice } = outcome.result;
      applyTranscript(questionId, { transcript, source, edited: false, durationMs }, notice ?? null);
    } else {
      setIssue(outcome.issue);
      setPhase("ready");
    }
  };

  const stopAnswer = async () => {
    if (phaseRef.current !== "listening" || !current) return;
    phaseRef.current = "processing";
    setPhase("processing");
    handleCaptureOutcome(await capture.stop(), current.id);
  };
  useEffect(() => {
    stopAnswerRef.current = () => void stopAnswer();
  });

  const retryTranscription = async () => {
    if (!current) return;
    setIssue(null);
    setPhase("processing");
    handleCaptureOutcome(await capture.retryTranscription(), current.id);
  };

  const typeInstead = () => {
    if (!current) return;
    askToken.current += 1;
    speaker.stop();
    setIssue(null);
    setTranscriptNotice(null);
    setDraft({ transcript: "", source: "typed", edited: false, durationMs: null });
    setPhase("review");
    window.setTimeout(() => transcriptRef.current?.focus(), 0);
  };

  const editTranscript = (value: string) => {
    if (!current || !draft) return;
    const next: AnswerDraft = { ...draft, transcript: value, edited: draft.source !== "typed" };
    setDraft(next);
    saveDraft(sessionId, current.id, next);
  };

  // ---- Mutations (each guarded against duplicates) --------------------------

  const describeFailure = (error: unknown, what: string): string => {
    if (error instanceof ApiError && error.isNetwork) {
      return `Could not ${what} because the server could not be reached. Nothing is lost: it is saved on this device. Check your connection and try again.`;
    }
    return error instanceof Error ? error.message : `Could not ${what}. Please try again.`;
  };

  const submitAnswer = async () => {
    if (mutationInFlight.current || !current || !draft) return;
    const transcript = draft.transcript.trim();
    if (!transcript) {
      setActionError("Your answer is empty. Record or type an answer, or skip this question.");
      return;
    }
    if (!online) {
      setActionError("You are offline. Your answer is saved on this device: submit it again when you are back online.");
      return;
    }

    mutationInFlight.current = true;
    setActionError(null);
    setPhase("saving");
    try {
      const updated = await api.saveAnswer(sessionId, current.id, {
        transcript: transcript.slice(0, LIMITS.maxTranscriptChars),
        source: draft.source,
        edited: draft.edited,
        durationMs: draft.durationMs,
      });
      clearDraft(sessionId, current.id); // only once the server has it
      proceed(updated);
    } catch (error) {
      if (error instanceof ApiError && error.code === "session_ended") return goToReport();
      setPhase("review");
      setActionError(describeFailure(error, "save your answer"));
    } finally {
      mutationInFlight.current = false;
    }
  };

  const skipQuestion = async () => {
    if (mutationInFlight.current || !current) return;
    mutationInFlight.current = true;
    askToken.current += 1;
    speaker.stop();
    capture.cancel();
    const previousPhase: Phase = phaseRef.current === "review" ? "review" : "ready";
    setActionError(null);
    setIssue(null);
    setPhase("saving");
    try {
      const updated = await api.skipQuestion(sessionId, current.id);
      clearDraft(sessionId, current.id);
      proceed(updated);
    } catch (error) {
      if (error instanceof ApiError && error.code === "session_ended") return goToReport();
      setPhase(previousPhase);
      setActionError(describeFailure(error, "skip the question"));
    } finally {
      mutationInFlight.current = false;
    }
  };

  const endInterview = async () => {
    if (ending) return;
    setEnding(true);
    askToken.current += 1;
    speaker.stop();
    capture.cancel();
    try {
      await api.endSession(sessionId);
      goToReport();
    } catch (error) {
      setEnding(false);
      setEndDialogOpen(false);
      setActionError(describeFailure(error, "end the interview"));
    }
  };

  const runMicCheck = async () => {
    setMicCheck("checking");
    const problem = await capture.checkMicrophone();
    setMicCheck(problem ?? "ok");
  };

  // ---- Render: gate ---------------------------------------------------------

  if (phase === "gate") {
    const resuming = session.status === "in_progress";
    return (
      <div className="mx-auto max-w-2xl">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
          {resuming ? "Resume your interview" : "Interview summary"}
        </h1>
        <p className="mt-1 text-ink-600">
          {resuming
            ? "Your progress was saved. You will continue from the next unanswered question."
            : "Check the details below, then begin when you are ready."}
        </p>

        <Card className="mt-6">
          <dl className="grid gap-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-ink-500">Role</dt>
              <dd className="mt-0.5 font-medium">{session.role ?? "Not specified"}</dd>
            </div>
            <div>
              <dt className="text-ink-500">Difficulty</dt>
              <dd className="mt-0.5 font-medium">{difficultyLabel(session.difficulty)}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-ink-500">Topics</dt>
              <dd className="mt-1 flex flex-wrap gap-1.5">
                {session.topics.map((topic) => (
                  <Badge key={topic} tone="brand">
                    {topic}
                  </Badge>
                ))}
              </dd>
            </div>
            <div>
              <dt className="text-ink-500">Questions</dt>
              <dd className="mt-0.5 font-medium">
                {total} <span className="font-normal text-ink-500">· about {total * 2} minutes</span>
              </dd>
            </div>
            <div>
              <dt className="text-ink-500">{resuming ? "Progress" : "Format"}</dt>
              <dd className="mt-0.5 font-medium">
                {resuming
                  ? `${session.progress.answered} answered, ${session.progress.skipped} skipped, ${session.progress.pending} to go`
                  : "One question at a time, answered by voice"}
              </dd>
            </div>
          </dl>

          {session.notice && (
            <Alert tone="info" className="mt-5">
              <p>{session.notice}</p>
            </Alert>
          )}
        </Card>

        <Card className="mt-4">
          <h2 className="font-semibold">Before you begin</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink-600">
            <li>Find a quiet place. A headset gives the best transcript.</li>
            <li>Each question is read aloud. Press Start answer, speak, then press Stop.</li>
            <li>You will see the transcript and can correct it before submitting.</li>
            <li>You can repeat or skip a question, and end the interview at any time.</li>
          </ul>

          <div className="mt-4">
            {capture.strategy === "none" ? (
              <Alert tone="warning" title="Voice answers are not available in this browser">
                <p>You can still do the interview by typing your answers. For voice, use a recent Chrome or Edge.</p>
              </Alert>
            ) : micCheck === "ok" ? (
              <Alert tone="success" title="Your microphone is working" />
            ) : micCheck === "idle" || micCheck === "checking" ? (
              <div className="flex flex-wrap items-center gap-3">
                <Button onClick={runMicCheck} loading={micCheck === "checking"}>
                  <MicIcon className="h-4 w-4" />
                  Test microphone
                </Button>
                <p className="text-sm text-ink-600">Your browser will ask for permission the first time.</p>
              </div>
            ) : (
              <Alert tone="error" title={micCheck.title} actions={<Button onClick={runMicCheck}>Test again</Button>}>
                <ul className="list-disc space-y-1 pl-5">
                  {micCheck.guidance.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </Alert>
            )}
          </div>
        </Card>

        {actionError && (
          <Alert tone="error" title="Could not start the interview" className="mt-4">
            <p>{actionError}</p>
          </Alert>
        )}

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <Button variant="primary" size="lg" loading={starting} onClick={begin}>
            {resuming ? "Resume interview" : "Begin interview"}
          </Button>
          <Button variant="ghost" size="lg" onClick={() => router.push("/")} disabled={starting}>
            Not now
          </Button>
        </div>
      </div>
    );
  }

  // ---- Render: interview ----------------------------------------------------

  if (!current) {
    return (
      <div role="status" className="flex flex-col items-center py-20 text-center">
        <Spinner className="h-8 w-8 text-brand-600" />
        <p className="mt-4 font-medium">Finishing your interview…</p>
      </div>
    );
  }

  const status = PHASE_STATUS[phase];
  const busy = phase === "saving" || phase === "processing";
  const canUseVoice = capture.strategy !== "none";
  const wordCount = draft ? countWords(draft.transcript) : 0;
  const secondsLeft = LIMITS.maxAnswerSeconds - capture.elapsedSeconds;

  return (
    <div className="mx-auto max-w-3xl">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-ink-600">
            Question {current.position + 1} of {total}
          </p>
          <div
            role="progressbar"
            aria-label="Interview progress"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={resolved}
            aria-valuetext={`${resolved} of ${total} questions done`}
            className="mt-2 h-2 overflow-hidden rounded-full bg-ink-200"
          >
            <div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: `${(resolved / total) * 100}%` }} />
          </div>
        </div>
        <Button variant="ghost" onClick={() => setEndDialogOpen(true)} disabled={ending} className="shrink-0 text-rose-700 hover:bg-rose-50">
          End interview
        </Button>
      </div>

      {!online && (
        <Alert tone="warning" title="You are offline" className="mt-4">
          <p>Your current answer is kept on this device. Submitting will work again once you are reconnected.</p>
        </Alert>
      )}

      <Card className="mt-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            <Badge tone="brand">{current.topic}</Badge>
            <Badge>{difficultyLabel(current.difficulty)}</Badge>
            <Badge>{current.category}</Badge>
          </div>
          {/* The single live region for interview state. */}
          <p role="status" aria-live="polite" className={cx("inline-flex items-center gap-2 rounded-full px-3 py-1 text-sm font-semibold", status.className)}>
            {phase === "speaking" && (
              <span aria-hidden="true" className="flex h-3.5 items-center gap-0.5">
                {[0, 1, 2].map((bar) => (
                  <span key={bar} className="h-full w-0.5 origin-center animate-speaking rounded-full bg-current" style={{ animationDelay: `${bar * 0.15}s` }} />
                ))}
              </span>
            )}
            {phase === "listening" && <span aria-hidden="true" className="h-2 w-2 rounded-full bg-rose-600" />}
            {busy && <Spinner className="h-3.5 w-3.5" />}
            {status.label}
            <span className="sr-only">. {status.hint}</span>
          </p>
        </div>

        <h1 className="mt-4 text-xl font-semibold leading-snug sm:text-2xl">{current.text}</h1>

        <div className="mt-4 flex flex-wrap gap-2">
          <Button onClick={repeatQuestion} disabled={phase === "speaking" || phase === "listening" || busy}>
            Repeat question
          </Button>
          {phase === "speaking" && (
            <Button variant="ghost" onClick={() => { askToken.current += 1; speaker.stop(); setPhase("ready"); }}>
              Stop reading
            </Button>
          )}
        </div>
        {voiceNotice && <p className="mt-3 text-sm text-ink-600">{voiceNotice}</p>}
      </Card>

      <Card className="mt-4">
        <h2 className="text-base font-semibold">Your answer</h2>

        {(phase === "speaking" || phase === "ready") && (
          <div className="mt-3">
            <p className="text-sm text-ink-600">{status.hint}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="primary" size="lg" onClick={startAnswer} loading={micStarting} disabled={!canUseVoice}>
                <MicIcon />
                Start answer
              </Button>
              <Button size="lg" onClick={typeInstead}>
                Type instead
              </Button>
              <Button variant="ghost" size="lg" onClick={skipQuestion}>
                Skip question
              </Button>
            </div>
            {!canUseVoice && (
              <p className="mt-3 text-sm text-ink-600">
                Voice capture is not supported in this browser. Use Type instead, or open the interview in Chrome or Edge.
              </p>
            )}
          </div>
        )}

        {phase === "listening" && (
          <div className="mt-3">
            <div className="flex items-center gap-4">
              <span aria-hidden="true" className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-rose-600 text-white animate-listening">
                <MicIcon />
              </span>
              <div>
                <p className="font-medium">Listening…</p>
                <p className="text-sm tabular-nums text-ink-600">
                  {formatClock(capture.elapsedSeconds)} of {formatClock(LIMITS.maxAnswerSeconds)}
                  {secondsLeft <= 20 && <span className="ml-2 font-medium text-rose-700">{secondsLeft}s left</span>}
                </p>
              </div>
            </div>
            <div className="mt-4 min-h-24 rounded-md border border-ink-200 bg-ink-50 p-3 text-sm" aria-label="Live transcript">
              {capture.liveText ? (
                <p className="whitespace-pre-wrap text-ink-800">{capture.liveText}</p>
              ) : (
                <p className="text-ink-500">
                  {capture.strategy === "recorder"
                    ? "Recording. Your transcript will appear when you press Stop."
                    : "Your words will appear here as you speak."}
                </p>
              )}
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="danger" size="lg" onClick={stopAnswer}>
                Stop
              </Button>
            </div>
          </div>
        )}

        {phase === "processing" && (
          <div role="status" className="mt-4 flex items-center gap-3 text-ink-700">
            <Spinner className="h-5 w-5 text-amber-600" />
            <p>Transcribing your answer…</p>
          </div>
        )}

        {(phase === "review" || phase === "saving") && draft && (
          <div className="mt-3">
            {transcriptNotice && (
              <Alert tone="info" className="mb-3">
                <p>{transcriptNotice}</p>
              </Alert>
            )}
            <label htmlFor="transcript" className="text-sm text-ink-600">
              {draft.source === "typed"
                ? "Type your answer below."
                : "This is what was captured. Fix any words that were misheard before you submit."}
            </label>
            <textarea
              id="transcript"
              ref={transcriptRef}
              value={draft.transcript}
              onChange={(event) => editTranscript(event.target.value)}
              disabled={phase === "saving"}
              maxLength={LIMITS.maxTranscriptChars}
              rows={7}
              className="mt-2 w-full rounded-md border border-ink-300 bg-surface p-3 text-base leading-relaxed disabled:bg-ink-50"
            />
            <p className="mt-1 text-xs text-ink-500">
              {SOURCE_LABEL[draft.source]}
              {draft.edited && " · edited by you"} · {wordCount} word{wordCount === 1 ? "" : "s"}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="primary" size="lg" onClick={submitAnswer} loading={phase === "saving"} disabled={wordCount === 0}>
                Submit answer
              </Button>
              {canUseVoice && (
                <Button size="lg" onClick={startAnswer} loading={micStarting} disabled={phase === "saving"}>
                  <MicIcon />
                  Record again
                </Button>
              )}
              <Button variant="ghost" size="lg" onClick={skipQuestion} disabled={phase === "saving"}>
                Skip question
              </Button>
            </div>
          </div>
        )}

        {phase === "saving" && !draft && (
          <div role="status" className="mt-4 flex items-center gap-3 text-ink-700">
            <Spinner className="h-5 w-5 text-amber-600" />
            <p>Saving…</p>
          </div>
        )}
      </Card>

      {issue && (
        <Alert
          tone="error"
          title={issue.title}
          className="mt-4"
          actions={
            <>
              {issue.code === "stt-failed" && capture.hasPendingAudio && (
                <Button onClick={retryTranscription} disabled={busy}>
                  Retry transcription
                </Button>
              )}
              {issue.canRetry && canUseVoice && phase !== "listening" && (
                <Button onClick={startAnswer} loading={micStarting} disabled={busy}>
                  {issue.code === "stt-failed" ? "Record again" : "Try again"}
                </Button>
              )}
              {phase !== "review" && (
                <Button onClick={typeInstead} disabled={busy}>
                  Type instead
                </Button>
              )}
              <Button variant="ghost" onClick={() => setIssue(null)}>
                Dismiss
              </Button>
            </>
          }
        >
          <ul className="list-disc space-y-1 pl-5">
            {issue.guidance.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </Alert>
      )}

      {actionError && (
        <Alert tone="error" title="That did not go through" className="mt-4">
          <p>{actionError}</p>
        </Alert>
      )}

      <ConfirmDialog
        open={endDialogOpen}
        title="End the interview now?"
        description={
          <>
            <p>
              You have answered {session.progress.answered} of {total} questions. The answers you submitted are saved
              and will be evaluated; the remaining questions will be marked as not attempted.
            </p>
            {draft && draft.transcript.trim() !== "" && (
              <p className="mt-2 font-medium text-ink-800">
                The answer on screen has not been submitted and will not be included.
              </p>
            )}
          </>
        }
        confirmLabel="End and see report"
        cancelLabel="Keep going"
        destructive
        busy={ending}
        onConfirm={endInterview}
        onCancel={() => setEndDialogOpen(false)}
      />
    </div>
  );
}
