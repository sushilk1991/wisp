import { test, expect, type Locator, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { tmpdir } from "node:os";
import { PACKAGE } from "../../site/numbers.ts";
import type { WispPlayer } from "../../src/player/index.ts";
import type { WispEvent } from "../../src/core/types.ts";

/**
 * Tests for the STATIC site build (pnpm build:site), served under /wisp/ —
 * the same shape as GitHub project Pages. The landing page is the site root;
 * the full gallery is showcase.html. Full-page screenshots go to site/out/. Run with WISP_E2E_SITE=1 (WISP_E2E_PREFIX=/ for a root run) against
 * the built output; the other specs target the Vite dev server instead.
 * All navigation is relative to baseURL (…/wisp/) on purpose.
 */
test.beforeEach(async ({ context }) => {
  test.skip(process.env.WISP_E2E_SITE !== "1", "static site spec: run with WISP_E2E_SITE=1 after pnpm build:site");
  // With PACKAGE.published on, the embedding examples load the player from jsDelivr. The package may not
  // be on the CDN (or the network) when this suite runs, so the pinned URLs are answered with this
  // checkout's own build (pnpm build:runtime, which pnpm build:site runs). Any other jsDelivr URL, an
  // unpinned one included, gets a 404 and fails the test through the console check.
  await context.route("https://cdn.jsdelivr.net/**", (route) => {
    const url = new URL(route.request().url());
    const file = join(process.cwd(), "dist", basename(url.pathname));
    const pinned = url.pathname === `/npm/${PACKAGE.name}@${VERSION}/dist/${basename(url.pathname)}`;
    if (!pinned || !existsSync(file)) return route.fulfill({ status: 404, body: `not routed: ${url}` });
    return route.fulfill({ path: file, contentType: "text/javascript", headers: { "access-control-allow-origin": "*" } });
  });
});

const VERSION = (JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8")) as { version: string }).version;
/** Screenshot names carry the switch's state when it is on, so the two runs keep both sets. */
const STATE = PACKAGE.published ? "-published" : "";

/**
 * The page matches PACKAGE.published. Off: clone-the-repository steps and no npm, npx or CDN anywhere.
 * On: npx wisp-anim commands, never a bare "npx wisp", no clone or pnpm step, and every CDN URL pinned.
 */
async function expectPackageState(page: Page, where: "landing" | "embed"): Promise<void> {
  const text = await page.locator("body").innerText();
  // textContent: a <wbr> is not text, so a URL laid out over two lines reads whole here.
  const all = (await page.locator("body").textContent()) ?? "";
  if (!PACKAGE.published) {
    expect(text).not.toMatch(/(^|[^p])npm (install|i) |npx |jsdelivr|unpkg|cdn\./mi);
    if (where === "landing") await expect(page.locator("#install-cmds")).toContainText("git clone https://github.com/sushilk1991/wisp.git");
    else expect(text).toContain("An npm package is on the way.");
    return;
  }
  expect(text).not.toMatch(/npx wisp(?!-anim)/);
  expect(text).not.toContain("An npm package is on the way.");
  const cdn = [...all.matchAll(/https:\/\/cdn\.jsdelivr\.net\/npm\/[^"'\s]*/g)].map((m) => m[0]);
  expect(cdn.length).toBeGreaterThan(0);
  for (const url of cdn) expect(url).toContain(`/npm/${PACKAGE.name}@${VERSION}/dist/`);
  if (where === "landing") {
    await expect(page.locator("#install-cmds")).toHaveText(`npx ${PACKAGE.name} new hello\nnpx ${PACKAGE.name} check hello.wisp.json \\\n  --sheet hello.png\nnpx ${PACKAGE.name} dev hello.wisp.json`);
    await expect(page.locator("#start-title")).toHaveText("Start with one prompt, or three commands.");
    const start = await page.locator("#start").innerText();
    expect(start).not.toMatch(/clone|pnpm|bin\/wisp|AGENTS\.md/i);
    expect(text).not.toMatch(/\.\/bin\/wisp\.mjs|examples\/cookbook\/toggle-lamp/);
  } else {
    expect(text).toContain(`npm install ${PACKAGE.name}`);
    expect(text).not.toMatch(/\.\/dist\/wisp\.player|\.\/bin\/wisp\.mjs/);
  }
}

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
  __wisp?: { players: Record<string, WispPlayer>; player?: WispPlayer };
};
const playerNames = (page: Page) => page.evaluate(() => Object.keys((window as LandingWindow).__wisp?.players ?? {}));
const newPieces = [
  { slug: "aquarium", gallerySlug: "aquarium", doc: "examples/aquarium/aquarium.wisp.json" },
  { slug: "bones", gallerySlug: "bones", doc: "examples/bones/bones.wisp.json" },
  { slug: "mood", gallerySlug: "mood-checkin", doc: "examples/mood/mood-checkin.wisp.json" },
  { slug: "icons", gallerySlug: "icon-set", doc: "examples/icons/icon-set.wisp.json" },
  { slug: "synth", gallerySlug: "synth", doc: "examples/synth/synth.wisp.json" },
] as const;
const singleIcons = ["bell", "bookmark", "copy", "lock", "mail", "mic", "play", "search", "send", "settings", "theme", "trash"]
  .map((name) => `examples/icons/icons/${name}.wisp.json`);

/** Map a point on a contained Wisp artboard onto its canvas, accounting for letterboxing. */
async function artboardPoint(canvas: Locator, w: number, h: number, x: number, y: number): Promise<[number, number]> {
  const box = (await canvas.boundingBox())!;
  const scale = Math.min(box.width / w, box.height / h);
  return [box.x + (box.width - w * scale) / 2 + x * scale, box.y + (box.height - h * scale) / 2 + y * scale];
}

type PieceEvent = Extract<WispEvent, { type: "event" }>;
async function pieceEvents(page: Page, slug: string): Promise<PieceEvent[]> {
  const events: PieceEvent[] = [];
  await page.exposeFunction("recordPieceEvent", (event: PieceEvent) => { events.push(event); });
  await page.evaluate((name) => {
    const record = (window as unknown as { recordPieceEvent(event: PieceEvent): void }).recordPieceEvent;
    (window as LandingWindow).__wisp!.players[name]!.on("event", (e) => { if (e.type === "event") record(e); });
  }, slug);
  return events;
}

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
  await expect(page.locator(".err:visible")).toHaveCount(0);
  const names = await playerNames(page);
  for (const slug of ["hero", "lesson-cast", "mascot-everywhere", "onboarding", "recap", "cluster", "tidepool", "mochi", "landing-hero", "bar-chart", "kit-like", "kit-toggle", "kit-download", "kit-checkbox", "lamp"]) {
    expect(names, `player ${slug}`).toContain(slug);
  }
  for (const { slug } of newPieces) expect(names).toContain(slug);
  const canvases = page.locator("canvas");
  const total = await canvases.count();
  expect(total).toBeGreaterThanOrEqual(14 + newPieces.length);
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
  await expect(page.locator("#bars li.us .bar-kb")).toHaveText("40 kB");
  // The start commands and every CLI mention match PACKAGE.published.
  await expectPackageState(page, "landing");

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

test("new landing pieces load on approach and play at desktop and phone widths", async ({ page }) => {
  const problems = watchConsole(page);
  const fetched = new Set<string>();
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    for (const { doc } of newPieces) if (path.endsWith(`/${doc}`)) fetched.add(doc);
  });
  await page.setViewportSize({ width: 1280, height: 480 });
  await page.goto("./");
  await page.waitForFunction(() => (window as LandingWindow).__wisp?.player?.playing, null, { timeout: 30_000 });
  expect([...fetched]).toEqual([]);

  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    for (const { slug, doc } of newPieces) {
      const card = page.locator(`#piece-${slug}`);
      const stage = card.locator(".tile-stage");
      await stage.scrollIntoViewIfNeeded();
      await expect(card).toHaveClass(/\bready\b/);
      await expect.poll(() => page.evaluate((name) => (window as LandingWindow).__wisp?.players[name]?.playing, slug)).toBe(true);
      expect(fetched.has(doc)).toBe(true);
      expect(await stage.locator("canvas").evaluate(canvasPainted)).toBe(true);
      await card.screenshot({ path: join(SHOTS, `landing-${slug}-${width}${STATE}.png`), style: ".top { visibility: hidden; }" });
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }

  const state = (slug: string, name: string) => page.evaluate(([s, n]) =>
    (window as LandingWindow).__wisp!.players[s]!.instance.states()[n], [slug, name] as const);
  const input = (slug: string, name: string) => page.evaluate(([s, n]) =>
    (window as LandingWindow).__wisp!.players[s]!.instance.getInput(n), [slug, name] as const);

  const mood = page.locator("#piece-mood");
  const range = mood.getByRole("slider");
  await range.fill("3.5");
  await expect.poll(() => input("mood", "mood")).toBe(3.5);
  await expect(range).toHaveAttribute("aria-valuetext", "Great");
  await mood.getByRole("button", { name: "Save mood" }).click();
  await expect.poll(() => state("mood", "saveFeedback")).toBe("great");

  const aquarium = page.locator("#piece-aquarium");
  await aquarium.getByRole("button", { name: "Feed" }).click();
  await expect.poll(() => state("aquarium", "meal")).toBe("drop");
  const night = aquarium.getByRole("button", { name: "Night" });
  await night.click();
  await expect(night).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => state("aquarium", "light")).toBe("night");
  await night.click();
  await expect.poll(() => state("aquarium", "light")).toBe("day");

  // Saffron: the button fires her trigger, and the two sliders set her two numbers.
  const value = (slug: string, path: string) => page.evaluate(([s, n]) =>
    Number((window as LandingWindow).__wisp!.players[s]!.instance.value(n)), [slug, path] as const);
  const bones = page.locator("#piece-bones");
  await bones.getByRole("button", { name: "Wave" }).click();
  await expect.poll(() => state("bones", "greet")).toBe("wave");
  const crouch = bones.getByRole("slider", { name: "Crouch" });
  await crouch.fill("1");
  await expect.poll(() => input("bones", "crouch")).toBe(1);
  await expect(crouch).toHaveAttribute("aria-valuetext", "100%");
  // The body sinks about 15 px, and the knees take it up: the left foot stays where it was drawn.
  await expect.poll(() => value("bones", "body.y")).toBeGreaterThan(11);
  expect(await value("bones", "legLLower.tipX")).toBeCloseTo(216, 0);
  expect(await value("bones", "legLLower.tipY")).toBeCloseTo(328, 0);
  await crouch.fill("0");
  const wag = bones.getByRole("slider", { name: "Wag" });
  await wag.fill("0.5");
  await expect.poll(() => input("bones", "wag")).toBe(0.5);
  await expect(wag).toHaveAttribute("aria-valuetext", "50%");
  await wag.fill("0");

  const icons = page.locator("#piece-icons");
  const events = await pieceEvents(page, "icons");
  await icons.getByRole("button", { name: "Ring bell" }).click();
  await expect.poll(() => events.at(-1)).toMatchObject({ name: "press", source: "bellIcon" });
  const bookmark = icons.getByRole("button", { name: "Bookmark" });
  await bookmark.click();
  await expect.poll(() => events.at(-1)).toMatchObject({ name: "change", source: "bookmarkIcon", data: true });
  await bookmark.click();
  await expect.poll(() => events.at(-1)).toMatchObject({ name: "change", source: "bookmarkIcon", data: false });
  await icons.getByRole("button", { name: "Switch theme" }).click();
  await expect.poll(() => events.at(-1)).toMatchObject({ name: "change", source: "themeIcon", data: true });

  const synth = page.locator("#piece-synth");
  await expect(synth.getByRole("link", { name: "Play it with sound" })).toHaveAttribute("href", /\/examples\/synth\/play\.html$/);
  await synth.getByRole("slider").fill("0.8");
  await expect.poll(() => input("synth", "tone")).toBe(0.8);
  const demo = synth.getByRole("button", { name: "Demo" });
  await demo.click();
  await expect(demo).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => state("synth", "demoLook")).toBe("on");
  await demo.click();
  await expect(demo).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => state("synth", "demo")).toBe("off");
  expect(problems).toEqual([]);
});

test("line icons on the landing page preview on hover, compress on press and return to rest", async ({ page }) => {
  const problems = watchConsole(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("./");
  const card = page.locator("#piece-icons");
  const canvas = card.locator("canvas");
  await canvas.scrollIntoViewIfNeeded();
  await expect(card).toHaveClass(/\bready\b/);
  const [x, y] = await artboardPoint(canvas, 552, 428, 78, 66);
  const events = await pieceEvents(page, "icons");
  const value = (path: string) => page.evaluate((name) => Number((window as LandingWindow).__wisp!.players["icons"]!.instance.value(name)), path);
  const iconScale = () => value("searchIcon/icon.scaleX");
  const hoverOpacity = () => value("searchIcon/tile.opacity");
  const pixels = () => canvas.evaluate((el: HTMLCanvasElement) => el.toDataURL());
  const rest = await pixels();

  await page.mouse.move(x, y);
  await expect.poll(hoverOpacity).toBeGreaterThan(0.5);
  await canvas.screenshot({ path: join(SHOTS, `landing-icons-hover${STATE}.png`), style: ".top { visibility: hidden; }" });
  await page.mouse.down();
  await expect.poll(iconScale).toBeLessThan(0.93);
  await canvas.screenshot({ path: join(SHOTS, `landing-icons-press${STATE}.png`), style: ".top { visibility: hidden; }" });
  await page.mouse.up();
  await expect.poll(() => events.at(-1)).toMatchObject({ name: "press", source: "searchIcon" });
  await page.mouse.move(6, y);
  await expect.poll(hoverOpacity).toBeLessThan(0.01);
  await expect.poll(iconScale).toBeCloseTo(1, 2);
  await expect.poll(pixels).toBe(rest);
  expect(problems).toEqual([]);
});

test("Hum-8 audio demo under /wisp/: a key starts and releases a Web Audio voice with reduced motion", async ({ page }) => {
  const problems = watchConsole(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    const stats = { started: 0, stopped: 0 };
    Object.assign(window, { synthVoices: stats });
    const start = OscillatorNode.prototype.start;
    const stop = OscillatorNode.prototype.stop;
    OscillatorNode.prototype.start = function (...args) { start.apply(this, args); stats.started++; };
    OscillatorNode.prototype.stop = function (...args) { stop.apply(this, args); stats.stopped++; };
  });
  const voices = () => page.evaluate(() => (window as unknown as { synthVoices: { started: number; stopped: number } }).synthVoices);
  await page.goto("examples/synth/play.html");
  await expect(page.getByRole("heading", { name: "Hum-8" })).toBeVisible();
  await expect.poll(() => page.locator("#synth").evaluate(canvasPainted)).toBe(true);
  expect(await voices()).toEqual({ started: 0, stopped: 0 });
  await page.keyboard.down("a");
  await expect(page.locator("#log")).toHaveText("C4");
  await expect.poll(voices).toEqual({ started: 1, stopped: 0 });
  await page.keyboard.up("a");
  await expect.poll(voices).toEqual({ started: 1, stopped: 1 });
  expect(problems).toEqual([]);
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
  await mountEverything(page);
  const small = await page.locator(".moods button, .ctas .btn, .chip, .seg button, .tile-links a, button.copy, #lamp-run, .controls input[type=text], .top nav a, .gh")
    .evaluateAll((els) => els.filter((e) => (e as HTMLElement).offsetParent !== null)
      .map((e) => ({ what: (e.textContent || (e as HTMLInputElement).name || e.className).trim().slice(0, 30), h: Math.round(e.getBoundingClientRect().height) }))
      .filter((t) => t.h < 44));
  expect(small, "tap targets under 44 px").toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  // The comparison's display figures stay on one line inside their cards on a phone.
  const figures = await page.locator(".stat-fig b").evaluateAll((els) => els.map((e) => {
    const r = e.getBoundingClientRect(), card = e.closest(".stat")!.getBoundingClientRect();
    return { text: e.textContent, lines: Math.round(r.height / parseFloat(getComputedStyle(e).lineHeight)), inside: r.right <= card.right - 8 && r.left >= card.left };
  }));
  expect(figures.length).toBe(4);
  for (const f of figures) expect(f, String(f.text)).toMatchObject({ lines: 1, inside: true });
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

test.describe("landing on a touch screen (390 px, no hover)", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test("a tap does what the touch hints say", async ({ page }) => {
    const problems = watchConsole(page);
    await page.goto("./");
    await page.waitForFunction(() => !!(window as LandingWindow).__wisp?.player, null, { timeout: 30_000 });
    await expect(page.locator("#hero-hint .for-touch")).toBeVisible();
    await expect(page.locator("#hero-hint .for-mouse")).toBeHidden();
    const events: string[] = [];
    await page.exposeFunction("__note", (s: string) => { events.push(s); });
    const listen = (slug: string) => page.evaluate((s) => {
      const p = (window as unknown as { __wisp: { players: Record<string, { on(t: string, cb: (e: { type: string; name?: string; to?: string }) => void): void }> } }).__wisp.players[s]!;
      p.on("*", (e) => (window as unknown as { __note(x: string): void }).__note(`${s}:${e.type}:${e.name ?? e.to ?? ""}`));
    }, slug);
    const heroPixels = () => page.locator("#hero-canvas").evaluate((c: HTMLCanvasElement) => c.toDataURL());

    // "Tap anywhere and Kibo looks there; tap Kibo to poke it."
    await page.touchscreen.tap(12, 160);
    await page.waitForTimeout(900);
    const lookLeft = await heroPixels();
    await page.touchscreen.tap(378, 160);
    await page.waitForTimeout(900);
    expect(await heroPixels(), "Kibo's gaze follows a tap").not.toBe(lookLeft);
    await listen("hero");
    const kibo = (await page.locator("#hero-canvas").boundingBox())!;
    await page.touchscreen.tap(kibo.x + kibo.width / 2, kibo.y + kibo.height * 0.6);
    await expect.poll(() => events.some((e) => e.startsWith("hero:") && e.includes("poke"))).toBe(true);

    const tapPiece = async (slug: string, w: number, h: number, x: number, y: number) => {
      const card = page.locator(`#piece-${slug}`);
      const canvas = card.locator("canvas");
      await canvas.scrollIntoViewIfNeeded();
      await expect(card).toHaveClass(/\bready\b/);
      await expect(card.locator(".for-touch")).toBeVisible();
      await page.touchscreen.tap(...await artboardPoint(canvas, w, h, x, y));
    };
    const state = (slug: string, layer: string) => page.evaluate(([s, n]) =>
      (window as LandingWindow).__wisp!.players[s]!.instance.states()[n], [slug, layer] as const);
    await tapPiece("aquarium", 720, 480, 252, 187);
    await expect.poll(() => state("aquarium", "meal")).toBe("drop");
    // "Tap and she waves": a tap beside Saffron's head.
    await tapPiece("bones", 480, 380, 350, 150);
    await expect.poll(() => state("bones", "greet")).toBe("wave");
    await tapPiece("mood", 390, 520, 61, 430);
    await expect.poll(() => page.evaluate(() => (window as LandingWindow).__wisp!.players["mood"]!.instance.getInput("mood"))).toBe(0);
    await tapPiece("mood", 390, 520, 195, 479);
    await expect.poll(() => state("mood", "saveFeedback")).toBe("awful");
    const iconCard = page.locator("#piece-icons");
    await iconCard.locator("canvas").scrollIntoViewIfNeeded();
    await expect(iconCard).toHaveClass(/\bready\b/);
    const iconEvents = await pieceEvents(page, "icons");
    await tapPiece("icons", 552, 428, 78, 202);
    await expect.poll(() => iconEvents.at(-1)).toMatchObject({ name: "change", source: "bookmarkIcon", data: true });
    await tapPiece("synth", 640, 420, 548, 47);
    await expect.poll(() => state("synth", "demoLook")).toBe("on");

    // "Tap the scene: the yarn jumps there and Mochi pounces."
    const mochiCard = page.locator("#piece-mochi");
    await mochiCard.scrollIntoViewIfNeeded();
    await expect(mochiCard).toHaveClass(/ready/, { timeout: 20_000 });
    await expect(mochiCard.locator(".for-touch")).toBeVisible();
    const mochi = (await mochiCard.locator("canvas").boundingBox())!;
    const yarn = () => page.evaluate(() => Number((window as LandingWindow).__wisp!.players["mochi"]!.instance.value("yarn.x")));
    await listen("mochi");
    await page.touchscreen.tap(mochi.x + mochi.width * 0.3, mochi.y + mochi.height * 0.5);
    await page.waitForTimeout(700);
    const left = await yarn();
    await page.touchscreen.tap(mochi.x + mochi.width * 0.8, mochi.y + mochi.height * 0.5);
    await expect.poll(yarn).toBeGreaterThan(left + 20);
    await expect.poll(() => events.some((e) => e.startsWith("mochi:") && /pounce/.test(e))).toBe(true);

    // "Tap the sky for a shooting star."
    const skyCard = page.locator("#piece-landing-hero");
    await skyCard.scrollIntoViewIfNeeded();
    await expect(skyCard).toHaveClass(/ready/, { timeout: 20_000 });
    await listen("landing-hero");
    const sky = (await skyCard.locator("canvas").boundingBox())!;
    await page.touchscreen.tap(sky.x + sky.width * 0.5, sky.y + sky.height * 0.25);
    await expect.poll(() => events.some((e) => e.startsWith("landing-hero:") && /wish|shoot/.test(e))).toBe(true);

    // "Tap a mascot to poke it."
    const four = page.locator("#piece-mascot-everywhere");
    await four.scrollIntoViewIfNeeded();
    await expect(four).toHaveClass(/ready/, { timeout: 20_000 });
    await listen("mascot-everywhere");
    const box = (await four.locator("canvas").boundingBox())!;
    await page.touchscreen.tap(box.x + box.width * 0.125, box.y + box.height * 0.38);
    await expect.poll(() => events.some((e) => e.startsWith("mascot-everywhere:") && /poke/.test(e))).toBe(true);
    console.log(`TOUCH EVENTS: ${[...new Set(events)].join(", ")}`);
    expect(problems).toEqual([]);
  });
});

test("landing without JavaScript: Kibo's still, the size bars, the lamp script and the start commands are in the HTML", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto("./");
  await expect(page.locator("#bars li")).toHaveCount(5);
  await expect(page.locator("#bars li.us .bar-kb")).toHaveText("40 kB");
  await expectPackageState(page, "landing");
  await expect(page.locator("#studio-img")).toHaveAttribute("src", /studio-kibo/);
  await expect(page.locator("noscript")).toHaveCount(1);
  const still = await page.locator(".hero-canvas-wrap").evaluate((el) => getComputedStyle(el).backgroundImage);
  expect(still).toMatch(/kibo-still/);
  expect((await page.request.get(still.replace(/^url\("?|"?\)$/g, ""))).ok()).toBe(true);
  // The script shown is the real file: same data, only whitespace differs, and no line passes 42 columns.
  const shown = await page.locator("#lamp-script").textContent();
  const file = JSON.parse(readFileSync(join(process.cwd(), "examples/cookbook/toggle-lamp.sim.json"), "utf8"));
  expect(JSON.parse(shown!)).toEqual(file);
  expect(Math.max(...shown!.split("\n").map((l) => l.length))).toBeLessThanOrEqual(42);
  await context.close();
});

test("landing load failures show a message, and controls wait for their player", async ({ page }) => {
  const problems = watchConsole(page);
  await page.route("**/examples/mascot/mascot.wisp.json", (r) => r.abort());
  await page.route("**/examples/cookbook/toggle-lamp.wisp.json", (r) => r.abort());
  await page.goto("./");
  await expect(page.locator("#hero-err")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Wave" })).toBeDisabled();
  await page.locator("#lamp-run").scrollIntoViewIfNeeded();
  await expect(page.locator("#lamp-err")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#lamp-run")).toBeDisabled();
  // The expected failures are the two blocked requests and their logged errors, nothing else.
  expect(problems.filter((p) => !/mascot\.wisp\.json|toggle-lamp\.wisp\.json|hero failed|piece failed|Failed to fetch|Load failed|Failed to load resource: net::ERR_FAILED/.test(p))).toEqual([]);
});

test("landing keyboard: the UI kit and the lamp take Enter and Space", async ({ page }) => {
  await page.goto("./");
  await page.waitForFunction(() => !!(window as LandingWindow).__wisp?.player, null, { timeout: 30_000 });
  await mountEverything(page);
  const input = (slug: string, name: string) => page.evaluate(([s, n]) => (window as LandingWindow).__wisp!.players[s]!.instance.getInput(n), [slug, name] as const);
  const like = page.getByRole("button", { name: "Like button" });
  await like.focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => input("kit-like", "liked")).toBe(true);
  const toggle = page.getByRole("button", { name: "Toggle", exact: true });
  await toggle.focus();
  await page.keyboard.press(" ");
  await expect.poll(() => input("kit-toggle", "on")).toBe(true);
  const lamp = page.getByRole("button", { name: /Desk lamp/ });
  await lamp.focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => input("lamp", "on")).toBe(true);
});

/**
 * Rows of sibling cards. Each group lists the cards; cards whose tops are within 2 px form one row.
 * `inner` names parts that must line up across a row (their top, or their bottom for `pin`).
 */
const CARD_ROWS: { name: string; cards: string; optional?: boolean; inner?: { sel: string; edge: "top" | "bottom" }[] }[] = [
  { name: "steps", cards: ".steps > .step", inner: [{ sel: ":scope > h3", edge: "top" }] },
  { name: "lamp", cards: ".lamp-layout > *" },
  { name: "start", cards: ".start-grid > .start-card", inner: [{ sel: ":scope > h3", edge: "top" }, { sel: ":scope > .copyable", edge: "top" }] },
  { name: "platforms", cards: ".platform-cards > li", inner: [{ sel: ":scope > h3", edge: "top" }, { sel: ".measure b", edge: "top" }] },
  { name: "compare", cards: "#compare .compare > *" },
  // Phone sizes appear only once site/numbers.ts NATIVE_SIZES is filled.
  { name: "native sizes", cards: "#compare .native-sizes > *", optional: true, inner: [{ sel: ".native-fig", edge: "top" }, { sel: "ul", edge: "top" }] },
  { name: "stats", cards: "#compare .stats > .stat", inner: [{ sel: ".stat-fig b", edge: "top" }, { sel: ":scope > p:last-child", edge: "top" }] },
  { name: "examples", cards: "#bento > .tile", inner: [{ sel: "h3", edge: "top" }, { sel: ".tile-foot", edge: "bottom" }] },
  { name: "phone code panels", cards: "#bento > .tile-phone", inner: [{ sel: ".tile-call", edge: "top" }] },
  { name: "start links", cards: ".link-grid > a", inner: [{ sel: "span", edge: "top" }] },
];

test("landing card rows: at 1280 and 1920 px every row of cards shares a top and a bottom, with no holes", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("./");
  await page.waitForFunction(() => !!(window as LandingWindow).__wisp?.player, null, { timeout: 30_000 });
  for (const width of [1280, 1920]) {
    await page.setViewportSize({ width, height: 1000 });
    await mountEverything(page);
    await page.waitForTimeout(300);
    const found = await page.evaluate((groups) => {
      const problems: string[] = [];
      const label = (el: Element) => (el.id || el.querySelector("h3")?.textContent || el.className || el.tagName).toString().trim().slice(0, 40);
      // Vertical holes inside a card: the largest gap between consecutive in-flow children.
      const biggestGap = (el: Element): number => {
        const kids = [...el.children].filter((k) => (k as HTMLElement).offsetParent !== null && getComputedStyle(k).position !== "absolute");
        let gap = 0;
        const box = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        let y = box.top + parseFloat(cs.borderTopWidth) + parseFloat(cs.paddingTop);
        for (const k of kids) {
          const r = k.getBoundingClientRect();
          gap = Math.max(gap, r.top - y);
          y = Math.max(y, r.bottom);
        }
        return Math.max(gap, box.bottom - parseFloat(cs.borderBottomWidth) - parseFloat(cs.paddingBottom) - y);
      };
      for (const g of groups) {
        const cards = [...document.querySelectorAll(g.cards)].filter((c) => (c as HTMLElement).offsetParent !== null);
        if (cards.length < 2 && !(g.optional && cards.length === 0)) problems.push(`${g.name}: ${cards.length} cards found for ${g.cards}`);
        const rows: Element[][] = [];
        for (const c of cards) {
          const top = c.getBoundingClientRect().top;
          const row = rows.find((r) => Math.abs(r[0]!.getBoundingClientRect().top - top) <= 2);
          if (row) row.push(c); else rows.push([c]);
        }
        for (const row of rows) {
          for (const c of row) {
            const inside = c.querySelector(":scope > .tile-body") ?? c;
            // Code blocks hold inline text, not boxes; their spare room is part of the code panel.
            if (inside.tagName === "PRE") continue;
            const gap = Math.round(biggestGap(inside));
            if (gap > 48) problems.push(`${g.name}: "${label(c)}" has a ${gap} px hole`);
          }
          if (row.length < 2) continue;
          const spread = (f: (e: Element) => number) => { const v = row.map(f); return Math.round(Math.max(...v) - Math.min(...v)); };
          const names = row.map(label).join(" | ");
          const tops = spread((c) => c.getBoundingClientRect().top);
          const bottoms = spread((c) => c.getBoundingClientRect().bottom);
          if (tops > 1) problems.push(`${g.name}: tops differ by ${tops} px in [${names}]`);
          if (bottoms > 1) problems.push(`${g.name}: bottoms differ by ${bottoms} px in [${names}]`);
          for (const part of g.inner ?? []) {
            const els = row.map((c) => c.querySelector(part.sel));
            if (els.some((e) => !e)) { problems.push(`${g.name}: "${part.sel}" missing in a card of [${names}]`); continue; }
            const d = spread((c) => els[row.indexOf(c)]!.getBoundingClientRect()[part.edge]);
            if (d > 1) problems.push(`${g.name}: ${part.sel} ${part.edge}s differ by ${d} px in [${names}]`);
          }
        }
      }
      return problems;
    }, CARD_ROWS);
    expect(found, `${width}px`).toEqual([]);
  }
});

/** Paths, URLs and flags that must never break across lines inside a code block. */
const CODE_TOKENS = ["https://github.com/sushilk1991/wisp.git", "https://github.com/sushilk1991/wisp,", "examples/cookbook/toggle-lamp.wisp.json", "--sheet", "./examples/hello/toggle.wisp.json", "./dist/wisp.player.min.js", "--frozen-lockfile", "./examples/recap/recap.wisp.json",
  // Published: a pinned CDN URL may break only between these three parts (see keepTokens).
  "https://cdn.jsdelivr.net/npm/", `${PACKAGE.name}@${VERSION}/dist/`, "wisp.player.iife.min.js", "wisp.player.min.js", "hello.wisp.json", "toggle-lamp.wisp.json"];
/** Runs in the page: every occurrence of a token inside a visible <pre> whose box spans more than one line. */
function tokensSplitAcrossLines(tokens: string[]): string[] {
  const out: string[] = [];
  for (const pre of document.querySelectorAll("pre")) {
    if (!(pre as HTMLElement).offsetParent) continue;
    const text = pre.textContent ?? "";
    for (const t of tokens) {
      for (let i = text.indexOf(t); i >= 0; i = text.indexOf(t, i + 1)) {
        // Map the text offset to a DOM range across the pre's text nodes (tokens may span spans).
        const walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
        const r = document.createRange();
        let pos = 0, started = false;
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const len = n.textContent!.length;
          if (!started && i < pos + len) { r.setStart(n, i - pos); started = true; }
          if (started && i + t.length <= pos + len) { r.setEnd(n, i + t.length - pos); break; }
          pos += len;
        }
        const tops = new Set([...r.getClientRects()].filter((q) => q.width > 0).map((q) => Math.round(q.top)));
        if (tops.size > 1) out.push(`${pre.id || pre.className}: ${t}`);
      }
    }
  }
  return out;
}

test("landing at 390 and 768 px: Copy buttons keep their size, the lamp stays near square, code never splits a token", async ({ page }) => {
  await page.goto("./");
  await page.waitForFunction(() => !!(window as LandingWindow).__wisp?.player, null, { timeout: 30_000 });
  for (const width of [390, 768]) {
    await page.setViewportSize({ width, height: 844 });
    await mountEverything(page);
    const copies = await page.locator("button.copy").evaluateAll((bs) => bs.filter((b) => (b as HTMLElement).offsetParent)
      .map((b) => { const r = b.getBoundingClientRect(); return { text: b.textContent, w: Math.round(r.width), h: Math.round(r.height) }; }));
    for (const c of copies) expect(c.h, `${width}px Copy height`).toBeLessThanOrEqual(48);
    const lamp = await page.locator(".lamp-stage").boundingBox();
    expect(lamp!.width / lamp!.height, `${width}px lamp stage shape`).toBeGreaterThan(0.85);
    expect(lamp!.width / lamp!.height, `${width}px lamp stage shape`).toBeLessThan(1.5);
    // Each of these tokens is laid out on one line wherever it appears in a code block.
    const split = await page.evaluate(tokensSplitAcrossLines, CODE_TOKENS);
    expect(split, `${width}px tokens split across lines`).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `${width}px page width`).toBeLessThanOrEqual(width);
  }
  // The embedding page's code blocks keep the same tokens whole.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("embed.html");
  expect(await page.evaluate(tokensSplitAcrossLines, [...CODE_TOKENS, "embed-kibo.html", "examples/mascot/mascot.wisp.json"]), "embed.html at 390px").toEqual([]);
});

test("where it runs: the same file live in a browser frame and recorded on iOS and Android", async ({ page, browser }) => {
  const problems = watchConsole(page);
  await page.goto("./");
  await page.waitForFunction(() => !!(window as LandingWindow).__wisp?.player, null, { timeout: 30_000 });
  // The web frame is the Web card's snippet, mounted as written.
  const shown = await page.locator("#snip-web").textContent();
  const element = await page.locator("template#device-web").evaluate((t: HTMLTemplateElement) => t.innerHTML);
  // Only whitespace between attributes differs (the parser normalises it).
  expect(shown!.replace(/\s+/g, " ")).toContain(element.replace(/\s+/g, " "));
  await page.locator(".devices").scrollIntoViewIfNeeded();
  await page.waitForFunction(() => !!(window as LandingWindow).__wisp?.players["device-web"], null, { timeout: 30_000 });
  await expect.poll(() => page.evaluate(() => (window as LandingWindow).__wisp!.players["device-web"]!.playing)).toBe(true);
  expect(await page.locator(".device-web canvas").evaluate(canvasPainted)).toBe(true);
  // Each phone shows its own platform's recording: muted, looping, inline, with a poster, loaded only near view.
  for (const platform of ["ios", "android"]) {
    const v = page.locator(`.device-${platform} video`);
    await expect(v).toHaveAttribute("poster", new RegExp(`${platform}-recap[-\\w]*\\.jpg$`));
    expect(await v.evaluate((el: HTMLVideoElement) => [el.muted, el.loop, el.playsInline, el.preload])).toEqual([true, true, true, "none"]);
    await expect.poll(() => v.evaluate((el: HTMLVideoElement) => el.currentSrc)).toMatch(new RegExp(`media/${platform}-recap\\.mp4`));
    await expect.poll(() => v.evaluate((el: HTMLVideoElement) => !el.paused)).toBe(true);
  }
  await expect(page.locator(".device figcaption")).toContainText(["Web", "iOS recorded on the simulator", "Android recorded on the emulator"]);
  expect(problems).toEqual([]);
  // With reduced motion the recordings wait, with controls, for a press.
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const calm = await context.newPage();
  await calm.goto("./");
  await calm.locator(".devices").scrollIntoViewIfNeeded();
  await calm.waitForTimeout(800);
  expect(await calm.locator(".device video").evaluateAll((vs) => vs.map((v) => [(v as HTMLVideoElement).paused, (v as HTMLVideoElement).controls]))).toEqual([[true, true], [true, true]]);
  await context.close();
});

test("code blocks: every line fits its block on the landing page (390, 1280, 1920 px) and embed.html (1280, 1920 px), and embed blocks hug their lines", async ({ page }) => {
  for (const [url, sel, widths] of [["embed.html", ".copyable pre", [1280, 1920]], ["./", ".copyable pre", [390, 1280, 1920]]] as const) for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(url);
    const bad = await page.locator(sel).evaluateAll((pres, { url, width }) => pres.filter((p) => (p as HTMLElement).offsetParent).map((p) => {
      const cs = getComputedStyle(p);
      const lines = (p.textContent ?? "").replace(/\n$/, "").split("\n").length;
      const inner = p.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
      const shown = Math.round(inner / parseFloat(cs.lineHeight));
      const range = document.createRange();
      range.selectNodeContents(p);
      const rows = new Set([...range.getClientRects()].filter((q) => q.width > 0).map((q) => Math.round(q.top))).size;
      // A pinned CDN URL may break at its <wbr>s (the published state); no other line may wrap.
      const breaks = p.querySelectorAll("wbr").length;
      return { id: p.id, lines, rows, breaks, shown, scrolls: p.scrollWidth > p.clientWidth + 1 };
    // Landing code panels may stretch to their row on purpose; the embed page's blocks must hug.
    // On a phone, lines may wrap at spaces (tokens never split: see the 390/768 test); nothing may be cut off.
    // (rows counts only lines with text; shown is the block's height in lines, blank ones included.)
    }).filter((r) => r.scrolls || (width > 700 && r.rows > r.lines + r.breaks && r.id !== "agent-prompt") || (url === "embed.html" && (r.shown < r.lines || r.shown > r.lines + r.breaks))), { url, width });
    expect(bad, `${url} at ${width}px: code blocks that wrap, scroll or stretch`).toEqual([]);
  }
});

test("phone sizes next to Rive: worded from the numbers either way, with the required notes", async ({ page }) => {
  const { nativeSizesHtml } = await import("../../site/static-html.ts");
  expect(nativeSizesHtml(null)).toBe("");
  // The published page: the download figures and every required note, no installed-size headline.
  await page.goto("./");
  const slot = page.locator("#compare .native-sizes");
  await expect(slot.locator(".native-fig")).toHaveText(["1.0 MB vs 2.3 MB", "1.1 MB vs 3.3 MB"]);
  await expect(slot).toContainText("About 40 percent of what Rive adds");
  await expect(slot).toContainText("About a third of what Rive adds");
  const note = page.locator("#compare .native-note");
  await expect(note).toContainText("Rive's runtime does more for those bytes: text shaping, audio, layout, scripting and a GPU renderer.");
  await expect(note).toContainText("Rive's own page lists about 1.67 MB and 2.40 MB for an earlier version");
  await expect(note).toContainText("on unsigned builds with no physical phone");
  await expect(note.getByRole("link", { name: "method" })).toHaveAttribute("href", "https://github.com/sushilk1991/wisp/tree/main/bench/native-size");
  expect(await page.locator("#compare").innerText()).not.toMatch(/times smaller than Rive's runtime|half the size/i);
  // The same component says so plainly when Wisp is the larger one.
  const side = (bytes: number) => ({ downloadBytes: bytes, installedBytes: bytes * 2, version: "x" });
  const html = nativeSizesHtml({
    measured: "today", methodHref: "https://example.com/method",
    platforms: [{ platform: "Android", wisp: side(4_000_000), rive: side(3_300_000) }],
  });
  expect(html).toContain("About 21 percent more than Rive adds");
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
    await page.screenshot({ path: `${SHOTS}/landing-${width}${STATE}-fold.png` });
    await page.screenshot({ path: `${SHOTS}/landing-${width}${STATE}-full.png`, fullPage: true });
  }
});

test("Get started at 390, 768 and 1280 px: the cards share a height per row, nothing scrolls sideways", async ({ page }) => {
  await page.goto("./");
  for (const width of [390, 768, 1280]) {
    await page.setViewportSize({ width, height: width < 800 ? 844 : 1000 });
    const start = page.locator("#start");
    await start.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    // Cards side by side share one top and one bottom; stacked cards are each as tall as their content.
    const boxes = await page.locator(".start-card").evaluateAll((cs) => cs.map((c) => { const r = c.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom) }; }));
    expect(boxes).toHaveLength(3);
    for (const a of boxes) for (const b of boxes) if (a.top === b.top) expect(Math.abs(a.bottom - b.bottom), `${width}px`).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `${width}px page width`).toBeLessThanOrEqual(width);
    // The sticky header would sit over the section in an element capture; hide it for the picture only.
    await start.screenshot({ path: `${SHOTS}/start-${width}${STATE}.png`, style: ".top { visibility: hidden; }" });
  }
});

test("the published Put it on a page card runs as written: the CDN player and the file the start commands make", async ({ page, baseURL }) => {
  // Written for the published state but run in both, so the card is proven before the switch flips.
  const { PAGE_SNIPPET } = await import("../../site/static-html.ts");
  const problems = watchConsole(page);
  // A fresh folder each run: `new` will not overwrite a file (E100).
  const dir = mkdtempSync(join(tmpdir(), "wisp-card-check-"));
  // `npx wisp-anim new hello` is this CLI's `new`; make the file the same way.
  execFileSync(process.execPath, [join(process.cwd(), "bin", "wisp.mjs"), "new", "hello", "-o", join(dir, "hello.wisp.json")], { cwd: dir, stdio: "pipe" });
  writeFileSync(join(dir, "index.html"), `<!doctype html>\n<meta charset="utf-8">\n${PAGE_SNIPPET}\n`);
  // Served from one folder, as the card says: the page and hello.wisp.json side by side.
  await page.route(`${baseURL}card-check/**`, (route) => route.fulfill({ path: join(dir, basename(new URL(route.request().url()).pathname)) }));
  await page.goto("card-check/index.html");
  await page.waitForFunction(() => !!(document.querySelector("wisp-player") as unknown as { instance?: unknown } | null)?.instance, null, { timeout: 30_000 });
  await page.waitForTimeout(300);
  expect(await page.locator("wisp-player canvas").evaluate(canvasPainted)).toBe(true);
  expect(problems).toEqual([]);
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
  for (const { gallerySlug } of newPieces) {
    await expect(page.locator(`#gallery-grid > article[data-slug="${gallerySlug}"]`)).toHaveCount(1);
  }
  await expect(page.locator('#gallery-grid a[href*="examples%2Ficons%2Ficons%2F"]')).toHaveCount(0);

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
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator('#gallery-grid article[data-slug="icon-set"] .stagebox')).toHaveCSS("background-color", "rgb(247, 246, 242)");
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
  for (const { doc } of newPieces) expect(docs).toContain(doc);
  expect(docs.filter((doc) => doc.startsWith("examples/icons/icons/")).sort()).toEqual(singleIcons);
  for (const doc of singleIcons) {
    const response = await page.request.get(doc);
    expect(response.ok(), doc).toBe(true);
    expect((await response.json()).artboard).toMatchObject({ width: 64, height: 64 });
  }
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
test("lesson cast under /wisp/: plays greetings and retries the quiz, at desktop and mobile widths", async ({ page, context }) => {
  const landing = await context.newPage();
  await landing.goto("./#examples");
  const link = landing.locator("#piece-lesson-cast").getByRole("link", { name: "How it was built" });
  const href = new URL("lesson-cast.html", landing.url()).href;
  await expect(link).toHaveAttribute("href", href);
  await landing.close();
  const problems = watchConsole(page);

  for (const [width, height] of [[1280, 900], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const response = await page.goto(href);
    expect(response?.ok()).toBe(true);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("the lesson cast");

    const canvas = page.locator("#lesson-player");
    await expect(canvas).toHaveAttribute("data-ready", "true");
    expect(await canvas.evaluate(canvasPainted)).toBe(true);
    const box = (await canvas.boundingBox())!;
    const click = (x: number, y: number) => canvas.click({ position: { x: x * box.width / 720, y: y * box.height / 480 } });
    const status = page.locator("#lesson-status");
    await click(130, 235);
    await expect(status).toHaveText("Tillo says Hola!");
    await click(360, 235);
    await expect(status).toHaveText("Marn says Bonjour!");
    await click(590, 235);
    await expect(status).toHaveText("Fenn says Ciao!");
    await click(372, 405);
    await expect(status).toHaveText("Try again!");
    await page.getByRole("button", { name: "Answer Bonjour" }).press("Enter");
    await expect(status).toHaveText("Oui! You got it.");

    for (const img of await page.locator(".cast-panel img").all()) {
      await img.scrollIntoViewIfNeeded();
      await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await expect(page.locator(".cast-checks")).toContainText("continuity checked");
    await page.evaluate(() => scrollTo(0, 0));
    const marn = page.getByRole("button", { name: "Get a greeting from Marn" });
    await marn.press("Enter");
    await expect(status).toHaveText("Marn says Bonjour!");
    await page.waitForTimeout(240); // The announcement fires on entry, before the bubble finishes fading in.
    await page.screenshot({ path: join(SHOTS, `lesson-cast-${width}.png`), fullPage: true });
  }
  expect(problems).toEqual([]);
});

// ── the embedding page (site/embed.html) ─────────────────────────────────
test.describe("embed page", () => {
  /** A cheap fingerprint of a canvas's pixels, to prove the picture changed. */
  const pixelHash = (canvas: HTMLCanvasElement): number => {
    const ctx = canvas.getContext("2d")!;
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let h = 0;
    for (let i = 0; i < data.length; i += 4 * 13) h = (h * 31 + data[i]! + data[i + 1]! * 3 + data[i + 2]! * 7) | 0;
    return h;
  };
  /** Scrolls to a live example and returns the frame its snippet runs in. */
  async function liveFrame(page: Page, id: string) {
    const el = page.locator(`#${id}`);
    await el.scrollIntoViewIfNeeded();
    await expect.poll(() => el.evaluate((f: HTMLIFrameElement) => f.srcdoc.length + (f.src ? 1 : 0))).toBeGreaterThan(0);
    const frame = await (await el.elementHandle())!.contentFrame();
    return frame!;
  }
  /** Scrolls through the page so every lazily started example starts. */
  async function startEverything(page: Page): Promise<void> {
    for (const id of ["live-tag", "live-script", "live-react", "live-export", "ios", "android"]) {
      await page.locator(`#${id}`).scrollIntoViewIfNeeded();
      await page.waitForTimeout(150);
    }
  }

  test("each example shows the code it runs, and the running code responds", async ({ page }) => {
    test.setTimeout(120_000);
    const problems = watchConsole(page);
    await page.goto("embed.html");
    await expect(page.locator("h1")).toHaveText("Put an animation in your product.");
    await expect(page.getByRole("link", { name: "Wisp home" })).toHaveAttribute("href", "./");
    // How the examples get the player matches PACKAGE.published.
    await expectPackageState(page, "embed");
    const S = await import("../../site/embed-snippets.ts");
    expect(await page.locator("#code-tag").textContent()).toContain(PACKAGE.published ? S.PLAYER_SCRIPT_URL : "./dist/wisp.player.min.js");

    // 1. One tag: the iframe runs exactly the text shown, and the heart takes a click.
    const tagCode = (await page.locator("#code-tag").textContent())!;
    expect(tagCode).toContain('<wisp-player\n  src="./examples/ui-kit/like-button.wisp.json"');
    expect(tagCode).toBe(S.TAG);
    const tag = await liveFrame(page, "live-tag");
    expect(await page.locator("#live-tag").evaluate((f: HTMLIFrameElement) => f.srcdoc)).toContain(tagCode);
    await tag.waitForFunction(() => !!(document.querySelector("wisp-player") as unknown as { instance: unknown } | null)?.instance, null, { timeout: 30_000 });
    await page.waitForTimeout(300);
    expect(await tag.locator("wisp-player canvas").evaluate(canvasPainted)).toBe(true);
    await tag.locator("wisp-player canvas").click();
    await expect.poll(() => tag.evaluate(() => (document.querySelector("wisp-player") as unknown as { instance: { getInput(n: string): unknown } }).instance.getInput("liked"))).toBe(true);

    // 2. JavaScript: same text; the slider sets an input and Warning fires a trigger, and on() reports both.
    const scriptCode = (await page.locator("#code-script").textContent())!;
    expect(scriptCode).toContain('player.fire("warn")');
    const script = await liveFrame(page, "live-script");
    expect(await page.locator("#live-script").evaluate((f: HTMLIFrameElement) => f.srcdoc)).toContain(scriptCode);
    await expect.poll(() => script.locator("#dash").evaluate(canvasPainted).catch(() => false), { timeout: 30_000 }).toBe(true);
    await script.locator("#speed").fill("42");
    await expect(script.locator("#log")).toHaveText("speed = 42");
    await script.locator("#warn").click();
    await expect(script.locator("#log")).toHaveText(/warning: alert|warn/);

    // 3. React: the component shown is the file that runs; pressing its button changes the picture.
    const reactCode = (await page.locator("#code-react").textContent())!;
    // Shown with the import a reader writes: the clone's file until published, then wisp-anim/player.
    expect(reactCode).toBe(S.forPackage(readFileSync(join(process.cwd(), "site/embed/WispAnimation.jsx"), "utf8").trimEnd()));
    expect(reactCode).toContain(PACKAGE.published ? `from "${PACKAGE.name}/player"` : 'from "./dist/wisp.player.min.js"');
    await page.locator("#live-react").scrollIntoViewIfNeeded();
    const reactCanvas = page.locator("#live-react canvas");
    await expect.poll(() => reactCanvas.evaluate(canvasPainted).catch(() => false), { timeout: 30_000 }).toBe(true);
    await page.waitForTimeout(800);
    const before = await reactCanvas.evaluate(pixelHash);
    await page.locator("#live-react").getByRole("button", { name: "Turn it on" }).click();
    await expect(page.locator("#live-react").getByRole("button", { name: "Turn it off" })).toBeVisible();
    await expect.poll(() => reactCanvas.evaluate(pixelHash), { timeout: 5_000 }).not.toBe(before);

    // 4. One HTML file: the command and the iframe shown are the ones used; the file runs and pokes.
    const job = JSON.parse(readFileSync(join(process.cwd(), "site/embed-export.json"), "utf8")) as { doc: string; html: string };
    await expect(page.locator("#code-export-cmd")).toHaveText(PACKAGE.published
      ? `npx ${PACKAGE.name} export ${basename(job.doc)} \\\n  --html ${job.html}`
      : `./bin/wisp.mjs export ${job.doc} \\\n  --html ${job.html}`);
    await expect(page.locator("#code-export-iframe")).toContainText(`<iframe src="${job.html}"`);
    expect(await page.locator("#live-export").getAttribute("src")).toBe(job.html);
    const exported = await liveFrame(page, "live-export");
    await exported.waitForFunction(() => !!(window as unknown as { __wisp?: unknown }).__wisp, null, { timeout: 30_000 });
    expect(await exported.locator("canvas").evaluate(canvasPainted)).toBe(true);
    await exported.evaluate(() => {
      const w = window as unknown as { __wisp: { player: { on(t: string, cb: (e: { name: string }) => void): void } }; __events: string[] };
      w.__events = [];
      w.__wisp.player.on("event", (e) => w.__events.push(e.name));
    });
    await exported.getByRole("button", { name: "poke" }).click();
    await expect.poll(() => exported.evaluate(() => (window as unknown as { __events: string[] }).__events.length)).toBeGreaterThan(0);

    // 5 and 6. Phones: the snippets name the real APIs; a recording shows only where one exists.
    await expect(page.locator("#code-swiftui")).toContainText('WispView(\n                resource: "onboarding.wisp.json")');
    await expect(page.locator("#code-compose")).toContainText('asset = "recap.wisp.json"');
    await expect(page.locator("#phone-today")).toContainText("prebuilt packages are not published yet");
    for (const v of await page.locator(".phone video").all()) {
      const src = await v.evaluate((el: HTMLVideoElement) => el.currentSrc || el.src);
      expect((await page.request.get(src)).ok(), src).toBe(true);
      expect((await page.request.get((await v.getAttribute("poster"))!.replace(/^\.\//, ""))).ok()).toBe(true);
    }
    await expect(page.locator("#ios video")).toHaveCount(1);
    await expect(page.locator("#android video")).toHaveCount(1);
    expect(problems).toEqual([]);
  });

  test("embed page weight, and screenshots at 390, 768, 1280 and 1920 px", async ({ page }) => {
    test.setTimeout(180_000);
    const { brotliCompressSync, constants } = await import("node:zlib");
    await page.goto("embed.html");
    await startEverything(page);
    await page.waitForTimeout(1500);
    const urls = await page.evaluate(() => [location.href, ...(performance.getEntriesByType("resource") as PerformanceResourceTiming[]).map((r) => r.name)]);
    let br = 0;
    const rows: string[] = [];
    for (const url of urls) {
      if (new URL(url).origin !== new URL(urls[0]!).origin) continue; // the page's own files only
      const p = new URL(url).pathname;
      if (url !== urls[0] && !/\.(js|css)$/.test(p)) continue;
      const body = await (await page.request.get(url)).body();
      const b = brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length;
      br += b;
      rows.push(`  ${p}: ${body.length} B raw, ${b} B Brotli`);
    }
    console.log(`EMBED WEIGHT (the page's own HTML+CSS+JS, React included, after every example started; the examples' iframes load the 40 kB player and their documents on top): ${(br / 1000).toFixed(1)} kB Brotli 11\n${rows.join("\n")}`);
    for (const width of [390, 768, 1280, 1920]) {
      await page.setViewportSize({ width, height: width < 800 ? 844 : 1000 });
      await startEverything(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${width}px: no sideways scroll`).toBeLessThanOrEqual(width);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(900);
      await page.screenshot({ path: `${SHOTS}/embed-${width}${STATE}-full.png`, fullPage: true });
    }
  });
});
