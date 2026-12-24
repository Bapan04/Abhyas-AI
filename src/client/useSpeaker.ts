"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { type BrowserVoice, type SpeakOutcome, createBrowserVoice } from "./browserSpeech";

export type { SpeakOutcome };

/**
 * The interviewer's voice (text-to-speech).
 *
 *   server TTS (if configured) -> browser speechSynthesis -> silent
 *
 * Each step falls through to the next on failure, so a provider outage
 * degrades the voice, never the interview: the question is always on screen.
 */

/** After this many server failures in a row, stop trying it for this page. */
const MAX_SERVER_FAILURES = 2;

export function useSpeaker({ sessionId, serverTts }: { sessionId: string; serverTts: boolean }) {
  const [isSpeaking, setIsSpeaking] = useState(false);

  // Bumped on every speak()/stop(); in-flight playback checks it to know it was superseded.
  const generation = useRef(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const fetchAbort = useRef<AbortController | null>(null);
  const settleRef = useRef<((outcome: SpeakOutcome) => void) | null>(null);
  const serverFailures = useRef(0);
  const audioCache = useRef(new Map<string, string>());
  const browserVoice = useRef<BrowserVoice | null>(null);

  const getBrowserVoice = useCallback(() => {
    browserVoice.current ??= createBrowserVoice();
    return browserVoice.current;
  }, []);

  const halt = useCallback(() => {
    generation.current += 1;
    fetchAbort.current?.abort();
    fetchAbort.current = null;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    browserVoice.current?.cancel();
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

  const playBrowser = useCallback(
    async (text: string, myGeneration: number): Promise<SpeakOutcome> => {
      const voice = getBrowserVoice();
      if (!voice) return "unavailable";
      const outcome = await voice.speak(text);
      return generation.current === myGeneration ? outcome : "cancelled";
    },
    [getBrowserVoice],
  );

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
    getBrowserVoice()?.warmUp();
    const cache = audioCache.current;
    return () => {
      halt();
      for (const url of cache.values()) URL.revokeObjectURL(url);
      cache.clear();
    };
  }, [getBrowserVoice, halt]);

  return { speak, stop, isSpeaking };
}
