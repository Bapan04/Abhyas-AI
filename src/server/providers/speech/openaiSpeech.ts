import { getEnv } from "../../env";
import { HttpStatusError, fetchWithTimeout, isTransientHttpError, withRetry } from "../../lib/retry";

/**
 * Server-side speech over an OpenAI-compatible audio API (OpenAI, Groq, ...).
 * The browser never talks to the provider: it sends audio or text to our API
 * routes and the key stays here.
 */

export class SpeechProviderError extends Error {
  constructor(
    readonly code: "not_configured" | "auth" | "rate_limited" | "timeout" | "unavailable" | "empty",
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "SpeechProviderError";
  }
}

function config() {
  const env = getEnv();
  if (!env.OPENAI_API_KEY) {
    throw new SpeechProviderError("not_configured", "Server-side speech is not configured.");
  }
  return env as typeof env & { OPENAI_API_KEY: string };
}

function mapError(error: unknown): SpeechProviderError {
  if (error instanceof SpeechProviderError) return error;
  if (error instanceof HttpStatusError) {
    if (error.status === 401 || error.status === 403) {
      return new SpeechProviderError("auth", "The speech service rejected the server's credentials.", { cause: error });
    }
    if (error.status === 429) {
      return new SpeechProviderError("rate_limited", "The speech service is busy.", { cause: error });
    }
    return new SpeechProviderError("unavailable", "The speech service returned an error.", { cause: error });
  }
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
    return new SpeechProviderError("timeout", "The speech service took too long to respond.", { cause: error });
  }
  return new SpeechProviderError("unavailable", "The speech service could not be reached.", { cause: error });
}

/** Speech-to-text. Returns the transcript, which may be empty for silence. */
export async function transcribeAudio(audio: Blob, filename: string): Promise<string> {
  const env = config();
  try {
    const response = await withRetry(
      () => {
        // FormData is rebuilt per attempt: a body stream cannot be re-sent.
        const form = new FormData();
        form.append("file", audio, filename);
        form.append("model", env.OPENAI_STT_MODEL);
        form.append("language", "en");
        form.append("response_format", "json");
        return fetchWithTimeout(
          `${env.OPENAI_BASE_URL}/audio/transcriptions`,
          { method: "POST", headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}` }, body: form },
          env.SPEECH_TIMEOUT_MS,
        );
      },
      { retries: 1, isRetriable: isTransientHttpError },
    );
    const body = (await response.json()) as { text?: string };
    return (body.text ?? "").trim();
  } catch (error) {
    throw mapError(error);
  }
}

/** Text-to-speech. Returns MP3 bytes. */
export async function synthesizeSpeech(text: string): Promise<ArrayBuffer> {
  const env = config();
  try {
    const response = await withRetry(
      () =>
        fetchWithTimeout(
          `${env.OPENAI_BASE_URL}/audio/speech`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.OPENAI_API_KEY}` },
            body: JSON.stringify({
              model: env.OPENAI_TTS_MODEL,
              voice: env.OPENAI_TTS_VOICE,
              input: text,
              response_format: "mp3",
            }),
          },
          env.SPEECH_TIMEOUT_MS,
        ),
      { retries: 1, isRetriable: isTransientHttpError },
    );
    const audio = await response.arrayBuffer();
    if (audio.byteLength === 0) {
      throw new SpeechProviderError("empty", "The speech service returned no audio.");
    }
    return audio;
  } catch (error) {
    throw mapError(error);
  }
}
