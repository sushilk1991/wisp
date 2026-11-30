#!/usr/bin/env node
// Renders the built landing page and embed.html in WebKit (Safari's engine) at 390 and 1280 px: the fold,
// the full pages after scrolling every card in, close-ups of the comparison band and the three-device row,
// the headline's line count, the phone videos' inline-playback attributes and any console errors.
// Needs `pnpm exec playwright install webkit` once. Run after `pnpm build:site`:
//   node site/tools/webkit-shots.mjs   → site/out/webkit-<width>-{fold,full,compare,devices}.png
//                                        and site/out/webkit-embed-<width>-full.png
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
// Wait until the server answers (it may print nothing), for at most 20 s.
for (let i = 0; ; i++) {
  try { if ((await fetch(`http://127.0.0.1:${port}/wisp/`)).ok) break; } catch {}
  if (i > 100) throw new Error(`webkit-shots: no server on port ${port}`);
  await new Promise((r) => setTimeout(r, 200));
}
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
    await page.locator("#compare").screenshot({ path: path.join(out, `webkit-${width}-compare.png`) });
    await page.locator(".devices").scrollIntoViewIfNeeded();
    await page.waitForTimeout(1500);
    await page.locator("#platforms").screenshot({ path: path.join(out, `webkit-${width}-devices.png`) });
    // iOS Safari plays a video inline and without a tap only when it is muted and playsinline.
    const videos = await page.locator(".device video").evaluateAll((vs) => vs.map((v) => ({
      markup: ["muted", "playsinline", "loop"].filter((a) => v.hasAttribute(a)).join(" "),
      playing: !v.paused, src: (v.currentSrc || "").split("/").pop(),
    })));
    const webFrame = await page.evaluate(() => !!window.__wisp?.players["device-web"]?.playing);
    const h2s = await page.locator("h2").evaluateAll((els) => els.map((el) => `${Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight))}`).join(","));
    console.log(`WEBKIT ${width}px: h1 ${h1.lines} lines (${h1.font.split(",")[0]}); h2 lines ${h2s}; ${painted} canvases sized; horizontal overflow ${overflow}px; web frame playing ${webFrame}; videos ${JSON.stringify(videos)}; console problems: ${problems.length ? problems.join(" | ") : "none"}`);
    if (problems.length || overflow > 0 || videos.some((v) => v.markup !== "muted playsinline loop")) failures++;
    await page.close();

    const embed = await browser.newPage({ viewport: { width, height: width < 800 ? 844 : 1000 }, deviceScaleFactor: 2 });
    const embedProblems = [];
    embed.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") embedProblems.push(`${m.type()}: ${m.text()}`); });
    embed.on("pageerror", (e) => embedProblems.push(`pageerror: ${e.message}`));
    await embed.goto(`http://127.0.0.1:${port}/wisp/embed.html`);
    for (const id of ["tag", "script", "react", "export", "ios", "android"]) { await embed.locator(`#${id}`).scrollIntoViewIfNeeded(); await embed.waitForTimeout(500); }
    const phoneVideos = await embed.locator(".phone video").evaluateAll((vs) => vs.map((v) => ["muted", "playsinline", "loop"].filter((a) => v.hasAttribute(a)).join(" ")));
    const embedOverflow = await embed.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    await embed.evaluate(() => window.scrollTo(0, 0));
    await embed.waitForTimeout(500);
    await embed.screenshot({ path: path.join(out, `webkit-embed-${width}-full.png`), fullPage: true });
    console.log(`WEBKIT embed ${width}px: overflow ${embedOverflow}px; phone videos ${JSON.stringify(phoneVideos)}; console problems: ${embedProblems.length ? embedProblems.join(" | ") : "none"}`);
    if (embedProblems.length || embedOverflow > 0) failures++;
    await embed.close();
  }
  await browser.close();
} finally {
  server.kill();
}
process.exit(failures ? 1 : 0);
