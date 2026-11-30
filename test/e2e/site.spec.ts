import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Tests for the STATIC site build (pnpm build:site), served under /wisp/ —
 * the same shape as GitHub project Pages. Run with WISP_E2E_SITE=1 (WISP_E2E_PREFIX=/ for a root run) against
 * the built output; the other specs target the Vite dev server instead.
 * All navigation is relative to baseURL (…/wisp/) on purpose.
 */
test.beforeEach(() => {
  test.skip(process.env.WISP_E2E_SITE !== "1", "static site spec: run with WISP_E2E_SITE=1 after pnpm build:site");
});

const OUT = "test/e2e/out";
mkdirSync(OUT, { recursive: true });

type WispWindow = Window & {
  __wisp?: { players?: Record<string, { playing: boolean; instance: { value(p: string): unknown } }>; player?: unknown };
  __studio?: {
    instance: { states(): Record<string, string>; value(p: string): unknown } | null;
    getScenarioTrace?: () => { expects: unknown[]; failedCount: number; totalFrames: number } | null;
    seekScenario?: (frame: number) => void;
    setBottomTab?: (tab: "timeline" | "scenario") => void;
    docs?: () => string[];
  };
};

function watchConsole(page: Page): string[] {
  const problems: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() !== "error" && msg.type() !== "warning") return;
    if (msg.text().includes("willReadFrequently")) return; // caused by this spec's own canvas readback
    problems.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on("pageerror", (err) => problems.push(`pageerror: ${err.message}`));
  page.on("requestfailed", (req) => {
    // A browser aborts a <video preload="metadata"> fetch once it has the metadata. Over a real
    // network that is reported as a failed request although the file is there.
    const error = req.failure()?.errorText ?? "unknown";
    if (req.resourceType() === "media" && error === "net::ERR_ABORTED") return;
    problems.push(`requestfailed: ${req.url()} (${error})`);
  });
  return problems;
}

const canvasPainted = (canvas: HTMLCanvasElement): boolean => {
  const ctx = canvas.getContext("2d");
  if (!ctx || canvas.width === 0 || canvas.height === 0) return false;
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const colors = new Set<number>();
  for (let i = 0; i < data.length; i += 4 * 97) {
    colors.add((data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!);
    if (colors.size >= 3) return true;
  }
  return colors.size >= 3;
};

test("showcase under /wisp/: every canvas paints, no console errors, screenshots", async ({ page }) => {
  const problems = watchConsole(page);
  await page.goto("index.html");
  await page.waitForFunction(() => {
    const w = (window as WispWindow).__wisp;
    return !!w?.player && Object.keys(w.players ?? {}).length >= 20;
  }, null, { timeout: 60_000 });
  await page.waitForTimeout(800);

  await expect(page.locator("text=Failed to load")).toHaveCount(0);
  // Public framing: what Wisp is, repository, hosted Studio.
  await expect(page.getByRole("link", { name: /GitHub/ }).first()).toHaveAttribute("href", "https://github.com/sushilk1991/wisp");
  const studioHref = await page.locator('a[href*="studio/?doc="]').first().getAttribute("href");
  expect(studioHref).toContain("/studio/?doc=");
  await expect(page.locator("#built-by-agents")).toBeVisible();
  expect(await page.locator("#proof-grid > article").count()).toBeGreaterThanOrEqual(2); // + onboarding when present

  // Every canvas on the page has painted pixels (cards draw a first frame
  // even while paused off-screen; scroll each in so it also runs).
  const canvases = page.locator("canvas");
  const total = await canvases.count();
  expect(total).toBeGreaterThanOrEqual(20);
  const unpainted: number[] = [];
  for (let i = 0; i < total; i++) {
    const c = canvases.nth(i);
    await c.scrollIntoViewIfNeeded();
    const painted = await c.evaluate(canvasPainted).catch(() => false);
    if (!painted) unpainted.push(i);
  }
  expect(unpainted, `unpainted canvas indexes of ${total}`).toEqual([]);

  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}/site-showcase-1440x900.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}/site-showcase-390x844.png` });
  expect(problems).toEqual([]);
});

test("baby page under /wisp/: head follows the pointer", async ({ page }) => {
  const problems = watchConsole(page);
  await page.goto("examples/baby/index.html");
  await page.waitForFunction(() => !!(window as WispWindow).__wisp?.player, null, { timeout: 30_000 });
  await expect(page.locator("#mood-pill")).toHaveText("idle");
  const valueOf = (path: string) =>
    page.evaluate((p) => {
      const w = (window as WispWindow).__wisp as { players?: never; player: { instance: { value(x: string): unknown } } };
      return w.player.instance.value(p) as number;
    }, path);
  const vp = page.viewportSize()!;
  await page.mouse.move(12, vp.height / 2, { steps: 12 });
  await page.waitForTimeout(1100);
  const leftHead = await valueOf("head.rotation");
  await page.mouse.move(vp.width - 12, vp.height / 2, { steps: 24 });
  await page.waitForTimeout(1100);
  const rightHead = await valueOf("head.rotation");
  expect(leftHead).toBeLessThan(0);
  expect(rightHead).toBeGreaterThan(0);
  expect(rightHead - leftHead).toBeGreaterThanOrEqual(10);
  await page.screenshot({ path: `${OUT}/site-baby-1440x900.png` });
  expect(problems).toEqual([]);
});

test("Studio under /wisp/: opens an example from the manifest and replays a scenario", async ({ page }) => {
  const problems = watchConsole(page);
  await page.goto("studio/?doc=examples%2Fbaby%2Fbaby.wisp.json");
  await page.waitForFunction(() => !!(window as WispWindow).__studio?.instance, null, { timeout: 30_000 });
  await page.waitForTimeout(700);
  const docs = await page.evaluate(() => (window as WispWindow).__studio?.docs?.() ?? []);
  expect(docs.length).toBeGreaterThanOrEqual(25);
  expect(docs).toContain("examples/baby/baby.wisp.json");
  await expect(page.locator("#live-text")).toHaveText("Web example");
  const painted = await page.locator("#stage-canvas").evaluate(canvasPainted);
  expect(painted).toBe(true);

  // Scenario panel: sims come from the build-time manifest, no dev server.
  await page.click("#tab-scenario");
  await page.waitForFunction(() => {
    const trace = (window as WispWindow).__studio?.getScenarioTrace?.();
    return !!trace && trace.totalFrames > 0;
  }, null, { timeout: 30_000 });
  const trace = await page.evaluate(() => (window as WispWindow).__studio?.getScenarioTrace?.());
  expect(trace!.expects.length).toBeGreaterThan(0);
  // Replay deterministically to a later frame and confirm the stage still paints.
  await page.evaluate(() => (window as WispWindow).__studio?.seekScenario?.(60));
  await page.waitForTimeout(400);
  expect(await page.locator("#stage-canvas").evaluate(canvasPainted)).toBe(true);
  await page.screenshot({ path: `${OUT}/site-studio-1440x900.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/site-studio-390x844.png` });
  expect(problems).toEqual([]);
});

test("Studio under /wisp/: opens a dropped file, pasted JSON, and ?doc=<url>", async ({ page }) => {
  const problems = watchConsole(page);
  const ballText = readFileSync(join(process.cwd(), "examples/hello/ball.wisp.json"), "utf8");
  const eyesText = readFileSync(join(process.cwd(), "examples/hello/eyes.wisp.json"), "utf8");

  await page.goto("studio/?doc=examples%2Fcookbook%2Fghost-wave.wisp.json");
  await page.waitForFunction(() => !!(window as WispWindow).__studio?.instance, null, { timeout: 30_000 });
  const nameOf = () => page.locator("#doc-meta").textContent();
  expect(await nameOf()).toContain("ghost");

  // Drag & drop a local document.
  await page.evaluate((text) => {
    const dt = new DataTransfer();
    dt.items.add(new File([text], "dropped-ball.wisp.json", { type: "application/json" }));
    window.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, ballText);
  await expect.poll(nameOf, { timeout: 15_000 }).not.toContain("ghost");
  await page.waitForFunction(() => !!(window as WispWindow).__studio?.instance, null, { timeout: 15_000 });

  // Paste JSON through the Paste… dialog.
  await page.click("#btn-paste");
  await page.fill("#paste-text", eyesText);
  const beforePaste = await nameOf();
  await page.click("#btn-open-pasted");
  await expect.poll(nameOf, { timeout: 15_000 }).not.toBe(beforePaste);

  // ?doc=<url> with an absolute URL (same origin here; the code path is the URL fetch).
  const eyesUrl = new URL("examples/hello/eyes.wisp.json", page.url().replace(/studio\/.*$/, "")).href;
  await page.goto(`studio/?doc=${encodeURIComponent(eyesUrl)}`);
  await page.waitForFunction(() => !!(window as WispWindow).__studio?.instance, null, { timeout: 30_000 });
  await page.waitForTimeout(500);
  expect(await page.locator("#stage-canvas").evaluate(canvasPainted)).toBe(true);
  expect(problems).toEqual([]);
});
