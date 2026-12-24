import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BrowserVoice,
  CANCEL_SETTLE_MS,
  type SynthLike,
  type UtteranceLike,
  type VoiceLike,
  pickVoice,
  splitIntoSentences,
} from "@/client/browserSpeech";

const LOCAL: VoiceLike = { name: "Microsoft David", lang: "en-US", localService: true, default: true };
const REMOTE: VoiceLike = { name: "Google US English", lang: "en-US", localService: false, default: false };
const HINDI: VoiceLike = { name: "Microsoft Hemant", lang: "hi-IN", localService: true, default: false };

type Behaviour = "speaks" | "ends-at-once" | "dead" | "errors";

/** A stand-in for window.speechSynthesis whose failure modes can be chosen. */
class FakeSynth implements SynthLike {
  speaking = false;
  pending = false;
  paused = false;
  voices: VoiceLike[] = [LOCAL];
  spoken: UtteranceLike[] = [];
  cancelTimes: number[] = [];
  speakTimes: number[] = [];
  resumed = 0;
  behaviour: (utterance: UtteranceLike) => Behaviour = () => "speaks";

  private timers: ReturnType<typeof setTimeout>[] = [];
  /** Sentences queued and not yet finished: the next one plays after them. */
  private queued = 0;
  private listeners = new Set<() => void>();

  getVoices() {
    return this.voices;
  }

  addEventListener(_type: "voiceschanged", listener: () => void) {
    this.listeners.add(listener);
  }

  removeEventListener(_type: "voiceschanged", listener: () => void) {
    this.listeners.delete(listener);
  }

  /** The voice list arriving late, as it does in Chrome. */
  loadVoices(voices: VoiceLike[]) {
    this.voices = voices;
    for (const listener of [...this.listeners]) listener();
  }

  resume() {
    this.resumed += 1;
    this.paused = false;
  }

  cancel() {
    this.cancelTimes.push(Date.now());
    for (const timer of this.timers) clearTimeout(timer);
    this.timers = [];
    this.queued = 0;
    this.speaking = false;
    this.pending = false;
  }

  speak(utterance: never) {
    const item = utterance as UtteranceLike;
    this.spoken.push(item);
    this.speakTimes.push(Date.now());

    switch (this.behaviour(item)) {
      case "dead":
        return;
      case "ends-at-once":
        this.timers.push(setTimeout(() => item.onend?.({}), 2));
        return;
      case "errors":
        this.timers.push(setTimeout(() => item.onerror?.({ error: "synthesis-failed" }), 2));
        return;
      case "speaks": {
        // Each sentence takes 300 ms, one after another.
        const slot = this.queued;
        this.queued += 1;
        this.speaking = true;
        this.timers.push(setTimeout(() => item.onstart?.({}), slot * 300 + 20));
        this.timers.push(
          setTimeout(() => {
            this.queued -= 1;
            this.speaking = this.queued > 0;
            item.onend?.({});
          }, (slot + 1) * 300),
        );
      }
    }
  }
}

function setup(synth = new FakeSynth()) {
  const voice = new BrowserVoice(synth, () => ({
    voice: null,
    lang: "",
    rate: 1,
    onstart: null,
    onend: null,
    onerror: null,
  }));
  return { synth, voice };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("pickVoice", () => {
  it("prefers a voice installed on the device over a network voice", () => {
    expect(pickVoice([REMOTE, LOCAL])).toBe(LOCAL);
  });

  it("uses a network voice when no English voice is installed", () => {
    expect(pickVoice([HINDI, REMOTE])).toBe(REMOTE);
  });

  it("leaves the choice to the browser when there is no English voice", () => {
    expect(pickVoice([HINDI])).toBeNull();
    expect(pickVoice([])).toBeNull();
  });
});

describe("splitIntoSentences", () => {
  it("splits on sentence ends and keeps text without punctuation whole", () => {
    expect(splitIntoSentences("Question 1 of 3. What is a closure?")).toEqual(["Question 1 of 3.", "What is a closure?"]);
    expect(splitIntoSentences("Explain hoisting")).toEqual(["Explain hoisting"]);
  });
});

describe("BrowserVoice.speak", () => {
  it("speaks every sentence with the installed voice and reports that it finished", async () => {
    const { synth, voice } = setup();
    const result = voice.speak("Question 1 of 3. What is a closure?");
    await vi.advanceTimersByTimeAsync(1_000);

    await expect(result).resolves.toBe("finished");
    expect(synth.spoken).toHaveLength(2);
    expect(synth.spoken.every((item) => item.voice === LOCAL && item.lang === "en-US")).toBe(true);
  });

  it("does not call cancel() when nothing is playing", async () => {
    const { synth, voice } = setup();
    const result = voice.speak("What is a closure?");
    await vi.advanceTimersByTimeAsync(1_000);
    await result;

    expect(synth.cancelTimes).toEqual([]);
  });

  it("retries with the browser's default voice when the chosen voice ends without speaking", async () => {
    const { synth, voice } = setup();
    synth.behaviour = (item) => (item.voice ? "ends-at-once" : "speaks");

    const result = voice.speak("What is a closure?");
    await vi.advanceTimersByTimeAsync(2_000);

    await expect(result).resolves.toBe("finished");
    expect(synth.spoken.map((item) => item.voice)).toEqual([LOCAL, null]);
  });

  it("reports unavailable, not finished, when the engine ends at once without speaking", async () => {
    const { synth, voice } = setup();
    synth.behaviour = () => "ends-at-once";

    const result = voice.speak("What is a closure?");
    await vi.advanceTimersByTimeAsync(2_000);

    await expect(result).resolves.toBe("unavailable");
  });

  it("reports unavailable when the engine reports an error", async () => {
    const { synth, voice } = setup();
    synth.behaviour = () => "errors";

    const result = voice.speak("What is a closure?");
    await vi.advanceTimersByTimeAsync(2_000);

    await expect(result).resolves.toBe("unavailable");
  });

  it("gives up on an engine that never starts instead of waiting forever", async () => {
    const { synth, voice } = setup();
    synth.behaviour = () => "dead";

    const result = voice.speak("What is a closure?");
    await vi.advanceTimersByTimeAsync(10_000);

    await expect(result).resolves.toBe("unavailable");
  });

  it("waits for the voice list when it has not loaded yet", async () => {
    const { synth, voice } = setup();
    synth.voices = [];

    const result = voice.speak("What is a closure?");
    await vi.advanceTimersByTimeAsync(200);
    expect(synth.spoken).toHaveLength(0);

    synth.loadVoices([REMOTE, LOCAL]);
    await vi.advanceTimersByTimeAsync(1_000);

    await expect(result).resolves.toBe("finished");
    expect(synth.spoken[0]?.voice).toBe(LOCAL);
  });

  it("still speaks when the browser never provides a voice list", async () => {
    const { synth, voice } = setup();
    synth.voices = [];

    const result = voice.speak("What is a closure?");
    await vi.advanceTimersByTimeAsync(3_000);

    await expect(result).resolves.toBe("finished");
    expect(synth.spoken[0]?.voice).toBeNull();
  });

  it("resumes a paused engine before speaking", async () => {
    const { synth, voice } = setup();
    synth.paused = true;

    const result = voice.speak("What is a closure?");
    await vi.advanceTimersByTimeAsync(1_000);
    await result;

    expect(synth.resumed).toBe(1);
  });
});

describe("BrowserVoice.cancel", () => {
  it("reports cancelled and stops the engine", async () => {
    const { synth, voice } = setup();
    const result = voice.speak("One. Two. Three.");
    await vi.advanceTimersByTimeAsync(100);

    voice.cancel();

    await expect(result).resolves.toBe("cancelled");
    expect(synth.cancelTimes).toHaveLength(1);
  });

  it("leaves a gap between cancel() and the next speak(), which Chrome would otherwise drop", async () => {
    const { synth, voice } = setup();
    const first = voice.speak("One. Two. Three.");
    await vi.advanceTimersByTimeAsync(100);

    const second = voice.speak("What is a closure?");
    await vi.advanceTimersByTimeAsync(1_000);

    await expect(first).resolves.toBe("cancelled");
    await expect(second).resolves.toBe("finished");
    const cancelledAt = synth.cancelTimes[0]!;
    const nextSpeakAt = synth.speakTimes[3]!;
    expect(nextSpeakAt - cancelledAt).toBeGreaterThanOrEqual(CANCEL_SETTLE_MS);
  });

  it("makes an in-flight speak() report cancelled when a newer one starts during the voice wait", async () => {
    const { synth, voice } = setup();
    synth.voices = [];

    const first = voice.speak("One.");
    await vi.advanceTimersByTimeAsync(100);
    synth.voices = [LOCAL];
    const second = voice.speak("Two.");
    await vi.advanceTimersByTimeAsync(2_000);

    await expect(first).resolves.toBe("cancelled");
    await expect(second).resolves.toBe("finished");
    expect(synth.spoken).toHaveLength(1);
  });
});
