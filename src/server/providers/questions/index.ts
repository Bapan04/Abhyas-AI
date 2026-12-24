import { MockQuestionProvider } from "./mockProvider";
import type { QuestionProvider } from "./types";

export type { QuestionProvider, SourceQuestion } from "./types";

let provider: QuestionProvider | undefined;

/**
 * The single place that decides where questions come from.
 *
 * To integrate MargdarshakAI's question generation once a documented API is
 * available: add a class implementing `QuestionProvider` in this folder (it
 * would call that API with a server-side credential and map each item to
 * `SourceQuestion`), and return it here based on an environment variable.
 */
export function getQuestionProvider(): QuestionProvider {
  provider ??= new MockQuestionProvider();
  return provider;
}
