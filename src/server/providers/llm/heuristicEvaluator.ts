import { countWords } from "@/shared/rubric";
import type { AnswerEvaluator, AnswerJudgement, EvaluateAnswerInput } from "./types";

/**
 * Fallback evaluator used when no LLM is configured, so the product still
 * works end to end with zero keys.
 *
 * It does NOT understand the answer. It measures how many expected points
 * the transcript mentions, how long the answer is, and a few delivery
 * signals. Every result is reported with `low` confidence and the report
 * labels it as an estimate.
 */

const STOP_WORDS = new Set(
  `a an and are as at be been but by can could did do does for from had has have how i if in into is it its
   just may more most must not of on one or other our out over should so some such than that the their them
   then there these they this those through to under until up use used using very was we were what when
   where which while who why will with would you your each every between both rather instead also only any
   all about after before because without within across same new many much`.split(/\s+/),
);

const FILLERS = ["um", "uh", "erm", "hmm", "like", "basically", "actually", "you know", "sort of", "kind of"];

const STORY_SIGNALS = {
  situation: ["when", "project", "team", "situation", "while", "during", "deadline", "client", "internship"],
  action: ["i decided", "i built", "i implemented", "i asked", "i learned", "i spoke", "i proposed", "i fixed", "i wrote", "i took", "i created"],
  result: ["result", "outcome", "learned", "improved", "reduced", "increased", "delivered", "shipped", "finally", "in the end"],
};

function stem(word: string): string {
  return word.replace(/(ing|ed|es|s)$/u, "");
}

function keywords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((word) => word.length > 2 && !STOP_WORDS.has(word))
    .map(stem);
}

const clamp10 = (value: number) => Math.max(0, Math.min(10, Math.round(value)));

export class HeuristicEvaluator implements AnswerEvaluator {
  readonly provider = "heuristic";
  readonly model = "keyword-coverage-v1";
  readonly isHeuristic = true;

  async evaluateAnswer(input: EvaluateAnswerInput): Promise<AnswerJudgement> {
    const transcript = input.transcript.toLowerCase();
    const words = countWords(input.transcript);
    const answerStems = new Set(keywords(input.transcript));

    // Delivery signals shared by both question types.
    const fillerCount = FILLERS.reduce((n, filler) => n + (transcript.split(` ${filler} `).length - 1), 0);
    const fillerRatio = words > 0 ? fillerCount / words : 0;
    const communication = clamp10(8 - fillerRatio * 60 - (words < 20 ? 2 : 0));
    const sentences = Math.max(1, input.transcript.split(/[.!?]+/).filter((s) => s.trim()).length);
    const wordsPerSentence = words / sentences;
    const clarity = clamp10(wordsPerSentence > 60 ? 5 : words < 15 ? 4 : 7);
    const lengthFactor = Math.min(1, words / 90);

    const prefix = "Automated estimate (no AI model is configured, so the content was not actually understood). ";

    if (input.kind === "behavioral") {
      const hits = Object.values(STORY_SIGNALS).map((signals) => signals.some((s) => transcript.includes(s)));
      const structure = hits.filter(Boolean).length / hits.length;
      const hasNumbers = /\d/.test(input.transcript);
      const substance = clamp10(2 + structure * 5 + lengthFactor * 2 + (hasNumbers ? 1 : 0));
      return {
        evaluable: true,
        unreliableReason: "",
        confidence: "low",
        scores: {
          accuracy: substance,
          depth: clamp10(1 + lengthFactor * 6 + structure * 2 + (hasNumbers ? 1 : 0)),
          relevance: clamp10(3 + structure * 4 + lengthFactor * 2),
          clarity,
          communication,
        },
        feedback: `${prefix}Your answer was ${words} words and showed ${hits.filter(Boolean).length} of 3 story elements (situation, your action, result).`,
        strengths: structure === 1 ? ["The answer has a situation, an action and a result."] : [],
        improvements: [
          ...(hits[1] ? [] : ["Say what you personally did, using \"I\"."]),
          ...(hits[2] ? [] : ["End with the result and what you learned."]),
          ...(words < 60 ? ["Add specifics: aim for about a minute of speaking."] : []),
        ].slice(0, 3),
        missedPoints: [],
      };
    }

    // Technical: an expected point counts as covered when enough of its
    // significant words appear in the answer.
    const coverage = input.expectedPoints.map((point) => {
      const pointStems = [...new Set(keywords(point))];
      const matched = pointStems.filter((s) => answerStems.has(s)).length;
      return pointStems.length > 0 && matched / pointStems.length >= 0.4;
    });
    const coveredCount = coverage.filter(Boolean).length;
    const ratio = input.expectedPoints.length > 0 ? coveredCount / input.expectedPoints.length : 0;

    const questionStems = new Set(keywords(input.question));
    const onTopic = [...questionStems].filter((s) => answerStems.has(s)).length / Math.max(1, questionStems.size);

    return {
      evaluable: true,
      unreliableReason: "",
      confidence: "low",
      scores: {
        accuracy: clamp10(1 + ratio * 8),
        depth: clamp10(ratio * 6 + lengthFactor * 4),
        relevance: clamp10(2 + Math.max(ratio, onTopic) * 8),
        clarity,
        communication,
      },
      feedback: `${prefix}Your answer was ${words} words and mentioned terms from ${coveredCount} of ${input.expectedPoints.length} expected points. It cannot tell whether what you said was correct.`,
      strengths: coveredCount > 0 ? [`Touched on ${coveredCount} of the expected points.`] : [],
      improvements: [
        ...(ratio < 1 ? ["Review the points listed as not covered."] : []),
        ...(words < 40 ? ["Explain the why, not only the what, with an example."] : []),
      ],
      missedPoints: input.expectedPoints.filter((_, index) => !coverage[index]).slice(0, 4),
    };
  }
}
