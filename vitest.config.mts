import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

const path = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@": path("./src"),
      // Next.js swaps this for an error outside server components; tests are server code.
      "server-only": path("./tests/helpers/empty.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    globalSetup: ["tests/global-setup.ts"],
    setupFiles: ["tests/setup.ts"],
    clearMocks: true,
    unstubEnvs: true,
    unstubGlobals: true,
    hookTimeout: 60_000,
    testTimeout: 20_000,
    // Fixed values so tests never depend on a developer's .env.
    env: {
      DATABASE_URL: "postgres://test",
      BETTER_AUTH_SECRET: "test-secret",
      BETTER_AUTH_URL: "https://fun.test",
      HITPAY_API_KEY: "test-key",
      HITPAY_SALT: "test-salt",
      PLATFORM_COMMISSION_PERCENT: "",
      HITPAY_ENV: "",
    },
  },
});
