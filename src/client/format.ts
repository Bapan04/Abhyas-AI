import type { Difficulty, SessionStatus, TranscriptSource } from "@/shared/types";

export function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
}

export function formatClock(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function difficultyLabel(difficulty: Difficulty | null): string {
  return difficulty === null ? "Mixed" : difficulty.charAt(0).toUpperCase() + difficulty.slice(1);
}

export const STATUS_LABEL: Record<SessionStatus, string> = {
  created: "Not started",
  in_progress: "In progress",
  completed: "Awaiting evaluation",
  evaluating: "Evaluating",
  evaluated: "Report ready",
  evaluation_failed: "Evaluation failed",
};

export const SOURCE_LABEL: Record<TranscriptSource, string> = {
  server_stt: "Transcribed by the speech service",
  browser_stt: "Transcribed by your browser",
  typed: "Typed",
};
