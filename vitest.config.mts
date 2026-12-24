import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "src") },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // Each test file gets its own in-memory database.
    env: { DATABASE_PATH: ":memory:", LLM_PROVIDER: "heuristic" },
  },
});
