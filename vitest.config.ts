import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "packages/**/tests/**/*.test.ts",
      "mods/**/tests/**/*.test.ts",
      "apps/**/tests/**/*.test.ts",
    ],
    environment: "node",
    restoreMocks: true,
  },
});
