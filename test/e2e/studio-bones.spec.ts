import { test, expect } from "@playwright/test";
import { mkdirSync } from "node:fs";

/**
 * Studio and bones (SPEC §22.6): a rigged document opens without complaint, the instance reports its
 * bones, and the Bounds overlay draws them, and a cross on each ik target, over the stage. Runs
 * against the Vite dev server.
 */
test.beforeEach(() => {
  test.skip(process.env.WISP_E2E_SITE === "1", "dev-server spec");
});

const OUT = "studio/out";
mkdirSync(OUT, { recursive: true });

type W = Window & {
  __studio?: { instance: { bones?(): { id: string; from: [number, number]; to: [number, number] }[] } | null };
};

test("Studio draws a rig's bones over the stage", async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && !msg.text().includes("willReadFrequently")) problems.push(msg.text());
  });
  page.on("pageerror", (err) => problems.push(`pageerror: ${err.message}`));

  await page.goto(`/studio/?doc=${encodeURIComponent("examples/bones/bones.wisp.json")}&theme=dark`);
  await page.waitForFunction(() => !!(window as W).__studio?.instance, null, { timeout: 30_000 });

  const bones = await page.evaluate(() => (window as W).__studio!.instance!.bones?.().map((b) => b.id) ?? []);
  expect(bones).toHaveLength(15);
  expect(bones).toContain("armRFore");
  expect(bones).toContain("tail7");

  /** Nearly opaque pixels on the overlay canvas: the bones' kites and joints, not the hairline frame. */
  const inked = () =>
    page.evaluate(() => {
      const c = document.getElementById("overlay-canvas") as HTMLCanvasElement;
      const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i]! > 200) n++;
      return n;
    });
  await expect.poll(inked).toBeGreaterThan(400);
  /** Pixels in the red of an ik target's cross. The two legs reach for their feet, so two solid crosses. */
  const crossRed = () =>
    page.evaluate(() => {
      const c = document.getElementById("overlay-canvas") as HTMLCanvasElement;
      const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i]! > 200 && d[i + 1]! < 110 && d[i + 2]! < 110 && d[i + 3]! > 200) n++;
      return n;
    });
  await expect.poll(crossRed).toBeGreaterThan(20);
  await page.screenshot({ path: `${OUT}/bones-overlay.png` });

  // The overlay button turns them off with the rest of the overlay.
  await page.locator("#btn-overlay").click();
  await expect.poll(inked).toBeLessThan(50);
  expect(problems).toEqual([]);
});
