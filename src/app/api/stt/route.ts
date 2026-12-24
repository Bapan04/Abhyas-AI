import { describeError } from "@/server/lib/logging";
import { LIMITS } from "@/shared/schemas";
import { resolveSttMode } from "@/server/env";
import { getCandidateId } from "@/server/http/candidate";
import { AppError, badRequest, serviceUnavailable } from "@/server/http/errors";
import { json, route } from "@/server/http/handler";
import { parseId } from "@/server/http/params";
import { enforceRateLimit } from "@/server/http/rateLimit";
import { SpeechProviderError, transcribeAudio } from "@/server/providers/speech/openaiSpeech";
import { requireOwnedSession } from "@/server/services/sessionService";

export const maxDuration = 60;

const EXTENSION_BY_TYPE: Record<string, string> = {
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mp4": "mp4",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
};

/**
 * Speech-to-text proxy. The browser uploads the recorded answer; the provider
 * key stays on the server. Requires an interview the caller owns and is rate
 * limited, so the endpoint cannot be used as an open transcription service.
 */
export const POST = route(async (request) => {
  if (resolveSttMode() !== "server") {
    throw serviceUnavailable("Server-side transcription is not enabled.", "stt_not_configured");
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw badRequest("Expected a multipart form upload.");
  }

  const sessionId = parseId(String(form.get("sessionId") ?? ""));
  const candidateId = await getCandidateId();
  const session = requireOwnedSession(candidateId, sessionId);
  if (session.status !== "in_progress") {
    throw new AppError(409, "session_ended", "This interview is not in progress.");
  }
  enforceRateLimit("stt", session.candidateId, 60, 10 * 60_000);

  const audio = form.get("audio");
  if (!(audio instanceof Blob) || audio.size === 0) {
    throw badRequest("No audio was received. Please record your answer again.", "empty_audio");
  }
  if (audio.size > LIMITS.maxAudioBytes) {
    throw new AppError(413, "audio_too_large", "The recording is too long. Please keep answers under three minutes.");
  }
  // "audio/webm;codecs=opus" -> "audio/webm"
  const baseType = audio.type.split(";")[0]?.trim().toLowerCase() ?? "";
  const extension = EXTENSION_BY_TYPE[baseType];
  if (!extension) throw new AppError(415, "unsupported_audio", "This audio format is not supported.");

  try {
    const transcript = await transcribeAudio(audio, `answer.${extension}`);
    return json({ transcript });
  } catch (error) {
    if (error instanceof SpeechProviderError) {
      console.error("[stt] transcription failed:", describeError(error));
      throw new AppError(502, "stt_failed", "The transcription service is having trouble right now.");
    }
    throw error;
  }
});
