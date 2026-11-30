import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Tests for the STATIC site build (pnpm build:site), served under /wisp/ —
 * the same shape as GitHub project Pages. The landing page is the site root;
 * the full gallery is showcase.html. Full-page screenshots go to site/out/. Run with WISP_E2E_SITE=1 (WISP_E2E_PREFIX=/ for a root run) against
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

const SHOTS = "site/out";
mkdirSync(SHOTS, { recursive: true });

type LandingWindow = Window & {
  __wisp?: { players: Record<string, { playing: boolean; instance: { value(p: string): unknown; getInput(n: string): unknown } }>; player?: { playing: boolean } };
};
const playerNames = (page: Page) => page.evaluate(() => Object.keys((window as LandingWindow).__wisp?.players ?? {}));

/** Scrolls through the page so every lazily created player is created, then back to the top. */
async function mountEverything(page: Page): Promise<void> {
  const cards = page.locator(".tile, .lamp-stage");
  const n = await cards.count();
  for (let i = 0; i < n; i++) await cards.nth(i).scrollIntoViewIfNeeded();
  await expect(page.locator(".tile:not(.ready)")).toHaveCount(0, { timeout: 30_000 });
  await page.waitForFunction(() => !!(window as LandingWindow).__wisp?.players["lamp"], null, { timeout: 30_000 });
  // The Studio screenshot is a lazy image; bring it in so full-page captures show it.
  await page.locator("#studio-img").scrollIntoViewIfNeeded();
  await expect.poll(() => page.locator("#studio-img").evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
}

test("landing under /wisp/: hero, every live piece paints, no console errors, links resolve", async ({ page }) => {
  const problems = watchConsole(page);
  await page.goto("./");
  await page.waitForFunction(() => !!(window as LandingWindow).__wisp?.player, null, { timeout: 30_000 });
  await expect(page.locator("h1")).toContainText("built by your coding");
  await expect(page.getByRole("link", { name: "Try it live" })).toHaveAttribute("href", "#examples");
  await expect(page.getByRole("link", { name: /View on GitHub/ })).toHaveAttribute("href", "https://github.com/sushilk1991/wisp");
  expect(await page.locator("#hero-canvas").evaluate(canvasPainted)).toBe(true);
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => (window as LandingWindow).__wisp!.player!.playing)).toBe(true);

  // Players below the fold are not created up front.
  const atLoad = await playerNames(page);
  expect(atLoad).not.toContain("tidepool");
  expect(atLoad).not.toContain("lamp");

  // Social preview: absolute URL, a real 1200×630 PNG served from the site.
  const og = await page.locator('meta[property="og:image"]').getAttribute("content");
  expect(og).toBe("https://sushilk1991.github.io/wisp/og.png");
  const ogRes = await page.request.get("og.png");
  expect(ogRes.ok()).toBe(true);
  const png = await ogRes.body();
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
  expect((await page.request.get(await page.locator('link[rel="icon"]').getAttribute("href") ?? "")).ok()).toBe(true);

  await mountEverything(page);
  await expect(page.locator(".err")).toHaveCount(0);
  const names = await playerNames(page);
  for (const slug of ["hero", "mascot-everywhere", "onboarding", "recap", "cluster", "tidepool", "mochi", "landing-hero", "bar-chart", "kit-like", "kit-toggle", "kit-download", "kit-checkbox", "lamp"]) {
    expect(names, `player ${slug}`).toContain(slug);
  }
  const canvases = page.locator("canvas");
  const total = await canvases.count();
  expect(total).toBeGreaterThanOrEqual(14);
  const unpainted: number[] = [];
  for (let i = 0; i < total; i++) {
    await canvases.nth(i).scrollIntoViewIfNeeded();
    if (!(await canvases.nth(i).evaluate(canvasPainted).catch(() => false))) unpainted.push(i);
  }
  expect(unpainted, `unpainted canvas indexes of ${total}`).toEqual([]);
  // Off screen, the hero pauses.
  expect(await page.evaluate(() => (window as LandingWindow).__wisp!.player!.playing)).toBe(false);

  // Controls drive their documents.
  const input = (slug: string, name: string) => page.evaluate(([s, n]) => (window as LandingWindow).__wisp!.players[s]!.instance.getInput(n), [slug, name] as const);
  const cluster = page.locator("#piece-cluster");
  await cluster.getByRole("button", { name: "Mode Boost" }).click();
  await expect.poll(() => input("cluster", "mode")).toBe(2);
  await cluster.getByRole("slider").fill("42");
  await expect.poll(() => input("cluster", "speed")).toBe(42);
  const recap = page.locator("#piece-recap");
  await recap.getByRole("textbox", { name: "Name" }).fill("Sam");
  await expect.poll(() => input("recap", "name")).toBe("Sam");
  await page.locator("#piece-onboarding").getByRole("button", { name: "Page 3" }).click();
  await expect.poll(() => input("onboarding", "page")).toBe(2);

  // The lamp's own test script, replayed on the page, passes.
  await page.locator("#lamp-run").scrollIntoViewIfNeeded();
  await page.click("#lamp-run");
  await expect(page.locator("#lamp-checks .sum")).toHaveText("sim ok · 3 expects", { timeout: 15_000 });
  await expect(page.locator("#lamp-checks li.pass")).toHaveCount(4);

  // Size bars come from site/numbers.ts.
  await expect(page.locator("#bars li")).toHaveCount(5);
  await expect(page.locator("#bars li.us .bar-kb")).toHaveText("34 kB");
  // Not published yet: no npm command anywhere on the page.
  await expect(page.locator("#install-cmds")).toContainText("git clone https://github.com/sushilk1991/wisp.git");
  expect(await page.locator("body").innerText()).not.toMatch(/(^|[^p])npm (install|i) /m);

  // Every same-site link resolves; Studio links open their document in Studio.
  const hrefs = await page.locator("a[href]").evaluateAll((as) => [...new Set(as.map((a) => (a as HTMLAnchorElement).href))]);
  const local = hrefs.filter((h) => h.startsWith(new URL(page.url()).origin) && !h.includes("#"));
  expect(local.length).toBeGreaterThan(5);
  for (const href of local) expect((await page.request.get(href)).ok(), href).toBe(true);
  const studioLinks = local.filter((h) => h.includes("studio/?doc="));
  expect(studioLinks.length).toBeGreaterThanOrEqual(9);
  for (const href of studioLinks) {
    const doc = new URL(href).searchParams.get("doc")!;
    expect((await page.request.get(doc)).ok(), doc).toBe(true);
  }
  expect(problems).toEqual([]);

  await page.goto(studioLinks.find((h) => h.includes("mascot.wisp.json"))!);
  await page.waitForFunction(() => !!(window as WispWindow).__studio?.instance, null, { timeout: 30_000 });
  expect(await page.locator("#doc-meta").textContent()).toContain("mascot");
});

test("landing with reduced motion: players start paused and draw a still frame", async ({ page }) => {
  const problems = watchConsole(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("./");
  await page.waitForFunction(() => !!(window as LandingWindow).__wisp?.player, null, { timeout: 30_000 });
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as LandingWindow).__wisp!.player!.playing)).toBe(false);
  expect(await page.locator("#hero-canvas").evaluate(canvasPainted)).toBe(true);
  // Asking for motion starts that piece only.
  await page.getByRole("button", { name: "Wave" }).click();
  await expect.poll(() => page.evaluate(() => (window as LandingWindow).__wisp!.player!.playing)).toBe(true);
  await page.locator("#piece-cluster").scrollIntoViewIfNeeded();
  await expect(page.locator("#piece-cluster.ready")).toHaveCount(1, { timeout: 20_000 });
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as LandingWindow).__wisp!.players["cluster"]!.playing)).toBe(false);
  expect(problems).toEqual([]);
});

test("landing weight: bytes and requests before the first player runs", async ({ page }) => {
  const { brotliCompressSync, constants } = await import("node:zlib");
  await page.goto("./");
  await page.waitForFunction(() => (window as LandingWindow).__wisp?.player?.playing === true, null, { timeout: 30_000 });
  // landing.ts marks the moment Kibo is created and playing; count what the page fetched before it.
  const before = await page.evaluate(() => {
    const ready = performance.getEntriesByName("wisp:hero-ready")[0]!.startTime;
    const res = (performance.getEntriesByType("resource") as PerformanceResourceTiming[])
      .filter((r) => r.startTime <= ready).map((r) => ({ url: r.name, type: r.initiatorType }));
    const fcp = performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? NaN;
    return { ready: Math.round(ready), fcp: Math.round(fcp), res: [{ url: location.href, type: "document" }, ...res] };
  });
  let raw = 0, br = 0;
  const rows: string[] = [];
  for (const r of before.res) {
    if (new URL(r.url).pathname.endsWith(".json")) {
      const doc = await (await page.request.get(r.url)).body();
      rows.push(`  ${new URL(r.url).pathname} (the hero's document, not counted above): ${doc.length} B raw, ${brotliCompressSync(doc, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length} B Brotli`);
      continue;
    }
    if (!/\.(js|css)$/.test(new URL(r.url).pathname) && r.type !== "document") continue;
    const body = await (await page.request.get(r.url)).body();
    const b = brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length;
    raw += body.length; br += b;
    rows.push(`  ${new URL(r.url).pathname}: ${body.length} B raw, ${b} B Brotli`);
  }
  console.log(`LANDING WEIGHT (HTML+CSS+JS before the first player runs): ${(raw / 1000).toFixed(1)} kB raw, ${(br / 1000).toFixed(1)} kB Brotli 11\n${rows.join("\n")}`);
  console.log(`LANDING REQUESTS before the first player runs: ${before.res.length}\n  ${before.res.map((r) => `${r.type} ${new URL(r.url).pathname}`).join("\n  ")}`);
  console.log(`LANDING TIMING (local static server, headless): first contentful paint ${before.fcp} ms, hero playing at ${before.ready} ms`);
  expect(br).toBeLessThan(80_000);
});

test("landing at 390 px: 44 px tap targets, stacked comparison, lamp test survives scrolling away", async ({ page }) => {
  const problems = watchConsole(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("./");
  await page.waitForFunction(() => !!(window as LandingWindow).__wisp?.player, null, { timeout: 30_000 });
  const heights = await page.locator(".moods button, .ctas .btn").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
  expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  // The comparison table is one card per row, with no sideways scroll.
  const table = page.locator(".table-scroll");
  await table.scrollIntoViewIfNeeded();
  expect(await table.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await expect(page.locator("thead")).toBeHidden();

  await page.locator("#lamp-run").scrollIntoViewIfNeeded();
  await page.waitForFunction(() => !!(window as LandingWindow).__wisp?.players["lamp"], null, { timeout: 30_000 });
  await page.click("#lamp-run");
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(2500);
  await page.locator("#lamp-checks").scrollIntoViewIfNeeded();
  await expect(page.locator("#lamp-checks .sum")).toHaveText("sim ok · 3 expects", { timeout: 10_000 });
  expect(problems).toEqual([]);
});

test("full-page screenshots at 390, 768, 1280 and 1920 px", async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto("./");
  await page.waitForFunction(() => !!(window as LandingWindow).__wisp?.player, null, { timeout: 30_000 });
  for (const width of [390, 768, 1280, 1920]) {
    await page.setViewportSize({ width, height: width < 800 ? 844 : 1000 });
    await mountEverything(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(900);
    await page.screenshot({ path: `${SHOTS}/landing-${width}-fold.png` });
    await page.screenshot({ path: `${SHOTS}/landing-${width}-full.png`, fullPage: true });
  }
});

test("showcase under /wisp/showcase.html: every canvas paints, no console errors", async ({ page }) => {
  const problems = watchConsole(page);
  await page.goto("showcase.html");
  await page.waitForFunction(() => {
    const w = (window as WispWindow).__wisp;
    return !!w?.player && Object.keys(w.players ?? {}).length >= 20;
  }, null, { timeout: 60_000 });
  await page.waitForTimeout(800);

  await expect(page.locator("text=Failed to load")).toHaveCount(0);
  await expect(page.getByRole("link", { name: /GitHub/ }).first()).toHaveAttribute("href", "https://github.com/sushilk1991/wisp");
  const studioHref = await page.locator('a[href*="studio/?doc="]').first().getAttribute("href");
  expect(studioHref).toContain("/studio/?doc=");
  expect((await page.request.get(studioHref!)).ok()).toBe(true);
  await expect(page.locator("#built-by-agents")).toBeVisible();
  expect(await page.locator("#proof-grid > article").count()).toBeGreaterThanOrEqual(2);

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
