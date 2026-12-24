"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";

/**
 * The interviewer's voice (text-to-speech).
 *
 *   server TTS (if configured) -> browser speechSynthesis -> silent
 *
 * Each step falls through to the next on failure, so a provider outage
 * degrades the voice, never the interview: the question is always on screen.
 */

export type SpeakOutcome =
  /** Played to the end. */
  | "finished"
  /** Interrupted by stop() or a newer speak(). */
  | "cancelled"
  /** No way to produce audio; the caller should say the question is text-only. */
  | "unavailable";

/** After this many server failures in a row, stop trying it for this page. */
const MAX_SERVER_FAILURES = 2;

function pickVoice(): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith("en"));
  if (voices.length === 0) return null;
  const preferred = [/natural/i, /google.*english/i, /samantha|aria|jenny|libby/i];
  for (const pattern of preferred) {
    const match = voices.find((v) => pattern.test(v.name));
    if (match) return match;
  }
  return voices.find((v) => v.default) ?? voices[0] ?? null;
}

export function useSpeaker({ sessionId, serverTts }: { sessionId: string; serverTts: boolean }) {
  const [isSpeaking, setIsSpeaking] = useState(false);

  // Bumped on every speak()/stop(); in-flight playback checks it to know it was superseded.
  const generation = useRef(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const fetchAbort = useRef<AbortController | null>(null);
  const settleRef = useRef<((outcome: SpeakOutcome) => void) | null>(null);
  const serverFailures = useRef(0);
  const audioCache = useRef(new Map<string, string>());

  const halt = useCallback(() => {
    generation.current += 1;
    fetchAbort.current?.abort();
    fetchAbort.current = null;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    settleRef.current?.("cancelled");
    settleRef.current = null;
  }, []);

  const stop = useCallback(() => {
    halt();
    setIsSpeaking(false);
  }, [halt]);

  const playServer = useCallback(
    async (text: string, myGeneration: number): Promise<SpeakOutcome> => {
      try {
        let url = audioCache.current.get(text);
        if (!url) {
          const controller = new AbortController();
          fetchAbort.current = controller;
          const blob = await api.synthesize(sessionId, text, controller.signal);
          if (generation.current !== myGeneration) return "cancelled";
          url = URL.createObjectURL(blob);
          audioCache.current.set(text, url); // "Repeat question" replays without a new request
        }

        const audio = new Audio(url);
        audioRef.current = audio;
        const outcome = new Promise<SpeakOutcome>((resolve) => {
          settleRef.current = resolve;
          audio.onended = () => resolve("finished");
          audio.onerror = () => resolve("unavailable");
        });
        await audio.play();
        serverFailures.current = 0;
        return await outcome;
      } catch {
        if (generation.current !== myGeneration) return "cancelled";
        serverFailures.current += 1;
        return "unavailable";
      }
    },
    [sessionId],
  );

  const playBrowser = useCallback((text: string, myGeneration: number): Promise<SpeakOutcome> => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      return Promise.resolve("unavailable");
    }
    const synth = window.speechSynthesis;

    return new Promise<SpeakOutcome>((resolve) => {
      let settled = false;
      let started = false;
      const settle = (outcome: SpeakOutcome) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(startWatchdog);
        window.clearTimeout(endWatchdog);
        resolve(outcome);
      };
      settleRef.current = settle;

      // Some engines silently never start (no voices installed, blocked audio).
      const startWatchdog = window.setTimeout(() => {
        if (!started) {
          synth.cancel();
          settle("unavailable");
        }
      }, 4_000);
      // And some never fire `end`. Never leave the UI stuck on "Speaking".
      const endWatchdog = window.setTimeout(() => settle("finished"), 15_000 + text.length * 90);

      // Sentence-sized utterances avoid Chrome cutting off long ones.
      const chunks = text.match(/[^.!?]+[.!?]*/g)?.map((s) => s.trim()).filter(Boolean) ?? [text];
      const voice = pickVoice();

      synth.cancel();
      chunks.forEach((chunk, index) => {
        const utterance = new SpeechSynthesisUtterance(chunk);
        if (voice) utterance.voice = voice;
        utterance.lang = voice?.lang ?? "en-US";
        utterance.rate = 0.97;
        utterance.onstart = () => {
          started = true;
        };
        utterance.onerror = (event) => {
          if (generation.current !== myGeneration) return settle("cancelled");
          settle(event.error === "interrupted" || event.error === "canceled" ? "cancelled" : "unavailable");
        };
        if (index === chunks.length - 1) utterance.onend = () => settle("finished");
        synth.speak(utterance);
      });
    });
  }, []);

  const speak = useCallback(
    async (text: string): Promise<SpeakOutcome> => {
      halt();
      const myGeneration = generation.current;
      setIsSpeaking(true);

      let outcome: SpeakOutcome = "unavailable";
      if (serverTts && serverFailures.current < MAX_SERVER_FAILURES) {
        outcome = await playServer(text, myGeneration);
      }
      if (outcome === "unavailable" && generation.current === myGeneration) {
        outcome = await playBrowser(text, myGeneration);
      }

      if (generation.current === myGeneration) {
        settleRef.current = null;
        setIsSpeaking(false);
      }
      return outcome;
    },
    [halt, playBrowser, playServer, serverTts],
  );

  // Voices load asynchronously in Chrome; asking early warms the list.
  useEffect(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.getVoices();
    }
    const cache = audioCache.current;
    return () => {
      halt();
      for (const url of cache.values()) URL.revokeObjectURL(url);
      cache.clear();
    };
  }, [halt]);

  return { speak, stop, isSpeaking };
}
