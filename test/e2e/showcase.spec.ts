import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";

const OUT = "test/e2e/out";
mkdirSync(OUT, { recursive: true });

type SiteWindow = Window & {
  __wisp?: { players?: Record<string, { playing: boolean }>; player?: { playing: boolean } };
};

async function openShowcase(page: Page, scheme: "light" | "dark"): Promise<string[]> {
  const problems: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" || msg.type() === "warning") problems.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on("pageerror", (err) => problems.push(`pageerror: ${err.message}`));
  await page.emulateMedia({ colorScheme: scheme });
  await page.goto("/index.html");
  await page.waitForFunction(() => {
    const w = (window as SiteWindow).__wisp;
    return !!w?.player && Object.keys(w.players ?? {}).length >= 10;
  }, null, { timeout: 30_000 });
  return problems;
}

test("showcase loads clean with at least six players running; screenshots both schemes", async ({ page }) => {
  const problems = await openShowcase(page, "light");
  await page.waitForTimeout(900);
  const total = await page.evaluate(() => Object.keys((window as SiteWindow).__wisp?.players ?? {}).length);
  expect(total).toBeGreaterThanOrEqual(12); // hero + 12 gallery docs (some may still be loading)
  // cards only run while visible: scroll the gallery in, then count
  await page.locator("#gallery").scrollIntoViewIfNeeded();
  await page.waitForTimeout(900);
  const running = await page.evaluate(() =>
    Object.values((window as SiteWindow).__wisp?.players ?? {}).filter((p) => p.playing).length);
  expect(running, "players currently playing (visible ones)").toBeGreaterThanOrEqual(6);

  // fps with the hero + first gallery row on screen
  const fps = await page.evaluate(async () => {
    let n = 0; const t0 = performance.now();
    await new Promise<void>((resolve) => {
      const loop = () => { n++; if (performance.now() - t0 < 2000) requestAnimationFrame(loop); else resolve(); };
      requestAnimationFrame(loop);
    });
    return Math.round((n * 1000) / (performance.now() - t0));
  });
  console.log(`showcase fps (headless, gallery in view): ${fps}`);
  expect(fps).toBeGreaterThanOrEqual(30); // headless shell renders in software; see report

  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${OUT}/showcase-1440x900-light.png` });
  await page.setViewportSize({ width: 834, height: 1112 });
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${OUT}/showcase-834x1112-light.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${OUT}/showcase-390x844-light.png` });

  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${OUT}/showcase-1440x900-dark.png` });
  await page.setViewportSize({ width: 834, height: 1112 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/showcase-834x1112-dark.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/showcase-390x844-dark.png` });

  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator("#gallery").evaluate((el) => el.scrollIntoView());
  await page.screenshot({ path: `${OUT}/showcase-gallery-1440x900.png`, animations: "disabled" });
  await page.locator("#native").evaluate((el) => el.scrollIntoView());
  await page.waitForFunction(() => Array.from(document.querySelectorAll<HTMLImageElement>("#native img:not([hidden])")).every((img) => img.naturalWidth > 0));
  await page.screenshot({ path: `${OUT}/showcase-native-1440x900.png` });

  expect(problems).toEqual([]);
});

test("showcase proof controls, Mochi pointer binding and native media", async ({ page }) => {
  await openShowcase(page, "light");
  const input = (slug: string, name: string) => page.evaluate(([key, inputName]) => {
    const w = (window as unknown as {
      __wisp: { players: Record<string, { instance: { getInput(name: string): unknown } }> };
    }).__wisp;
    return w.players[key]?.instance.getInput(inputName);
  }, [slug, name] as const);

  for (const [slug, iterations] of [["login-buddy", 9], ["weather", 2]] as const) {
    const card = page.locator(`[data-slug="${slug}"]`);
    await expect(card.getByText(`from the docs alone in ${iterations} iterations`, { exact: false })).toBeVisible();
    const findings = await card.getByRole("link", { name: "FINDINGS.md" }).getAttribute("href");
    const response = await page.request.get(findings!);
    expect(response.ok()).toBe(true);
    expect(await response.text()).toMatch(/iteration/i);
  }
  const login = page.locator('[data-slug="login-buddy"]');
  await login.getByRole("button", { name: "typing" }).click();
  await expect.poll(() => input("login-buddy", "typing")).toBe(true);
  const weather = page.locator('[data-slug="weather"]');
  await weather.getByRole("slider", { name: "condition" }).fill("3");
  await weather.getByRole("button", { name: "night" }).click();
  await expect.poll(() => input("weather", "condition")).toBe(3);
  await expect.poll(() => input("weather", "night")).toBe(true);
  await weather.getByRole("button", { name: "refresh" }).click();
  await expect.poll(() => page.evaluate(() => {
    const w = window as unknown as { __wisp: { players: { weather: { instance: { states(): Record<string, string> } } } } };
    return Object.values(w.__wisp.players.weather.instance.states()).includes("updating");
  })).toBe(true);

  const mochi = page.locator('[data-slug="mochi"] canvas');
  await mochi.scrollIntoViewIfNeeded();
  const box = (await mochi.boundingBox())!;
  const yarn = () => page.evaluate(() => {
    const w = window as unknown as { __wisp: { players: { mochi: { instance: { value(path: string): number } } } } };
    return w.__wisp.players.mochi.instance.value("yarn.x");
  });
  await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.5);
  const start = await yarn();
  await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.5);
  await expect.poll(yarn).toBeGreaterThan(start + 10);

  const ios = page.locator("#ios-shot");
  await ios.scrollIntoViewIfNeeded();
  await expect.poll(() => ios.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  const android = page.locator("#android-shot");
  if (await android.isVisible()) {
    await android.scrollIntoViewIfNeeded();
    await expect.poll(() => android.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  } else {
    await expect(page.getByText("Android: in progress", { exact: true })).toBeVisible();
  }
  for (const name of ["baby", "mochi"]) {
    const tour = page.locator(`#${name}-tour:visible`);
    if (await tour.count()) {
      const src = await tour.getAttribute("src");
      const response = await page.request.get(src!, { headers: { Range: "bytes=0-63" } });
      expect(response.ok()).toBe(true);
      expect(response.headers()["content-type"]).toContain("video/mp4");
    }
  }
});

test("gallery controls drive their documents; pause-all works", async ({ page }) => {
  await openShowcase(page, "light");
  const card = page.locator('[data-slug="tab-bar"]');
  await card.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  const stateOf = () => page.evaluate(() => {
    const w = (window as unknown as { __wisp: { players: Record<string, { instance: { getInput(n: string): unknown } }> } }).__wisp;
    return w.players["tab-bar"]?.instance.getInput("tab");
  });
  const before = await stateOf();
  await card.locator('input[type="range"]').fill("2");
  await expect.poll(stateOf).not.toBe(before);

  await page.click("#pause-all");
  await page.waitForTimeout(250);
  const anyPlaying = await page.evaluate(() =>
    Object.values((window as SiteWindow).__wisp?.players ?? {}).some((p) => p.playing));
  expect(anyPlaying).toBe(false);
  await page.click("#play-all");
  await expect.poll(() => page.evaluate(() =>
    Object.values((window as SiteWindow).__wisp?.players ?? {}).filter((p) => p.playing).length)).toBeGreaterThanOrEqual(3);
});

test("UI kit previews both surfaces and shares the authored inputs", async ({ page }) => {
  const problems = await openShowcase(page, "light");
  const kit = page.locator("#ui-kit");
  await expect(kit.getByRole("article")).toHaveCount(9);
  await expect(kit.locator('[data-surface="dark"] canvas')).toHaveCount(9);
  await expect(kit.locator('[data-surface="light"] canvas')).toHaveCount(9);
  await page.waitForFunction(() => Object.keys((window as SiteWindow).__wisp?.players ?? {})
    .filter((name) => name.startsWith("kit-")).length === 18);

  for (const name of ["Host contracts", "Contact sheet", "Sim script"]) {
    const url = await kit.getByRole("link", { name, exact: true }).first().getAttribute("href");
    expect((await page.request.get(url!)).ok()).toBe(true);
  }
  const values = (slug: string, key: string) => page.evaluate(([name, input]) => {
    const w = window as unknown as {
      __wisp: { players: Record<string, { instance: { getInput(name: string): unknown } }> };
    };
    return ["dark", "light"].map((surface) => w.__wisp.players[`kit-${name}-${surface}`]?.instance.getInput(input));
  }, [slug, key] as const);
  const card = (slug: string) => kit.locator(`[data-slug="kit-${slug}"]`);
  const like = card("like-button");
  await like.getByRole("button", { name: "liked", exact: true }).click();
  await expect.poll(() => values("like-button", "liked")).toEqual([true, true]);
  await like.getByLabel("Like button on a light surface").click();
  await expect.poll(() => values("like-button", "liked")).toEqual([false, false]);
  await expect(like.getByRole("button", { name: "liked", exact: true })).toHaveAttribute("aria-pressed", "false");

  const download = card("download-button");
  await download.getByRole("button", { name: "start", exact: true }).click();
  await expect.poll(() => page.evaluate(() => {
    const w = window as unknown as {
      __wisp: { players: Record<string, { instance: { states(): Record<string, string> } }> };
    };
    return ["dark", "light"].map((surface) => w.__wisp.players[`kit-download-button-${surface}`]?.instance.states()["state"]);
  })).toEqual(["downloading", "downloading"]);
  await download.getByRole("slider", { name: "progress" }).fill("0.45");
  await expect.poll(() => values("download-button", "progress")).toEqual([0.45, 0.45]);
  await card("bell").getByRole("spinbutton", { name: "count" }).fill("12");
  await expect.poll(() => values("bell", "count")).toEqual([12, 12]);

  const slider = card("slider");
  const canvas = slider.getByLabel("Slider on a dark surface");
  await canvas.scrollIntoViewIfNeeded();
  const box = (await canvas.boundingBox())!;
  const y = box.y + box.height * 0.5;
  await page.mouse.move(box.x + box.width * 0.32, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.72, y, { steps: 8 });
  await expect.poll(async () => (await values("slider", "value")).every((value) =>
    typeof value === "number" && value > 0.7)).toBe(true);
  await page.mouse.move(box.x + box.width * 0.72, box.y - 12);
  await page.mouse.up();
  await expect.poll(async () => (await values("slider", "_dragging"))[0]).toBe(false);

  await kit.evaluate((element) => element.scrollIntoView());
  await page.screenshot({ path: `${OUT}/showcase-ui-kit-1440x900-light.png`, animations: "disabled" });
  await kit.screenshot({ path: `${OUT}/showcase-ui-kit-all-light.png`, animations: "disabled" });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 390, height: 844 });
  await kit.evaluate((element) => element.scrollIntoView());
  await page.screenshot({ path: `${OUT}/showcase-ui-kit-390x844-dark.png`, animations: "disabled" });
  expect(problems).toEqual([]);
});
