import { defineConfig } from "@playwright/test";

// Default: the Vite dev server (existing specs).
// WISP_E2E_SITE=1: the built static site in dist/site, served under /wisp/
// like GitHub project Pages (run test/e2e/site.spec.ts).
const site = process.env.WISP_E2E_SITE === "1";
const prefix = (process.env.WISP_E2E_PREFIX ?? "/wisp").replace(/\/$/, "");

export default defineConfig({
  testDir: "test/e2e",
  timeout: 90_000,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: site ? `http://localhost:5199${prefix}/` : "http://localhost:5199",
    viewport: { width: 1440, height: 900 },
  },
  webServer: site
    ? {
        command: `node site/serve.mjs dist/site --prefix ${prefix || "/"} --port 5199`,
        url: `http://localhost:5199${prefix}/examples/baby/index.html`,
        reuseExistingServer: false,
        timeout: 60_000,
      }
    : {
        command: "pnpm exec vite --port 5199 --strictPort",
        url: "http://localhost:5199/examples/baby/index.html",
        reuseExistingServer: false,
        timeout: 60_000,
      },
});
