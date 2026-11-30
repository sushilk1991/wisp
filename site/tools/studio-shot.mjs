#!/usr/bin/env node
// Captures the landing page's Studio picture: Kibo on the stage with the Tweaks tab open, cropped to the
// stage and the right-hand panel. Run after `pnpm build:site`:
//   node site/tools/studio-shot.mjs            → site/out/studio-kibo-raw.png
// then save it as site/studio-kibo.webp (1200 px wide).
import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mkdirSync } from "node:fs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const port = 5297;
const server = spawn(process.execPath, [path.join(root, "site", "serve.mjs"), path.join(root, "dist", "site"), "--prefix", "/", "--port", String(port)], { stdio: "pipe" });
await new Promise((resolve) => server.stdout.once("data", resolve));
try {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1360, height: 860 }, deviceScaleFactor: 2 });
  await page.goto(`http://127.0.0.1:${port}/studio/?doc=${encodeURIComponent("examples/mascot/mascot.wisp.json")}&theme=light`);
  await page.waitForFunction(() => !!window.__studio?.instance, null, { timeout: 30_000 });
  await page.locator("#tab-tweaks").click();
  await page.locator("#panel-tweaks").waitFor({ state: "visible" });
  await page.waitForTimeout(1200);
  const stage = await page.locator("#stage-viewport").boundingBox();
  const right = await page.locator("#right-col").boundingBox();
  const top = Math.min(stage.y, right.y);
  const clip = { x: stage.x, y: top, width: right.x + right.width - stage.x, height: stage.y + stage.height - top };
  mkdirSync(path.join(root, "site", "out"), { recursive: true });
  await page.screenshot({ path: path.join(root, "site", "out", "studio-kibo-raw.png"), clip });
  console.log(`wrote site/out/studio-kibo-raw.png (${Math.round(clip.width * 2)}×${Math.round(clip.height * 2)})`);
  await browser.close();
} finally {
  server.kill();
}
