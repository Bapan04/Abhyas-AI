"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { SpeechMode, TranscriptSource } from "@/shared/types";
import { api } from "./api";
import {
  codeFromMediaError,
  codeFromRecognitionError,
  describeVoiceError,
  type VoiceErrorCode,
  type VoiceIssue,
} from "./voiceErrors";

/**
 * Captures a spoken answer and turns it into text (speech-to-text).
 *
 * Two strategies, chosen from what the server offers and the browser supports:
 *
 *  "recorder"     MediaRecorder -> POST /api/stt. The quality path. Where the
 *                 browser also has SpeechRecognition (desktop Chromium) it
 *                 runs alongside as a live preview and as a fallback
 *                 transcript if the server call fails.
 *  "recognition"  The browser's SpeechRecognition only. No key needed.
 *  "none"         No microphone API: the candidate types.
 */

// ---- Minimal Web Speech API typings (not in lib.dom) ------------------------

interface RecognitionResult {
  readonly isFinal: boolean;
  readonly 0: { readonly transcript: string };
}
interface RecognitionEvent {
  readonly resultIndex: number;
  readonly results: { readonly length: number; [index: number]: RecognitionResult };
}
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionConstructor = new () => Recognition;

function getRecognitionConstructor(): RecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: RecognitionConstructor;
    webkitSpeechRecognition?: RecognitionConstructor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

// ---- Live recognition -------------------------------------------------------

/**
 * Wraps SpeechRecognition for long answers. Chrome ends a recognition session
 * after a pause even in continuous mode, so this restarts it and keeps the
 * text finalised so far: a pause to think does not lose the first half.
 */
class LiveRecognizer {
  private recognition: Recognition | null = null;
  private finalText = "";
  private interimText = "";
  private wanted = false;
  private onEnded: (() => void) | null = null;

  constructor(
    private readonly Ctor: RecognitionConstructor,
    private readonly onUpdate: (finalText: string, interimText: string) => void,
    private readonly onFatal: (code: VoiceErrorCode, heardSoFar: string) => void,
  ) {}

  start(): void {
    this.finalText = "";
    this.interimText = "";
    this.wanted = true;
    this.begin();
  }

  private begin(): void {
    const recognition = new this.Ctor();
    recognition.lang = navigator.language?.toLowerCase().startsWith("en") ? navigator.language : "en-US";
    recognition.continuous = true;
    recognition.interimResults = true;

    recognition.onresult = (event) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (!result) continue;
        const text = result[0].transcript;
        if (result.isFinal) this.finalText = `${this.finalText} ${text}`.trim();
        else interim += text;
      }
      this.interimText = interim.trim();
      this.onUpdate(this.finalText, this.interimText);
    };

    recognition.onerror = (event) => {
      const code = codeFromRecognitionError(event.error);
      if (code && this.wanted) {
        this.wanted = false;
        this.onFatal(code, this.snapshot());
      }
    };

    recognition.onend = () => {
      // Keep whatever was still interim when the engine stopped.
      if (this.interimText) {
        this.finalText = `${this.finalText} ${this.interimText}`.trim();
        this.interimText = "";
        this.onUpdate(this.finalText, "");
      }
      if (this.wanted) {
        try {
          this.begin();
          return;
        } catch {
          this.wanted = false;
        }
      }
      this.onEnded?.();
    };

    this.recognition = recognition;
    recognition.start();
  }

  /** Everything heard so far, including words not yet finalised. */
  snapshot(): string {
    return `${this.finalText} ${this.interimText}`.trim();
  }

  /** Stops and resolves with everything heard. Never hangs. */
  stop(): Promise<string> {
    this.wanted = false;
    return new Promise((resolve) => {
      const finish = () => {
        window.clearTimeout(timer);
        this.onEnded = null;
        resolve(`${this.finalText} ${this.interimText}`.trim());
      };
      const timer = window.setTimeout(finish, 1_500);
      this.onEnded = finish;
      try {
        this.recognition?.stop();
      } catch {
        finish();
      }
    });
  }

  abort(): void {
    this.wanted = false;
    this.onEnded = null;
    try {
      this.recognition?.abort();
    } catch {
      // Already stopped.
    }
  }
}

// ---- Hook -------------------------------------------------------------------

export type CaptureStrategy = "recorder" | "recognition" | "none";

export interface CaptureResult {
  transcript: string;
  source: TranscriptSource;
  durationMs: number;
  /** Shown above the transcript, e.g. when a fallback transcript was used. */
  notice?: string;
}

export type CaptureOutcome = { result: CaptureResult; issue?: undefined } | { result?: undefined; issue: VoiceIssue };

const RECORDER_MIME_TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];

function detectStrategy(sttMode: SpeechMode): CaptureStrategy {
  if (typeof window === "undefined") return "none";
  const canRecord =
    typeof navigator.mediaDevices?.getUserMedia === "function" && typeof window.MediaRecorder !== "undefined";
  if (sttMode === "server" && canRecord) return "recorder";
  return getRecognitionConstructor() ? "recognition" : "none";
}

/** Two mic consumers at once is unreliable on phones, so no live preview there. */
const isMobile = () => typeof navigator !== "undefined" && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

export function useAnswerCapture(options: {
  sessionId: string;
  sttMode: SpeechMode;
  maxSeconds: number;
  /**
   * Capture stopped by itself (the speech service failed mid-answer).
   * `partialTranscript` is whatever was heard before that, so it is not lost.
   */
  onInterrupted: (issue: VoiceIssue, partialTranscript: string) => void;
  /** The time limit was reached; the caller should call stop(). */
  onTimeLimit: () => void;
}) {
  const { sessionId, sttMode, maxSeconds } = options;

  const [strategy, setStrategy] = useState<CaptureStrategy>("none");
  const [isListening, setIsListening] = useState(false);
  const [liveText, setLiveText] = useState("");
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [hasPendingAudio, setHasPendingAudio] = useState(false);

  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recognizerRef = useRef<LiveRecognizer | null>(null);
  const startedAtRef = useRef(0);
  const tickRef = useRef<number | null>(null);
  const pendingAudioRef = useRef<{ blob: Blob; durationMs: number } | null>(null);
  const micVerifiedRef = useRef(false);

  // Latest callbacks without re-creating the capture functions.
  const callbacksRef = useRef(options);
  useEffect(() => {
    callbacksRef.current = options;
  });

  useEffect(() => {
    setStrategy(detectStrategy(sttMode));
  }, [sttMode]);

  const releaseMic = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }, []);

  const stopTimer = useCallback(() => {
    if (tickRef.current !== null) window.clearInterval(tickRef.current);
    tickRef.current = null;
  }, []);

  const startTimer = useCallback(() => {
    startedAtRef.current = Date.now();
    setElapsedSeconds(0);
    stopTimer();
    tickRef.current = window.setInterval(() => {
      const seconds = Math.floor((Date.now() - startedAtRef.current) / 1000);
      setElapsedSeconds(seconds);
      if (seconds >= maxSeconds) {
        stopTimer();
        callbacksRef.current.onTimeLimit();
      }
    }, 250);
  }, [maxSeconds, stopTimer]);

  const makeRecognizer = useCallback((fatalIsInterruption: boolean): LiveRecognizer | null => {
    const Ctor = getRecognitionConstructor();
    if (!Ctor) return null;
    return new LiveRecognizer(
      Ctor,
      (finalText, interimText) => setLiveText(`${finalText} ${interimText}`.trim()),
      (code, heardSoFar) => {
        // In recorder mode recognition is only a preview: losing it is not fatal.
        if (!fatalIsInterruption) return;
        stopTimer();
        setIsListening(false);
        recognizerRef.current = null;
        callbacksRef.current.onInterrupted(describeVoiceError(code), heardSoFar);
      },
    );
  }, [stopTimer]);

  /** Asks for the microphone. Returns an issue instead of throwing. */
  const acquireMic = useCallback(async (): Promise<{ stream: MediaStream } | { issue: VoiceIssue }> => {
    if (!window.isSecureContext) return { issue: describeVoiceError("insecure-context") };
    if (typeof navigator.mediaDevices?.getUserMedia !== "function") {
      return { issue: describeVoiceError("not-supported") };
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      micVerifiedRef.current = true;
      return { stream };
    } catch (error) {
      return { issue: describeVoiceError(codeFromMediaError(error)) };
    }
  }, []);

  /** Pre-interview microphone test. */
  const checkMicrophone = useCallback(async (): Promise<VoiceIssue | null> => {
    const acquired = await acquireMic();
    if ("issue" in acquired) return acquired.issue;
    acquired.stream.getTracks().forEach((track) => track.stop());
    return null;
  }, [acquireMic]);

  const start = useCallback(async (): Promise<VoiceIssue | null> => {
    if (strategy === "none") return describeVoiceError("not-supported");
    setLiveText("");
    pendingAudioRef.current = null;
    setHasPendingAudio(false);

    if (strategy === "recorder") {
      const acquired = await acquireMic();
      if ("issue" in acquired) return acquired.issue;
      streamRef.current = acquired.stream;

      try {
        const mimeType = RECORDER_MIME_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
        const recorder = new MediaRecorder(acquired.stream, mimeType ? { mimeType } : undefined);
        chunksRef.current = [];
        recorder.ondataavailable = (event) => {
          if (event.data.size > 0) chunksRef.current.push(event.data);
        };
        // 1-second slices: audio captured so far survives an abrupt stop.
        recorder.start(1_000);
        recorderRef.current = recorder;
      } catch {
        releaseMic();
        return describeVoiceError("not-supported");
      }

      if (!isMobile()) {
        recognizerRef.current = makeRecognizer(false);
        try {
          recognizerRef.current?.start();
        } catch {
          recognizerRef.current = null;
        }
      }
    } else {
      // Recognition reports permission problems late and vaguely, so check the
      // microphone directly first for a precise error. Once per page is enough.
      if (!micVerifiedRef.current) {
        const issue = await checkMicrophone();
        if (issue && issue.code !== "not-supported") return issue;
      }
      recognizerRef.current = makeRecognizer(true);
      try {
        recognizerRef.current?.start();
      } catch {
        recognizerRef.current = null;
        return describeVoiceError("unknown");
      }
    }

    startTimer();
    setIsListening(true);
    return null;
  }, [acquireMic, checkMicrophone, makeRecognizer, releaseMic, startTimer, strategy]);

  const transcribePending = useCallback(
    async (previewText: string): Promise<CaptureOutcome> => {
      const pending = pendingAudioRef.current;
      if (!pending) return { issue: describeVoiceError("no-speech") };

      try {
        const transcript = (await api.transcribe(sessionId, pending.blob)).trim();
        pendingAudioRef.current = null;
        setHasPendingAudio(false);
        if (transcript) return { result: { transcript, source: "server_stt", durationMs: pending.durationMs } };
        if (previewText) return { result: { transcript: previewText, source: "browser_stt", durationMs: pending.durationMs } };
        return { issue: describeVoiceError("no-speech") };
      } catch {
        if (previewText) {
          pendingAudioRef.current = null;
          setHasPendingAudio(false);
          return {
            result: {
              transcript: previewText,
              source: "browser_stt",
              durationMs: pending.durationMs,
              notice:
                "The transcription service did not respond, so this is your browser's live transcript. Please check it before submitting.",
            },
          };
        }
        // Keep the recording so the candidate can retry without re-answering.
        setHasPendingAudio(true);
        return { issue: describeVoiceError("stt-failed") };
      }
    },
    [sessionId],
  );

  const stop = useCallback(async (): Promise<CaptureOutcome> => {
    stopTimer();
    setIsListening(false);
    const durationMs = Date.now() - startedAtRef.current;

    const recognizer = recognizerRef.current;
    recognizerRef.current = null;

    if (strategy === "recorder") {
      const recorder = recorderRef.current;
      recorderRef.current = null;
      const previewPromise = recognizer ? recognizer.stop() : Promise.resolve("");

      const blob = await new Promise<Blob | null>((resolve) => {
        if (!recorder || recorder.state === "inactive") return resolve(null);
        const timer = window.setTimeout(() => resolve(null), 3_000);
        recorder.onstop = () => {
          window.clearTimeout(timer);
          resolve(new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" }));
        };
        recorder.stop();
      });
      releaseMic();
      const previewText = await previewPromise;

      if (!blob || blob.size < 1_500) {
        return previewText
          ? { result: { transcript: previewText, source: "browser_stt", durationMs } }
          : { issue: describeVoiceError("no-speech") };
      }
      pendingAudioRef.current = { blob, durationMs };
      return transcribePending(previewText);
    }

    const transcript = recognizer ? await recognizer.stop() : "";
    setLiveText(transcript);
    return transcript
      ? { result: { transcript, source: "browser_stt", durationMs } }
      : { issue: describeVoiceError("no-speech") };
  }, [releaseMic, stopTimer, strategy, transcribePending]);

  /** Re-send a recording whose transcription failed. */
  const retryTranscription = useCallback(() => transcribePending(""), [transcribePending]);

  /** Abandon the current capture without producing a result. */
  const cancel = useCallback(() => {
    stopTimer();
    setIsListening(false);
    recognizerRef.current?.abort();
    recognizerRef.current = null;
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder && recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        // Already stopped.
      }
    }
    releaseMic();
  }, [releaseMic, stopTimer]);

  // Never leave the microphone on after leaving the page.
  useEffect(() => cancel, [cancel]);

  return {
    strategy,
    isListening,
    liveText,
    elapsedSeconds,
    hasPendingAudio,
    start,
    stop,
    cancel,
    retryTranscription,
    checkMicrophone,
  };
}
