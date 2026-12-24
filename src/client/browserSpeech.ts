/**
 * The browser's built-in speech synthesis, wrapped so it either speaks or
 * reports that it could not. Kept free of React and of globals (the engine is
 * passed in) so the behaviour can be tested with a fake engine.
 *
 * The Web Speech API fails quietly in several ways. Each one is handled here:
 *
 *  - An engine can fire `end` at once without ever speaking. That is treated
 *    as a failure, retried once with the browser's own default voice, and
 *    reported if it happens again. It is never reported as "finished".
 *  - Chrome drops a speak() that follows cancel() too closely, so cancel() is
 *    only called when something is actually playing, and the next speak()
 *    waits a moment after it.
 *  - Network voices (for example Chrome's "Google ..." voices) can be silent
 *    when the network or the voice service is unavailable, so voices
 *    installed on the device are preferred.
 *  - Chrome loads its voice list asynchronously; the first speak() waits
 *    briefly for it instead of using an empty list.
 *  - Chrome stops firing events for an utterance that was garbage collected,
 *    so every queued utterance is kept referenced until it settles.
 */

export type SpeakOutcome =
  /** Played to the end. */
  | "finished"
  /** Interrupted by cancel() or a newer speak(). */
  | "cancelled"
  /** The engine could not produce speech. */
  | "unavailable";

/** The parts of SpeechSynthesisVoice this module reads. */
export interface VoiceLike {
  readonly name: string;
  readonly lang: string;
  readonly localService: boolean;
  readonly default: boolean;
}

/** The parts of SpeechSynthesisUtterance this module uses. */
export interface UtteranceLike {
  voice: VoiceLike | null;
  lang: string;
  rate: number;
  onstart: ((event: unknown) => void) | null;
  onend: ((event: unknown) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
}

/** The parts of window.speechSynthesis this module uses. */
export interface SynthLike {
  readonly speaking: boolean;
  readonly pending: boolean;
  readonly paused: boolean;
  cancel(): void;
  resume(): void;
  speak(utterance: never): void;
  getVoices(): VoiceLike[];
  addEventListener?: (type: "voiceschanged", listener: () => void) => void;
  removeEventListener?: (type: "voiceschanged", listener: () => void) => void;
}

/** Gap left between cancel() and the next speak(). */
export const CANCEL_SETTLE_MS = 150;
/** How long the first speak() waits for the voice list to load. */
export const VOICES_WAIT_MS = 1_000;
/** No `start` event within this time means the engine is not speaking. */
export const START_TIMEOUT_MS = 3_000;
/** An `end` with no `start` sooner than this means nothing was spoken. */
const SILENT_END_MS = 400;

type AttemptOutcome = SpeakOutcome | "silent";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Sentence-sized pieces: Chrome cuts off long single utterances. */
export function splitIntoSentences(text: string): string[] {
  const parts = text.match(/[^.!?]+[.!?]*/g)?.map((part) => part.trim()).filter(Boolean);
  return parts && parts.length > 0 ? parts : [text];
}

/**
 * English voice to use, preferring ones installed on the device. Returns null
 * to let the browser use its default.
 */
export function pickVoice(voices: VoiceLike[]): VoiceLike | null {
  const english = voices.filter((voice) => voice.lang.toLowerCase().startsWith("en"));
  if (english.length === 0) return null;
  const local = english.filter((voice) => voice.localService);
  const pool = local.length > 0 ? local : english;
  return pool.find((voice) => voice.default) ?? pool[0] ?? null;
}

export class BrowserVoice {
  /** Bumped by every speak() and cancel(); older runs see it and stop. */
  private run = 0;
  private lastCancelAt = Number.NEGATIVE_INFINITY;
  private settleCurrent: ((outcome: AttemptOutcome) => void) | null = null;
  /** Keeps queued utterances alive until they settle. */
  private live: UtteranceLike[] = [];
  private voicesWaited = false;

  constructor(
    private readonly synth: SynthLike,
    private readonly createUtterance: (text: string) => UtteranceLike,
  ) {}

  /** Asks the browser to start loading its voice list. */
  warmUp(): void {
    this.synth.getVoices();
  }

  /** Stops anything playing. Safe to call when idle. */
  cancel(): void {
    this.run += 1;
    const settle = this.settleCurrent;
    this.settleCurrent = null;
    settle?.("cancelled");
    this.stopEngine();
  }

  async speak(text: string): Promise<SpeakOutcome> {
    this.cancel();
    const myRun = this.run;
    const superseded = () => this.run !== myRun;

    const voices = await this.loadVoices();
    if (superseded()) return "cancelled";
    await this.waitAfterCancel();
    if (superseded()) return "cancelled";

    let outcome = await this.attempt(text, pickVoice(voices), superseded);
    if (outcome === "silent" && !superseded()) {
      // The chosen voice produced nothing: try once more with the browser's default.
      this.stopEngine(true);
      await this.waitAfterCancel();
      if (superseded()) return "cancelled";
      outcome = await this.attempt(text, null, superseded);
    }

    if (outcome === "silent") {
      if (superseded()) return "cancelled";
      this.stopEngine(true);
      return "unavailable";
    }
    return outcome;
  }

  private stopEngine(force = false): void {
    if (force || this.synth.speaking || this.synth.pending) {
      this.synth.cancel();
      this.lastCancelAt = Date.now();
    }
    this.live = [];
  }

  private async waitAfterCancel(): Promise<void> {
    const remaining = CANCEL_SETTLE_MS - (Date.now() - this.lastCancelAt);
    if (remaining > 0) await sleep(remaining);
  }

  private async loadVoices(): Promise<VoiceLike[]> {
    const ready = this.synth.getVoices();
    if (ready.length > 0 || this.voicesWaited) return ready;
    this.voicesWaited = true;

    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.synth.removeEventListener?.("voiceschanged", done);
        resolve();
      };
      const timer = setTimeout(done, VOICES_WAIT_MS);
      this.synth.addEventListener?.("voiceschanged", done);
    });
    return this.synth.getVoices();
  }

  private attempt(text: string, voice: VoiceLike | null, superseded: () => boolean): Promise<AttemptOutcome> {
    return new Promise<AttemptOutcome>((resolve) => {
      const beganAt = Date.now();
      let started = false;
      let settled = false;

      const settle = (outcome: AttemptOutcome) => {
        if (settled) return;
        settled = true;
        clearTimeout(startWatchdog);
        clearTimeout(endWatchdog);
        if (this.settleCurrent === settle) this.settleCurrent = null;
        resolve(outcome);
      };
      this.settleCurrent = settle;

      const startWatchdog = setTimeout(() => {
        if (!started) settle("silent");
      }, START_TIMEOUT_MS);
      // Some engines never fire `end`. Never leave the caller waiting forever.
      const endWatchdog = setTimeout(() => settle(started ? "finished" : "silent"), 15_000 + text.length * 90);

      const chunks = splitIntoSentences(text);
      const utterances = chunks.map((chunk, index) => {
        const utterance = this.createUtterance(chunk);
        if (voice) utterance.voice = voice;
        utterance.lang = voice?.lang ?? "en-US";
        utterance.rate = 0.97;
        utterance.onstart = () => {
          started = true;
          clearTimeout(startWatchdog);
        };
        utterance.onerror = () => settle(superseded() ? "cancelled" : "silent");
        if (index === chunks.length - 1) {
          utterance.onend = () => {
            // `end` without `start`, straight away: the engine skipped it.
            const spoke = started || Date.now() - beganAt >= SILENT_END_MS;
            settle(spoke ? "finished" : "silent");
          };
        }
        return utterance;
      });

      this.live = utterances;
      try {
        // A paused engine queues speech and never plays it.
        if (this.synth.paused) this.synth.resume();
        for (const utterance of utterances) this.synth.speak(utterance as never);
      } catch {
        settle("silent");
      }
    });
  }
}

/** A BrowserVoice on the real engine, or null where the browser has none. */
export function createBrowserVoice(): BrowserVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window) || typeof SpeechSynthesisUtterance === "undefined") {
    return null;
  }
  return new BrowserVoice(
    window.speechSynthesis as unknown as SynthLike,
    (text) => new SpeechSynthesisUtterance(text) as unknown as UtteranceLike,
  );
}
