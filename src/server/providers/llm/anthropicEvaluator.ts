import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import { ANSWER_SYSTEM_PROMPT, SUMMARY_SYSTEM_PROMPT, buildAnswerPrompt, buildSummaryPrompt } from "./prompt";
import {
  EvaluatorError,
  answerJudgementSchema,
  sessionSummarySchema,
  type AnswerEvaluator,
  type AnswerJudgement,
  type EvaluateAnswerInput,
  type SessionSummary,
  type SummaryInput,
} from "./types";

/**
 * Models that accept the server-side refusal fallback. On these, a request a
 * safety classifier declines is re-run on a fallback model inside the same
 * call instead of failing the evaluation.
 */
const SUPPORTS_FALLBACK = /^claude-(opus-5(-[56])?|sonnet-5-[56]|fable-5-[12])$/;
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

/** Structured-output attempts before giving up on one answer. */
const MAX_SCHEMA_ATTEMPTS = 2;

/**
 * Evaluates answers with Claude through the official SDK.
 *
 * Structured outputs constrain the reply to the zod schema, so there is no
 * JSON to parse by hand. Transport retries (429, 5xx, timeouts) are done by
 * the SDK; this class only repeats a call whose output failed the schema.
 */
export class AnthropicEvaluator implements AnswerEvaluator {
  readonly provider = "anthropic";
  readonly isHeuristic = false;
  private readonly client: Anthropic;

  constructor(
    readonly model: string,
    private readonly timeoutMs: number,
    client?: Anthropic,
  ) {
    // Zero-arg client: credentials come from the environment, never from code.
    this.client = client ?? new Anthropic();
  }

  evaluateAnswer(input: EvaluateAnswerInput): Promise<AnswerJudgement> {
    return this.structured(answerJudgementSchema, ANSWER_SYSTEM_PROMPT, buildAnswerPrompt(input));
  }

  summarize(input: SummaryInput): Promise<SessionSummary> {
    return this.structured(sessionSummarySchema, SUMMARY_SYSTEM_PROMPT, buildSummaryPrompt(input));
  }

  private async structured<Schema extends z.ZodType>(
    schema: Schema,
    system: string,
    userContent: string,
  ): Promise<z.infer<Schema>> {
    const useFallback = SUPPORTS_FALLBACK.test(this.model);
    let lastProblem = "no output";

    for (let attempt = 1; attempt <= MAX_SCHEMA_ATTEMPTS; attempt++) {
      let response;
      try {
        response = await this.client.beta.messages.parse(
          {
            model: this.model,
            max_tokens: 16_000,
            system,
            messages: [{ role: "user", content: userContent }],
            output_config: { effort: "medium", format: betaZodOutputFormat(schema) },
            ...(useFallback ? { betas: [FALLBACK_BETA], fallbacks: "default" as const } : {}),
          },
          { timeout: this.timeoutMs, maxRetries: 2 },
        );
      } catch (error) {
        const mapped = mapSdkError(error);
        if (mapped) throw mapped;
        // Not an API error: parse() raises when the JSON came back cut short.
        lastProblem = "the reply was not valid JSON";
        continue;
      }

      if (response.stop_reason === "refusal") {
        throw new EvaluatorError("refused", "The evaluation model declined to assess this answer.");
      }
      if (response.stop_reason === "end_turn" && response.parsed_output) {
        return response.parsed_output as z.infer<Schema>;
      }
      // schema_enforcement_failed, max_tokens or an empty reply: discard and retry.
      lastProblem = `stop reason "${response.stop_reason ?? "unknown"}"`;
    }

    throw new EvaluatorError("invalid_output", `The evaluation model did not return a usable result (${lastProblem}).`);
  }
}

/** Most specific first. Returns null for errors that did not come from the API. */
function mapSdkError(error: unknown): EvaluatorError | null {
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return new EvaluatorError("auth", "The evaluation service rejected the server's credentials.", { cause: error });
  }
  if (error instanceof Anthropic.RateLimitError) {
    return new EvaluatorError("rate_limited", "The evaluation service is rate limiting requests.", { cause: error });
  }
  if (error instanceof Anthropic.APIConnectionTimeoutError) {
    return new EvaluatorError("timeout", "The evaluation service took too long to respond.", { cause: error });
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return new EvaluatorError("unavailable", "The evaluation service could not be reached.", { cause: error });
  }
  if (error instanceof Anthropic.APIError) {
    return new EvaluatorError("unavailable", "The evaluation service returned an error.", { cause: error });
  }
  return null;
}
