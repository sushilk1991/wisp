import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "test/e2e",
  timeout: 90_000,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: "http://localhost:5199",
    viewport: { width: 1440, height: 900 },
  },
  webServer: {
    command: "pnpm exec vite --port 5199 --strictPort",
    url: "http://localhost:5199/examples/baby/index.html",
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
