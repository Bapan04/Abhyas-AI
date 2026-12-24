import { describeError } from "@/server/lib/logging";
import { ttsSchema } from "@/shared/schemas";
import { resolveTtsMode } from "@/server/env";
import { getCandidateId } from "@/server/http/candidate";
import { AppError, serviceUnavailable } from "@/server/http/errors";
import { readJson, route } from "@/server/http/handler";
import { enforceRateLimit } from "@/server/http/rateLimit";
import { SpeechProviderError, synthesizeSpeech } from "@/server/providers/speech/openaiSpeech";
import { requireOwnedSession } from "@/server/services/sessionService";

export const maxDuration = 60;

/**
 * Text-to-speech proxy for the interviewer voice. Returns MP3 audio. The
 * client falls back to the browser's speech synthesis if this fails.
 */
export const POST = route(async (request) => {
  if (resolveTtsMode() !== "server") {
    throw serviceUnavailable("Server-side speech is not enabled.", "tts_not_configured");
  }

  const { sessionId, text } = ttsSchema.parse(await readJson(request));
  const session = requireOwnedSession(await getCandidateId(), sessionId);
  enforceRateLimit("tts", session.candidateId, 120, 10 * 60_000);

  try {
    const audio = await synthesizeSpeech(text);
    return new Response(audio, {
      headers: { "Content-Type": "audio/mpeg", "Cache-Control": "private, max-age=3600" },
    });
  } catch (error) {
    if (error instanceof SpeechProviderError) {
      console.error("[tts] synthesis failed:", describeError(error));
      throw new AppError(502, "tts_failed", "The voice service is having trouble right now.");
    }
    throw error;
  }
});
