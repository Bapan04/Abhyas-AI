import { LIMITS } from "@/shared/schemas";
import type { CatalogDTO } from "@/shared/types";
import { resolveSttMode, resolveTtsMode } from "@/server/env";
import { json, route } from "@/server/http/handler";
import { describeEvaluator } from "@/server/providers/llm";
import { getQuestionProvider } from "@/server/providers/questions";

export const dynamic = "force-dynamic";

/**
 * Everything the setup screen needs: what can be selected, and which
 * providers are active. Only provider *names* are returned, never keys.
 */
export const GET = route(async () => {
  const provider = getQuestionProvider();
  const catalog = await provider.getCatalog();
  const body: CatalogDTO = {
    roles: catalog.roles,
    topics: catalog.topics,
    limits: {
      minQuestions: LIMITS.minQuestions,
      maxQuestions: LIMITS.maxQuestions,
      defaultQuestions: LIMITS.defaultQuestions,
    },
    questionSource: { name: provider.name, isMock: provider.isMock },
    voice: { stt: resolveSttMode(), tts: resolveTtsMode() },
    evaluator: describeEvaluator(),
  };
  return json(body);
});
