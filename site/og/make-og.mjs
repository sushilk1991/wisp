#!/usr/bin/env node
// Renders site/og/og.html to site/og.png at 1200×630, the social preview image.
// Kibo's frame comes from: wisp render examples/mascot/mascot.wisp.json -o site/og/kibo-wave.png
//   --scale 2 --set mood=1 --t 0.84 --pointer 300,240
import { chromium } from "@playwright/test";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
await page.goto(pathToFileURL(path.join(here, "og.html")).href);
await page.waitForLoadState("networkidle");
await page.screenshot({ path: path.join(here, "..", "og.png") });
await browser.close();
console.log("wrote site/og.png (1200×630)");
