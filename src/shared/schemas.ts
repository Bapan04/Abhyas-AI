import { z } from "zod";
import { DIFFICULTIES, TRANSCRIPT_SOURCES } from "./types";

/** Request validation. Used by route handlers; limits are also shown in the UI. */

export const LIMITS = {
  minQuestions: 3,
  maxQuestions: 10,
  defaultQuestions: 5,
  maxTopics: 8,
  maxTranscriptChars: 8000,
  maxAnswerSeconds: 180,
  maxTtsChars: 600,
  maxAudioBytes: 12 * 1024 * 1024,
} as const;

const slug = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[a-z0-9-]+$/, "must be a lowercase id");

export const createSessionSchema = z.object({
  clientRequestId: z.uuid(),
  roleId: slug.nullish(),
  topicIds: z
    .array(slug)
    .min(1, "Select at least one topic")
    .max(LIMITS.maxTopics)
    .refine((ids) => new Set(ids).size === ids.length, "Topics must be unique"),
  difficulty: z.enum(DIFFICULTIES).nullish(),
  questionCount: z.number().int().min(LIMITS.minQuestions).max(LIMITS.maxQuestions),
});
export type CreateSessionInput = z.infer<typeof createSessionSchema>;

export const saveAnswerSchema = z.object({
  transcript: z
    .string()
    .trim()
    .min(1, "The answer is empty")
    .max(LIMITS.maxTranscriptChars, "The answer is too long"),
  source: z.enum(TRANSCRIPT_SOURCES),
  edited: z.boolean().default(false),
  durationMs: z
    .number()
    .int()
    .min(0)
    .max(60 * 60 * 1000)
    .nullish(),
});
export type SaveAnswerInput = z.infer<typeof saveAnswerSchema>;

export const ttsSchema = z.object({
  sessionId: z.uuid(),
  text: z.string().trim().min(1).max(LIMITS.maxTtsChars),
});

export const idSchema = z.uuid();
