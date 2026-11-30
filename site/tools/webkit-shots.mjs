#!/usr/bin/env node
// Renders the built landing page in WebKit (Safari's engine) at 390 and 1280 px: the fold, the full page
// after scrolling every card in, the headline's line count and any console errors.
// Needs `pnpm exec playwright install webkit` once. Run after `pnpm build:site`:
//   node site/tools/webkit-shots.mjs   → site/out/webkit-<width>-{fold,full}.png
import { webkit } from "@playwright/test";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mkdirSync } from "node:fs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const out = path.join(root, "site", "out");
mkdirSync(out, { recursive: true });
const port = 5298;
const server = spawn(process.execPath, [path.join(root, "site", "serve.mjs"), path.join(root, "dist", "site"), "--prefix", "/wisp", "--port", String(port)], { stdio: "pipe" });
await new Promise((resolve) => server.stdout.once("data", resolve));
let failures = 0;
try {
  const browser = await webkit.launch();
  for (const width of [390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: width < 800 ? 844 : 1000 }, deviceScaleFactor: 2 });
    const problems = [];
    page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") problems.push(`${m.type()}: ${m.text()}`); });
    page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
    await page.goto(`http://127.0.0.1:${port}/wisp/`);
    await page.waitForFunction(() => window.__wisp?.player?.playing === true, null, { timeout: 30_000 });
    await page.waitForTimeout(800);
    const h1 = await page.locator("h1").evaluate((el) => {
      const lh = parseFloat(getComputedStyle(el).lineHeight);
      return { lines: Math.round(el.getBoundingClientRect().height / lh), font: getComputedStyle(el).fontFamily };
    });
    await page.screenshot({ path: path.join(out, `webkit-${width}-fold.png`) });
    const cards = page.locator(".tile, .lamp-stage, #studio-img");
    for (let i = 0; i < await cards.count(); i++) await cards.nth(i).scrollIntoViewIfNeeded();
    await page.waitForFunction(() => document.querySelectorAll(".tile:not(.ready)").length === 0 && !!window.__wisp?.players.lamp, null, { timeout: 30_000 });
    const painted = await page.evaluate(() => [...document.querySelectorAll("canvas")].filter((c) => c.width > 0).length);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(800);
    await page.screenshot({ path: path.join(out, `webkit-${width}-full.png`), fullPage: true });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    console.log(`WEBKIT ${width}px: h1 ${h1.lines} lines (${h1.font.split(",")[0]}); ${painted} canvases sized; horizontal overflow ${overflow}px; console problems: ${problems.length ? problems.join(" | ") : "none"}`);
    if (problems.length || overflow > 0) failures++;
    await page.close();
  }
  await browser.close();
} finally {
  server.kill();
}
process.exit(failures ? 1 : 0);
