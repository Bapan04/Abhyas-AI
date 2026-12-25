// Runs the app against the local mock AI gateway (scripts/mock-ai-gateway.mjs)
// so the server-side LLM and STT paths, and their failure handling, can be
// tested without real API keys. Uses its own database folder.
//
//   node scripts/dev-with-mock-ai.mjs            app on :3211, gateway on :4010
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const gatewayPort = process.env.MOCK_AI_PORT ?? "4010";
const appPort = process.env.PORT ?? "3211";

const env = {
  ...process.env,
  MOCK_AI_PORT: gatewayPort,
  LLM_PROVIDER: "openai",
  STT_PROVIDER: "openai",
  TTS_PROVIDER: "browser",
  OPENAI_BASE_URL: `http://127.0.0.1:${gatewayPort}`,
  OPENAI_API_KEY: "mock-key-for-local-test-double", // not a real credential
  OPENAI_LLM_MODEL: "mock-evaluator",
  DATABASE_PATH: "./data/mock-ai-pg",
  DATABASE_URL: "",
  LLM_TIMEOUT_MS: "8000",
};

const children = [
  spawn(process.execPath, [join(root, "scripts", "mock-ai-gateway.mjs")], { env, cwd: root, stdio: "inherit" }),
  spawn(process.execPath, [join(root, "node_modules", "next", "dist", "bin", "next"), "dev", root, "-p", appPort], {
    env,
    cwd: root,
    stdio: "inherit",
  }),
];

const stop = () => children.forEach((child) => child.kill());
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
children.forEach((child) => child.on("exit", (code) => { stop(); process.exit(code ?? 0); }));
