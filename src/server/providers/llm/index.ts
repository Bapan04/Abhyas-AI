import { getEnv, resolveLlmProvider } from "../../env";
import { AnthropicEvaluator } from "./anthropicEvaluator";
import { HeuristicEvaluator } from "./heuristicEvaluator";
import { OpenAiCompatibleEvaluator } from "./openaiEvaluator";
import type { AnswerEvaluator } from "./types";

export * from "./types";

let evaluator: AnswerEvaluator | undefined;

/** Picks the evaluator from the environment. See `.env.example`. */
export function getEvaluator(): AnswerEvaluator {
  if (evaluator) return evaluator;
  const env = getEnv();

  switch (resolveLlmProvider(env)) {
    case "anthropic":
      evaluator = new AnthropicEvaluator(env.ANTHROPIC_MODEL, env.LLM_TIMEOUT_MS);
      break;
    case "openai":
      // Chosen explicitly but without a key: degrade instead of failing every call.
      evaluator = env.OPENAI_API_KEY
        ? new OpenAiCompatibleEvaluator(
            { apiKey: env.OPENAI_API_KEY, baseUrl: env.OPENAI_BASE_URL, timeoutMs: env.LLM_TIMEOUT_MS },
            env.OPENAI_LLM_MODEL,
          )
        : new HeuristicEvaluator();
      break;
    default:
      evaluator = new HeuristicEvaluator();
  }
  return evaluator;
}

export function describeEvaluator(): { provider: string; model: string; isHeuristic: boolean } {
  const { provider, model, isHeuristic } = getEvaluator();
  return { provider, model, isHeuristic };
}
