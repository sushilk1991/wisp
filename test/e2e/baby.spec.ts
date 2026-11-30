import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";

const OUT = "test/e2e/out";
mkdirSync(OUT, { recursive: true });

type WispWindow = Window & {
  __wisp?: {
    player: {
      playing: boolean;
      play(): void; pause(): void; resize(): void;
      instance: {
        states(): Record<string, string>;
        value(path: string): unknown;
        advance(dt: number): void;
        forceState(layer: string, state: string): void;
      };
    };
    instance: unknown;
  };
};

const moodOf = (page: Page) => page.evaluate(() => (window as WispWindow).__wisp?.player.instance.states()["mood"]);
const valueOf = (page: Page, path: string) =>
  page.evaluate((p) => (window as WispWindow).__wisp?.player.instance.value(p) as number, path);

async function openBaby(page: Page): Promise<string[]> {
  const problems: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" || msg.type() === "warning") problems.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on("pageerror", (err) => problems.push(`pageerror: ${err.message}`));
  await page.goto("/examples/baby/index.html");
  await page.waitForFunction(() => !!(window as WispWindow).__wisp, null, { timeout: 20_000 });
  await expect(page.locator("#mood-pill")).toHaveText("idle");
  return problems;
}

test("loads clean; desktop + mobile page screenshots", async ({ page }) => {
  const problems = await openBaby(page);
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/page-desktop-1440x900.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}/page-mobile-390x844.png` });
  expect(problems).toEqual([]);
});

test("head and pupils follow the pointer with the right sign", async ({ page }) => {
  const problems = await openBaby(page);
  const vp = page.viewportSize()!;
  await page.mouse.move(12, vp.height / 2, { steps: 12 });
  await page.waitForTimeout(1100);
  const leftHead = await valueOf(page, "head.rotation");
  const leftIris = await valueOf(page, "irisL.x");
  await page.mouse.move(vp.width - 12, vp.height / 2, { steps: 24 });
  await page.waitForTimeout(1100);
  const rightHead = await valueOf(page, "head.rotation");
  const rightIris = await valueOf(page, "irisL.x");
  expect(leftHead).toBeLessThan(0);
  expect(rightHead).toBeGreaterThan(0);
  expect(rightHead - leftHead).toBeGreaterThanOrEqual(10);
  expect(rightIris - leftIris).toBeGreaterThanOrEqual(8);
  expect(problems).toEqual([]);
});

test("every mood button reaches its state and returns to idle; state screenshots", async ({ page }) => {
  const problems = await openBaby(page);
  const stage = page.locator("#baby-canvas");
  await stage.screenshot({ path: `${OUT}/state-idle.png` });

  const pressMood = async (trigger: string, state: string, screenshotAtMs = 500) => {
    await page.click(`button[data-fire="${trigger}"]`);
    await expect.poll(() => moodOf(page), { timeout: 4_000 }).toBe(state);
    await expect(page.locator(`button[data-fire="${trigger}"]`)).toHaveAttribute("aria-pressed", "true");
    await page.waitForTimeout(screenshotAtMs);
    await stage.screenshot({ path: `${OUT}/state-${state}.png` });
  };
  const returnsToIdle = async (timeout = 7_000) => {
    await expect.poll(() => moodOf(page), { timeout }).toBe("idle");
  };

  await pressMood("love", "love"); await returnsToIdle();
  await pressMood("no", "no", 350); await returnsToIdle();
  await pressMood("flail", "flail"); await returnsToIdle();
  await pressMood("laugh", "laugh"); await returnsToIdle();
  await pressMood("surprise", "surprise", 300); await returnsToIdle();
  // cry is designed to last ~7s; calm is its designed immediate exit.
  await pressMood("cry", "cry", 700);
  await page.click('button[data-fire="calm"]');
  await returnsToIdle(4_000);
  await expect(page.locator('button[data-fire="calm"]')).toHaveAttribute("aria-pressed", "true");

  // sleepy has no button (it arrives via pointer idleness); force it only
  // for the contact-sheet screenshot, through the test-facing instance.
  await page.evaluate(() => (window as WispWindow).__wisp?.player.instance.forceState("mood", "sleepy"));
  await page.waitForTimeout(900);
  await stage.screenshot({ path: `${OUT}/state-sleepy.png` });
  await page.evaluate(() => (window as WispWindow).__wisp?.player.instance.forceState("mood", "idle"));

  expect(problems).toEqual([]);
});

test("keyboard shortcuts and pause/play", async ({ page }) => {
  await openBaby(page);
  await page.keyboard.press("2"); // love
  await expect.poll(() => moodOf(page), { timeout: 4_000 }).toBe("love");
  await page.keyboard.press("7"); // calm
  await expect.poll(() => moodOf(page), { timeout: 4_000 }).toBe("idle");
  await page.click("#pause");
  await expect(page.locator("#pause")).toHaveText("Play");
  await page.click("#pause");
  await expect(page.locator("#pause")).toHaveText("Pause");
});

test("average advance + draw under 4 ms (measured in page)", async ({ page }) => {
  await openBaby(page);
  const avgMs = await page.evaluate(() => {
    const w = (window as WispWindow).__wisp!;
    w.player.pause();
    const frames = 120;
    const t0 = performance.now();
    for (let i = 0; i < frames; i++) {
      w.player.instance.advance(1 / 60);
      w.player.resize(); // paused resize() redraws: advance(0) + full draw
    }
    const avg = (performance.now() - t0) / frames;
    w.player.play();
    return avg;
  });
  expect(avgMs).toBeLessThan(4);
});

test("leave semantics (window mode): doc mouseleave and blur leave, touch up does not", async ({ page }) => {
  await openBaby(page);
  // Spy on the instance methods the player calls (late-bound through the object).
  await page.evaluate(() => {
    const w = (window as WispWindow).__wisp!;
    const inst = w.player.instance as unknown as Record<string, unknown>;
    const counts = { leave: 0, up: 0 };
    (window as unknown as Record<string, unknown>)["__leaveCounts"] = counts;
    const origLeave = (inst["pointerLeave"] as () => void).bind(inst);
    const origUp = (inst["pointerUp"] as (x: number, y: number) => void).bind(inst);
    inst["pointerLeave"] = () => { counts.leave++; origLeave(); };
    inst["pointerUp"] = (x: number, y: number) => { counts.up++; origUp(x, y); };
  });
  const counts = () => page.evaluate(() => (window as unknown as Record<string, { leave: number; up: number }>)["__leaveCounts"]!);

  // Touch end: pointerup with pointerType touch must NOT be a leave.
  await page.evaluate(() => {
    window.dispatchEvent(new PointerEvent("pointerdown", { pointerType: "touch", clientX: 100, clientY: 100, bubbles: true }));
    window.dispatchEvent(new PointerEvent("pointerup", { pointerType: "touch", clientX: 100, clientY: 100, bubbles: true }));
    // browsers follow a touch up with pointerleave; dispatch it too and
    // require the player (window mode) not to treat it as a leave either
    window.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "touch", clientX: 100, clientY: 100, bubbles: true }));
  });
  await page.waitForTimeout(150);
  expect(await counts()).toMatchObject({ leave: 0, up: 1 });

  // Pointer leaves the page: mouseleave on the document element.
  await page.evaluate(() => document.documentElement.dispatchEvent(new MouseEvent("mouseleave", { bubbles: false })));
  await expect.poll(async () => (await counts()).leave).toBe(1);

  // Window loses focus.
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect.poll(async () => (await counts()).leave).toBe(2);
});

test("leave semantics (canvas mode): canvas pointerleave, touch ignored (hello gallery)", async ({ page }) => {
  await page.goto("/examples/hello/index.html");
  await page.waitForFunction(() => !!(window as unknown as Record<string, unknown>)["__wisp"], null, { timeout: 20_000 });
  const r = await page.evaluate(() => {
    const g = (window as unknown as { __wisp: { players: Record<string, { instance: Record<string, unknown> }> } }).__wisp;
    const inst = g.players["ball"]!.instance;
    let leave = 0;
    const orig = (inst["pointerLeave"] as () => void).bind(inst);
    inst["pointerLeave"] = () => { leave++; orig(); };
    const canvas = document.getElementById("ball")!;
    canvas.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "touch", bubbles: true }));
    const afterTouch = leave;
    canvas.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse", bubbles: true }));
    return { afterTouch, afterMouse: leave };
  });
  expect(r.afterTouch).toBe(0);
  expect(r.afterMouse).toBe(1);
});

test("first cry shows the hint once, then never again", async ({ page }) => {
  await openBaby(page);
  // Moving rapidly between the buttons can also fire the baby's shake gesture.
  await page.keyboard.press("1");
  await expect.poll(() => moodOf(page), { timeout: 4_000 }).toBe("cry");
  await expect(page.locator("#hint")).toBeVisible();
  await expect(page.locator("#hint")).toContainText("missed you");
  await page.keyboard.press("7");
  await expect.poll(() => moodOf(page), { timeout: 4_000 }).toBe("idle");
  await expect(page.locator("#hint")).toBeHidden();
  await page.keyboard.press("1");
  await expect.poll(() => moodOf(page), { timeout: 4_000 }).toBe("cry");
  await expect(page.locator("#hint")).toBeHidden();
});

test("broken document shows friendly error with diagnostics", async ({ page }) => {
  const problems: string[] = [];
  page.on("pageerror", (err) => problems.push(err.message));
  await page.goto("/examples/baby/index.html?doc=data:text/plain,%7Bnot-json");
  await expect(page.locator("#error")).toBeVisible();
  await expect(page.locator("#error-message")).not.toBeEmpty();
  expect(problems).toEqual([]);
});
