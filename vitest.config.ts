import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/core/**/*.test.ts", "test/canvas/**/*.test.ts", "test/cli/**/*.test.ts", "test/conformance/**/*.test.ts"],
    testTimeout: 20000,
  },
});
