import type { z } from "zod";
import { HttpStatusError, fetchWithTimeout, isTransientHttpError, withRetry } from "../../lib/retry";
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

const ANSWER_JSON_SHAPE = `Reply with one JSON object and nothing else, with exactly these keys:
{"evaluable": boolean, "unreliableReason": string, "confidence": "high" | "medium" | "low",
 "scores": {"accuracy": number, "depth": number, "relevance": number, "clarity": number, "communication": number},
 "feedback": string, "strengths": string[], "improvements": string[], "missedPoints": string[]}`;

const SUMMARY_JSON_SHAPE = `Reply with one JSON object and nothing else, with exactly these keys:
{"summary": string, "strengths": string[], "improvements": string[]}`;

/**
 * Evaluates answers with any OpenAI-compatible chat-completions API (OpenAI,
 * Groq, a local gateway). These providers do not all support schema-enforced
 * output, so this adapter asks for JSON mode and validates the reply itself.
 */
export class OpenAiCompatibleEvaluator implements AnswerEvaluator {
  readonly provider = "openai-compatible";
  readonly isHeuristic = false;

  constructor(
    private readonly config: { apiKey: string; baseUrl: string; timeoutMs: number },
    readonly model: string,
  ) {}

  evaluateAnswer(input: EvaluateAnswerInput): Promise<AnswerJudgement> {
    return this.structured(
      answerJudgementSchema,
      `${ANSWER_SYSTEM_PROMPT}\n\n${ANSWER_JSON_SHAPE}`,
      buildAnswerPrompt(input),
    );
  }

  summarize(input: SummaryInput): Promise<SessionSummary> {
    return this.structured(
      sessionSummarySchema,
      `${SUMMARY_SYSTEM_PROMPT}\n\n${SUMMARY_JSON_SHAPE}`,
      buildSummaryPrompt(input),
    );
  }

  private async structured<Schema extends z.ZodType>(
    schema: Schema,
    system: string,
    userContent: string,
  ): Promise<z.infer<Schema>> {
    // One extra attempt when the model returns JSON that fails validation.
    for (let attempt = 1; attempt <= 2; attempt++) {
      const text = await this.complete(system, userContent);
      try {
        const parsed = schema.safeParse(JSON.parse(text));
        if (parsed.success) return parsed.data;
      } catch {
        // Not JSON at all: fall through to the retry.
      }
    }
    throw new EvaluatorError("invalid_output", "The evaluation model did not return a usable result.");
  }

  private async complete(system: string, userContent: string): Promise<string> {
    try {
      const response = await withRetry(
        () =>
          fetchWithTimeout(
            `${this.config.baseUrl}/chat/completions`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${this.config.apiKey}`,
              },
              body: JSON.stringify({
                model: this.model,
                response_format: { type: "json_object" },
                messages: [
                  { role: "system", content: system },
                  { role: "user", content: userContent },
                ],
              }),
            },
            this.config.timeoutMs,
          ),
        { retries: 2, isRetriable: isTransientHttpError },
      );
      const body = (await response.json()) as { choices?: { message?: { content?: string | null } }[] };
      return body.choices?.[0]?.message?.content ?? "";
    } catch (error) {
      throw mapHttpError(error);
    }
  }
}

function mapHttpError(error: unknown): EvaluatorError {
  if (error instanceof HttpStatusError) {
    if (error.status === 401 || error.status === 403) {
      return new EvaluatorError("auth", "The evaluation service rejected the server's credentials.", { cause: error });
    }
    if (error.status === 429) {
      return new EvaluatorError("rate_limited", "The evaluation service is rate limiting requests.", { cause: error });
    }
    return new EvaluatorError("unavailable", "The evaluation service returned an error.", { cause: error });
  }
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
    return new EvaluatorError("timeout", "The evaluation service took too long to respond.", { cause: error });
  }
  return new EvaluatorError("unavailable", "The evaluation service could not be reached.", { cause: error });
}
