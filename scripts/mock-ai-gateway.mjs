// A local TEST DOUBLE for an OpenAI-compatible API. It is not an AI model.
//
// It exists so the server-side integration path (HTTP call, retries, JSON
// validation, failure and recovery) can be exercised without real credentials:
//
//   POST /chat/completions       canned evaluation / summary JSON
//   POST /audio/transcriptions   canned transcript
//   POST /__outage  {"on":true}  make every call fail with 503 until turned off
//   GET  /__stats                request counters
//
// Scores returned here are derived from answer length only and mean nothing.
import { createServer } from "node:http";

const PORT = Number(process.env.MOCK_AI_PORT ?? 4010);
const state = { outage: false, chat: 0, transcriptions: 0, failed: 0 };

const readBody = (req) =>
  new Promise((resolve) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
  });

const send = (res, status, body) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
};

function judgement(userContent) {
  const transcript = /<transcript>([\s\S]*?)<\/transcript>/.exec(userContent)?.[1] ?? userContent;
  const words = transcript.trim().split(/\s+/).length;
  const level = Math.max(3, Math.min(9, Math.round(words / 9)));
  return {
    evaluable: true,
    unreliableReason: "",
    confidence: "medium",
    scores: { accuracy: level, depth: Math.max(2, level - 1), relevance: level, clarity: level, communication: level },
    feedback: "[mock gateway] Canned feedback from the local test double. No model read this answer.",
    strengths: ["[mock] The answer was long enough to assess."],
    improvements: ["[mock] Add a concrete example and one trade-off."],
    missedPoints: [],
  };
}

const summary = () => ({
  summary: "[mock gateway] Canned summary from the local test double.",
  strengths: ["[mock] Answers stayed on topic."],
  improvements: ["[mock] Go deeper on trade-offs."],
});

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
  const body = await readBody(req);

  if (url.pathname === "/__outage" && req.method === "POST") {
    state.outage = Boolean(JSON.parse(body.toString() || "{}").on);
    return send(res, 200, { outage: state.outage });
  }
  if (url.pathname === "/__stats") return send(res, 200, state);

  if (!req.headers.authorization) return send(res, 401, { error: { message: "missing credentials" } });
  if (state.outage) {
    state.failed += 1;
    return send(res, 503, { error: { message: "simulated outage" } });
  }

  if (url.pathname.endsWith("/chat/completions") && req.method === "POST") {
    state.chat += 1;
    const { messages = [] } = JSON.parse(body.toString());
    const system = messages.find((m) => m.role === "system")?.content ?? "";
    const user = messages.find((m) => m.role === "user")?.content ?? "";
    const result = system.includes('"summary"') ? summary() : judgement(user);
    return send(res, 200, { choices: [{ message: { role: "assistant", content: JSON.stringify(result) } }] });
  }
  if (url.pathname.endsWith("/audio/transcriptions") && req.method === "POST") {
    state.transcriptions += 1;
    return send(res, 200, { text: "[mock transcript] This text came from the local test double, not from the audio." });
  }
  return send(res, 404, { error: { message: "not found" } });
});

server.listen(PORT, "127.0.0.1", () => console.log(`mock AI gateway (test double) on http://127.0.0.1:${PORT}`));
