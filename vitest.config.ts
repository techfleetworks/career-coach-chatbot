import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Test harness (board H2 groundwork). Resolves the "@/*" source alias and stubs "server-only"
// (a Next.js build-time marker that throws outside the server bundle) so service/retrieval
// modules can be unit/integration tested directly.
export default defineConfig({
  resolve: {
    alias: {
      "server-only": fileURLToPath(new URL("./tests/stub-empty.ts", import.meta.url)),
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
});
