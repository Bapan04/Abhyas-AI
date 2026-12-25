import { z } from "zod";

/**
 * The only module that reads process.env. Values are validated once and
 * cached. Nothing here is ever exposed to the browser: there is no
 * NEXT_PUBLIC_ variable in this project.
 */

/** Treat `KEY=` (empty) the same as "not set". */
const emptyToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

const optionalString = z.preprocess(emptyToUndefined, z.string().trim().optional());

const speechChoice = () =>
  z.preprocess(emptyToUndefined, z.enum(["auto", "browser", "openai"]).default("auto"));

const envSchema = z.object({
  // Hosted Postgres (Supabase, Neon, ...). When unset, an embedded Postgres
  // stored in the DATABASE_PATH folder is used instead.
  DATABASE_URL: z.preprocess(
    emptyToUndefined,
    z.string().trim().regex(/^postgres(ql)?:\/\//i).optional(),
  ),
  // Optional: the database password on its own. When set, the password
  // position in DATABASE_URL is ignored (it may still hold the placeholder).
  DATABASE_PASSWORD: z.preprocess(emptyToUndefined, z.string().optional()),
  // Optional PEM certificate of the database provider's CA, to verify the server.
  DATABASE_CA_CERT: optionalString,
  DATABASE_POOL_MAX: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(10).default(3)),
  DATABASE_PATH: optionalString.transform((v) => v ?? "./data/pg"),

  LLM_PROVIDER: z.preprocess(
    emptyToUndefined,
    z.enum(["auto", "anthropic", "openai", "heuristic"]).default("auto"),
  ),
  ANTHROPIC_API_KEY: optionalString,
  ANTHROPIC_AUTH_TOKEN: optionalString,
  ANTHROPIC_MODEL: optionalString.transform((v) => v ?? "claude-opus-5-6"),

  OPENAI_API_KEY: optionalString,
  OPENAI_BASE_URL: optionalString.transform((v) => (v ?? "https://api.openai.com/v1").replace(/\/+$/, "")),
  OPENAI_LLM_MODEL: optionalString.transform((v) => v ?? "gpt-4o-mini"),

  STT_PROVIDER: speechChoice(),
  OPENAI_STT_MODEL: optionalString.transform((v) => v ?? "whisper-1"),
  TTS_PROVIDER: speechChoice(),
  OPENAI_TTS_MODEL: optionalString.transform((v) => v ?? "tts-1"),
  OPENAI_TTS_VOICE: optionalString.transform((v) => v ?? "alloy"),

  LLM_TIMEOUT_MS: z.coerce.number().int().min(5_000).max(300_000).default(60_000),
  SPEECH_TIMEOUT_MS: z.coerce.number().int().min(5_000).max(120_000).default(30_000),

  NODE_ENV: optionalString,
});

export type Env = z.infer<typeof envSchema>;

let cached: Env | undefined;

export function getEnv(): Env {
  if (!cached) {
    const parsed = envSchema.safeParse(process.env);
    if (!parsed.success) {
      // Report variable names only: values may be secrets.
      const names = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
      throw new Error(`Invalid environment configuration: ${names}`);
    }
    cached = parsed.data;
  }
  return cached;
}

/** Tests change process.env between cases. */
export function resetEnvForTests(): void {
  cached = undefined;
}

export type LlmProviderName = "anthropic" | "openai" | "heuristic";

export function resolveLlmProvider(env: Env = getEnv()): LlmProviderName {
  if (env.LLM_PROVIDER !== "auto") return env.LLM_PROVIDER;
  if (env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN) return "anthropic";
  if (env.OPENAI_API_KEY) return "openai";
  return "heuristic";
}

function resolveSpeech(choice: "auto" | "browser" | "openai", env: Env): "server" | "browser" {
  if (choice === "browser") return "browser";
  // "openai" without a key cannot work, so fall back rather than fail every request.
  return env.OPENAI_API_KEY ? "server" : "browser";
}

export function resolveSttMode(env: Env = getEnv()): "server" | "browser" {
  return resolveSpeech(env.STT_PROVIDER, env);
}

export function resolveTtsMode(env: Env = getEnv()): "server" | "browser" {
  return resolveSpeech(env.TTS_PROVIDER, env);
}
