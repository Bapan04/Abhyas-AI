/**
 * Every way the microphone or a speech service can fail, mapped to a message
 * that tells the candidate what happened and what to do next.
 */

export type VoiceErrorCode =
  | "permission-denied"
  | "no-device"
  | "device-busy"
  | "insecure-context"
  | "not-supported"
  | "network"
  | "no-speech"
  | "stt-failed"
  | "unknown";

export interface VoiceIssue {
  code: VoiceErrorCode;
  title: string;
  guidance: string[];
  /** True when trying the same action again can work without other changes. */
  canRetry: boolean;
}

const ISSUES: Record<VoiceErrorCode, Omit<VoiceIssue, "code">> = {
  "permission-denied": {
    title: "Microphone access is blocked",
    guidance: [
      "Click the lock or microphone icon in the address bar and set Microphone to Allow.",
      "Then press Start answer again. If nothing changes, reload the page: your progress is saved.",
      "You can also type your answer instead.",
    ],
    canRetry: true,
  },
  "no-device": {
    title: "No microphone was found",
    guidance: [
      "Plug in a microphone or headset, or check that one is enabled in your system sound settings.",
      "Then press Start answer again, or type your answer instead.",
    ],
    canRetry: true,
  },
  "device-busy": {
    title: "The microphone is in use by another app",
    guidance: [
      "Close other apps or tabs that are using the microphone (video calls, recorders).",
      "Then press Start answer again.",
    ],
    canRetry: true,
  },
  "insecure-context": {
    title: "The microphone needs a secure connection",
    guidance: [
      "Browsers only allow the microphone on HTTPS pages or on localhost.",
      "Open the site over https://, or type your answers instead.",
    ],
    canRetry: false,
  },
  "not-supported": {
    title: "Voice capture is not supported in this browser",
    guidance: [
      "Use a recent version of Chrome or Edge for voice answers.",
      "You can continue here by typing your answers.",
    ],
    canRetry: false,
  },
  network: {
    title: "The speech service could not be reached",
    guidance: [
      "Check your internet connection, then try recording again.",
      "Anything already captured is kept. You can also type your answer.",
    ],
    canRetry: true,
  },
  "no-speech": {
    title: "No speech was detected",
    guidance: [
      "Check that the right microphone is selected and not muted, and speak a little closer to it.",
      "Press Start answer to try again, or type your answer instead.",
    ],
    canRetry: true,
  },
  "stt-failed": {
    title: "Your answer was recorded but could not be transcribed",
    guidance: [
      "The transcription service did not respond. Your recording is still here.",
      "Press Retry transcription, record again, or type your answer.",
    ],
    canRetry: true,
  },
  unknown: {
    title: "Something went wrong with the microphone",
    guidance: ["Try again. If it keeps happening, reload the page (your progress is saved) or type your answer."],
    canRetry: true,
  },
};

export function describeVoiceError(code: VoiceErrorCode): VoiceIssue {
  return { code, ...ISSUES[code] };
}

/** Errors thrown by `navigator.mediaDevices.getUserMedia`. */
export function codeFromMediaError(error: unknown): VoiceErrorCode {
  const name = error instanceof DOMException || error instanceof Error ? error.name : "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "permission-denied";
    case "NotFoundError":
    case "OverconstrainedError":
      return "no-device";
    case "NotReadableError":
    case "AbortError":
      return "device-busy";
    case "TypeError":
      return "not-supported";
    default:
      return "unknown";
  }
}

/**
 * `SpeechRecognitionErrorEvent.error` values. Returns null for the ones that
 * are part of normal operation (silence, our own stop).
 */
export function codeFromRecognitionError(error: string): VoiceErrorCode | null {
  switch (error) {
    case "no-speech":
    case "aborted":
      return null;
    case "not-allowed":
    case "service-not-allowed":
      return "permission-denied";
    case "audio-capture":
      return "no-device";
    case "network":
      return "network";
    case "language-not-supported":
      return "not-supported";
    default:
      return "unknown";
  }
}
