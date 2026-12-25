import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "src") },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // Each test file gets its own in-memory Postgres. Starting it takes a
    // couple of seconds, once per file, hence the longer timeouts.
    env: { DATABASE_PATH: ":memory:", DATABASE_URL: "", LLM_PROVIDER: "heuristic" },
    hookTimeout: 60_000,
    testTimeout: 30_000,
  },
});
