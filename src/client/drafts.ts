import type { TranscriptSource } from "@/shared/types";

/**
 * Unsent answers are mirrored to localStorage, so a refresh, a crash or a
 * failed save never costs the candidate what they just said. A draft is
 * removed only after the server confirms the answer was stored.
 *
 * Storage can be unavailable (private mode, quota); every access is guarded
 * and the app works without it.
 */

export interface AnswerDraft {
  transcript: string;
  source: TranscriptSource;
  edited: boolean;
  durationMs: number | null;
}

const key = (sessionId: string, questionId: string) => `abhyas:draft:${sessionId}:${questionId}`;

export function loadDraft(sessionId: string, questionId: string): AnswerDraft | null {
  try {
    const raw = window.localStorage.getItem(key(sessionId, questionId));
    if (!raw) return null;
    const draft = JSON.parse(raw) as Partial<AnswerDraft>;
    if (typeof draft.transcript !== "string" || draft.transcript.trim() === "") return null;
    return {
      transcript: draft.transcript,
      source: draft.source ?? "typed",
      edited: draft.edited ?? false,
      durationMs: draft.durationMs ?? null,
    };
  } catch {
    return null;
  }
}

export function saveDraft(sessionId: string, questionId: string, draft: AnswerDraft): void {
  try {
    window.localStorage.setItem(key(sessionId, questionId), JSON.stringify(draft));
  } catch {
    // Best effort.
  }
}

export function clearDraft(sessionId: string, questionId: string): void {
  try {
    window.localStorage.removeItem(key(sessionId, questionId));
  } catch {
    // Best effort.
  }
}
