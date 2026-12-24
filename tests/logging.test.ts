import { describe, expect, it } from "vitest";
import { describeError } from "@/server/lib/logging";
import { HttpStatusError } from "@/server/lib/retry";
import { EvaluatorError } from "@/server/providers/llm";

describe("describeError", () => {
  it("prints one line with the code, the status and the cause chain", () => {
    const upstream = new HttpStatusError(503, '{"secret":"upstream body"}');
    const error = new EvaluatorError("unavailable", "The evaluation service returned an error.", { cause: upstream });
    const line = describeError(error);
    expect(line).toBe(
      "EvaluatorError code=unavailable The evaluation service returned an error. <- HttpStatusError status=503 Upstream responded with HTTP 503",
    );
    expect(line).not.toContain("\n");
  });

  it("never includes the upstream response body", () => {
    const line = describeError(new HttpStatusError(500, "candidate transcript or provider payload"));
    expect(line).not.toContain("candidate transcript");
  });

  it("handles values that are not errors", () => {
    expect(describeError("boom")).toBe("boom");
  });
});
