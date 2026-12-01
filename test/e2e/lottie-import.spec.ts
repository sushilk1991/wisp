import { expect, test } from "@playwright/test";
import type { WispInstance } from "../../src/core/types.ts";

test("Two Hearts keeps its imported motion across hover and press", async ({ page }) => {
  test.skip(process.env.WISP_E2E_SITE === "1", "runs against the source example served by Vite");
  await page.goto("/examples/lottie/index.html");
  const stage = page.locator("wisp-player");
  const sample = () => stage.evaluate((element) => {
    const instance = (element as HTMLElement & { instance?: WispInstance }).instance;
    return { states: instance?.states(), scale: instance?.value("reaction.scaleX"), x: instance?.value("heart_1.x") };
  });
  await expect.poll(async () => (await sample()).states).toEqual({ main: "playback", reaction: "rest" });
  await stage.hover({ position: { x: 250, y: 170 } });
  await expect.poll(async () => (await sample()).states?.reaction).toBe("hover");
  await expect.poll(async () => Number((await sample()).scale)).toBeGreaterThan(1.08);
  await page.mouse.down();
  await expect.poll(async () => Number((await sample()).scale)).toBeLessThan(0.91);
  const x = Number((await sample()).x);
  await expect.poll(async () => Math.abs(Number((await sample()).x) - x)).toBeGreaterThan(3);
  expect((await sample()).states).toEqual({ main: "playback", reaction: "pressed" });
  await page.mouse.up();
  await expect.poll(async () => (await sample()).states?.reaction).toBe("hover");
  await page.mouse.move(5, 5);
  await expect.poll(async () => (await sample()).states?.reaction).toBe("rest");
});
