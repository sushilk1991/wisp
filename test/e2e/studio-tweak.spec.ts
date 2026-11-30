import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, readFileSync } from "node:fs";
import { parse } from "../../src/core/index.ts";

/**
 * Studio editing: a person who is not going to write JSON opens a document,
 * changes a colour, a number or a line of text, sees it move, and takes the
 * result away. Runs against the Vite dev server (the default Playwright config),
 * so the 1.2 s live-reload poll is active the whole time: edits must survive it.
 */
test.beforeEach(() => {
  test.skip(process.env.WISP_E2E_SITE === "1", "dev-server spec");
});

const OUT = "studio/out";
mkdirSync(OUT, { recursive: true });

const STARS = "examples/cookbook/rating-stars.wisp.json";
const COUNTER = "examples/cookbook/counter.wisp.json";
const BABY = "examples/baby/baby.wisp.json";
const RECAP = "examples/recap/recap.wisp.json";
const STARS_TEXT = readFileSync(STARS, "utf8");

interface StudioHooks {
  instance: {
    value(p: string): unknown;
    getInput(n: string): unknown;
    states(): Record<string, string>;
  } | null;
  selectNode?: (id: string) => void;
  editedText?: () => string;
  baseText?: () => string;
  agentNote?: () => string;
  editCount?: () => number;
}
type W = Window & { __studio?: StudioHooks };

function watchConsole(page: Page): string[] {
  const problems: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() !== "error" && msg.type() !== "warning") return;
    if (msg.text().includes("willReadFrequently")) return; // this spec's own canvas readback
    problems.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on("pageerror", (err) => problems.push(`pageerror: ${err.message}`));
  return problems;
}

async function openStudio(page: Page, doc: string, theme: "dark" | "light" = "dark"): Promise<void> {
  await page.goto(`/studio/?doc=${encodeURIComponent(doc)}&theme=${theme}`);
  await page.waitForFunction(() => !!(window as W).__studio?.instance, null, { timeout: 30_000 });
  // Pause so pixel comparisons are about the edit, not the animation.
  const play = page.locator("#btn-play");
  if ((await play.textContent())?.trim() === "Pause") await play.click();
}

const editCount = (page: Page) => page.evaluate(() => (window as W).__studio?.editCount?.() ?? -1);
const editedText = (page: Page) => page.evaluate(() => (window as W).__studio?.editedText?.() ?? "");
const value = (page: Page, path: string) => page.evaluate((p) => (window as W).__studio?.instance?.value(p), path);
const selectNode = (page: Page, id: string) => page.evaluate((n) => (window as W).__studio?.selectNode?.(n), id);

/** Pixels on the stage canvas within `tol` of an RGB colour. */
function countColor(page: Page, rgb: [number, number, number], tol = 8): Promise<number> {
  return page.evaluate(
    ([r, g, b, t]) => {
      const c = document.getElementById("stage-canvas") as HTMLCanvasElement;
      const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (Math.abs(d[i]! - r) <= t && Math.abs(d[i + 1]! - g) <= t && Math.abs(d[i + 2]! - b) <= t) n++;
      }
      return n;
    },
    [...rgb, tol] as [number, number, number, number],
  );
}

async function setField(page: Page, key: string, text: string, selector = "input.ed-input, textarea.ed-input"): Promise<void> {
  const field = page.locator(`[data-edit-key="${key}"]`).locator(selector).first();
  await field.fill(text);
  await field.press("Enter");
}

async function openTweaks(page: Page): Promise<void> {
  await page.locator("#tab-tweaks").click();
  await expect(page.locator("#panel-tweaks")).toBeVisible();
}

/** Every JSON path where two values differ (objects by key, arrays by index). */
function diffPaths(a: unknown, b: unknown, path = ""): string[] {
  if (a === b) return [];
  if (a && b && typeof a === "object" && typeof b === "object" && Array.isArray(a) === Array.isArray(b)) {
    const keys = new Set([...Object.keys(a as object), ...Object.keys(b as object)]);
    return [...keys].flatMap((k) => diffPaths((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}/${k}`));
  }
  return [path];
}

/** Lines of `b` that are new or changed relative to `a` (enough for in-place edits and single-line inserts). */
function changedLines(a: string[], b: string[]): string[] {
  const out: string[] = [];
  let i = 0;
  let j = 0;
  while (j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
    } else if (a[i] === b[j + 1]) {
      out.push(b[j]!);
      j++;
    } else {
      out.push(b[j]!);
      i++;
      j++;
    }
  }
  return out;
}

test("a palette colour edit repaints the canvas and survives the live-reload poll", async ({ page }) => {
  const problems = watchConsole(page);
  await openStudio(page, STARS);
  expect(await countColor(page, [255, 0, 255])).toBe(0);

  await openTweaks(page);
  await setField(page, "palette:card", "#ff00ff");
  await expect.poll(() => countColor(page, [255, 0, 255]), { timeout: 5_000 }).toBeGreaterThan(2_000);
  await expect(page.locator("#edit-pill")).toHaveText(/Edited · 1 change\s*$/);

  // Three poll cycles: the file on disk is unchanged, so the edit must stay.
  await page.waitForTimeout(3_800);
  expect(await editCount(page)).toBe(1);
  expect(await countColor(page, [255, 0, 255])).toBeGreaterThan(2_000);
  await expect(page.locator("#choice-modal")).toBeHidden();
  expect(problems).toEqual([]);
});

test("the flagship baby document takes a colour edit on one of its nodes", async ({ page }) => {
  const problems = watchConsole(page);
  await openStudio(page, BABY);
  await selectNode(page, "eyeWhiteL_ellipse76");
  expect(await countColor(page, [0, 255, 0], 4)).toBe(0);
  await setField(page, "node:eyeWhiteL_ellipse76:fill", "#00ff00");
  await expect.poll(() => countColor(page, [0, 255, 0], 4), { timeout: 5_000 }).toBeGreaterThan(300);
  expect(await editCount(page)).toBe(1);
  const note = await page.evaluate(() => (window as W).__studio?.agentNote?.() ?? "");
  expect(note).toContain('- set node "eyeWhiteL_ellipse76" fill to #00ff00 (was #fffdf9)');
  expect(problems).toEqual([]);
});

test("a string input's default text is a tweak, and the running document shows it", async ({ page }) => {
  await openStudio(page, RECAP);
  await openTweaks(page);
  await expect(page.locator('[data-edit-key="doc:input:name"] input')).toHaveValue("Maya");
  await setField(page, "doc:input:name", "Ada");
  await expect.poll(() => page.evaluate(() => (window as W).__studio?.instance?.getInput("name"))).toBe("Ada");
  const note = await page.evaluate(() => (window as W).__studio?.agentNote?.() ?? "");
  expect(note).toContain('- set input "name" default to "Ada" (was "Maya")');
});

test("a text node's content and size are editable and the resolved text follows", async ({ page }) => {
  const problems = watchConsole(page);
  await openStudio(page, COUNTER);
  await selectNode(page, "readout");
  const row = page.locator('[data-edit-key="node:readout:text"]');
  await expect(row.locator("textarea")).toHaveValue("${value:0}");
  await setField(page, "node:readout:text", "${value:0}+1");
  await expect(page.locator(".insp-text-box.is-live")).toHaveText("0+1");
  expect(await value(page, "readout.text")).toBe("0+1");

  await setField(page, "node:readout:size", "60");
  await expect.poll(() => value(page, "readout.size")).toBe(60);
  expect(await editCount(page)).toBe(2);
  expect(problems).toEqual([]);
});

test("dragging a number's label scrubs it live and commits one undo step", async ({ page }) => {
  await openStudio(page, STARS);
  await selectNode(page, "card");
  const label = page.locator('[data-edit-key="node:card:radius"] .ed-label');
  await expect(label).toHaveClass(/is-scrub/);
  expect(await value(page, "card.radius")).toBe(22);

  const box = (await label.boundingBox())!;
  await page.mouse.move(box.x + 10, box.y + box.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(box.x + 10 - i * 3, box.y + box.height / 2);
  // Mid-drag the stage already shows the scrubbed value (radius step 0.5 per px → 22 − 15).
  await expect.poll(() => value(page, "card.radius")).toBe(7);
  expect(await editCount(page)).toBe(0);
  await page.mouse.up();

  await expect.poll(() => editCount(page)).toBe(1);
  expect(JSON.parse(await editedText(page)).nodes[0].radius).toBe(7);
  await expect(page.locator('[data-edit-key="node:card:radius"] input')).toHaveValue("7");

  await page.locator("#btn-undo").click();
  await expect.poll(() => value(page, "card.radius")).toBe(22);
  expect(await editCount(page)).toBe(0);
});

test("a property driven by a clip is read-only and names what drives it", async ({ page }) => {
  await openStudio(page, STARS);
  await selectNode(page, "s1/body");
  const fill = page.locator('[data-edit-key="node:s1/body:fill"]');
  await expect(fill).toHaveClass(/is-driven/);
  await expect(fill.locator("input")).toHaveCount(0);
  await expect(fill.locator(".driver-chip")).toHaveText(["clip lit"]);
  // Its stroke width is not driven, so it stays editable.
  await expect(page.locator('[data-edit-key="node:s1/body:stroke.width"] input')).toBeEditable();
});

test("an edit that makes the document invalid is refused with the engine's message", async ({ page }) => {
  const problems = watchConsole(page);
  await openStudio(page, STARS);
  await openTweaks(page);
  const key = "comp:star:clip:pop";
  await setField(page, key, "0");
  const err = page.locator(`[data-edit-key="${key}"] .ed-error`);
  await expect(err).toBeVisible();
  await expect(err).toContainText("E103");
  await expect(err).toContainText("must be > 0");
  await expect(page.locator(`[data-edit-key="${key}"] input`)).toHaveAttribute("aria-invalid", "true");

  // Shorter than its keyframes: also refused, with the keyframe the engine names.
  await setField(page, key, "0.1");
  await expect(err).toContainText("E131");

  // Nothing changed: same text, still on stage, no pill.
  expect(await editCount(page)).toBe(0);
  expect(await editedText(page)).toBe(STARS_TEXT);
  await expect(page.locator("#edit-pill")).toBeHidden();
  await expect(page.locator("#stage-state")).toBeHidden();
  expect(await countColor(page, [0x18, 0x1d, 0x2a], 3)).toBeGreaterThan(2_000);

  // Escape restores the field to the document's value.
  await page.locator(`[data-edit-key="${key}"] input`).press("Escape");
  await expect(err).toBeHidden();
  expect(problems).toEqual([]);
});

test("undo and redo step through every edit; Revert all returns to the opened file", async ({ page }) => {
  await openStudio(page, STARS);
  await openTweaks(page);
  await setField(page, "palette:gold", "#ff00ff");
  await setField(page, "doc:input:rating", "1");
  await setField(page, "comp:star:clip:pop", "0.4");
  await expect.poll(() => editCount(page)).toBe(3);
  // An edited input default is applied to the running document too.
  expect(await page.evaluate(() => (window as W).__studio?.instance?.getInput("rating"))).toBe(1);

  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Control+z");
  await expect.poll(() => editCount(page)).toBe(2);
  expect(JSON.parse(await editedText(page)).components.star.clips.pop.duration).toBe(0.32);
  await page.keyboard.press("Control+z");
  await expect.poll(() => editCount(page)).toBe(1);
  await page.keyboard.press("Control+Shift+z");
  await expect.poll(() => editCount(page)).toBe(2);
  await page.keyboard.press("Control+Shift+z");
  await expect.poll(() => editCount(page)).toBe(3);
  await expect(page.locator("#edit-pill")).toHaveText(/Edited · 3 changes\s*$/);

  await page.locator("#btn-revert").click();
  await expect.poll(() => editCount(page)).toBe(0);
  expect(await editedText(page)).toBe(STARS_TEXT);
  await page.keyboard.press("Control+z");
  await expect.poll(() => editCount(page)).toBe(3);
});

test("download is valid JSON the engine accepts and differs from the source only where edited", async ({ page }) => {
  await openStudio(page, STARS);
  await openTweaks(page);
  await setField(page, "palette:gold", "#ff8fa3");
  await setField(page, "doc:input:rating", "4");
  await selectNode(page, "card");
  await setField(page, "node:card:opacity", "0.9"); // absent in the source: inserted
  await expect.poll(() => editCount(page)).toBe(3);

  await page.locator("#btn-export").click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.locator("#mi-download").click()]);
  expect(download.suggestedFilename()).toBe("rating-stars.wisp.json");
  const text = readFileSync((await download.path())!, "utf8");

  const parsed = parse(text);
  expect(parsed.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  expect(diffPaths(JSON.parse(STARS_TEXT), JSON.parse(text)).sort()).toEqual(
    ["/machine/inputs/rating/default", "/nodes/0/opacity", "/palette/gold"].sort(),
  );
  // Formatting kept: only the edited lines differ, plus the comma the inserted key needs.
  const a = STARS_TEXT.split("\n");
  const b = text.split("\n");
  expect(b.length).toBe(a.length + 1); // the inserted "opacity" key gets its own line
  expect(changedLines(a, b).map((l) => l.trim())).toEqual(['"gold": "#ff8fa3",', "},", '"opacity": 0.9', '"default": 4,']);
});

test("the agent note lists every edit with exact ids and values; Copy puts it on the clipboard", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openStudio(page, STARS);
  await openTweaks(page);
  await setField(page, "palette:gold", "#ff8fa3");
  await setField(page, "comp:star:clip:pop", "0.4");
  await setField(page, "comp:star:tr:2:0", "0.3");
  await selectNode(page, "s2/body");
  await setField(page, "node:s2/body:stroke.width", "3");
  await expect.poll(() => editCount(page)).toBe(4);

  const note = await page.evaluate(() => (window as W).__studio?.agentNote?.() ?? "");
  expect(note).toContain("In rating-stars.wisp.json, make these 4 changes");
  expect(note).toContain("- set palette.gold to #ff8fa3 (was #ffc947)");
  expect(note).toContain('- set component "star" clip "pop" duration to 0.4 s (was 0.32 s)');
  expect(note).toContain('- set component "star" layer "hover" transition #0 (idle → over) duration to 0.3 s (was 0.12 s)');
  expect(note).toContain('- set component "star" node "body" stroke.width to 3 (was 1.6)');

  await page.locator("#btn-export").click();
  await page.locator("#mi-copy-note").click();
  await expect(page.locator("#toast")).toHaveText(/Copied the note/);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(note);
});

test("a component edit changes every instance of it", async ({ page }) => {
  await openStudio(page, STARS);
  await selectNode(page, "s3/body");
  await expect(page.locator(".ed-banner")).toHaveText(/Edits change all 5 instances/);
  for (const s of ["s1", "s2", "s3", "s4", "s5"]) expect(await value(page, `${s}/body.stroke.width`)).toBe(1.6);
  await setField(page, "node:s3/body:stroke.width", "4");
  await expect.poll(() => value(page, "s5/body.stroke.width")).toBe(4);
  for (const s of ["s1", "s2", "s3", "s4", "s5"]) expect(await value(page, `${s}/body.stroke.width`)).toBe(4);
  // One place in the file changed, not five.
  expect(diffPaths(JSON.parse(STARS_TEXT), JSON.parse(await editedText(page)))).toEqual([
    "/components/star/nodes/1/children/0/stroke/width",
  ]);
});

test("a change on disk with unsaved edits asks first, with both choices spelled out", async ({ page }) => {
  let disk: string | null = null;
  await page.route(/rating-stars\.wisp\.json/, (route) =>
    disk === null ? route.continue() : route.fulfill({ body: disk, contentType: "application/json" }),
  );
  await openStudio(page, STARS);
  await openTweaks(page);
  await setField(page, "palette:card", "#ff00ff");
  await expect.poll(() => editCount(page)).toBe(1);

  disk = STARS_TEXT.replace('"card": "#181d2a"', '"card": "#00ff00"');
  const modal = page.locator("#choice-modal");
  await expect(modal).toBeVisible({ timeout: 5_000 });
  await expect(modal).toContainText("The file changed on disk");
  await expect(modal.locator(".choice-option")).toHaveCount(2);
  await expect(modal.locator(".choice-option").nth(0)).toContainText("Keep my 1 change");
  await expect(modal.locator(".choice-option").nth(1)).toContainText("Load the version on disk");
  await page.screenshot({ animations: "disabled", path: `${OUT}/21-disk-conflict-dark.png` });

  await modal.locator(".choice-option").nth(0).click();
  await expect(modal).toBeHidden();
  expect(await editCount(page)).toBe(1);
  expect(await countColor(page, [255, 0, 255])).toBeGreaterThan(2_000);
  // The same disk version does not ask again.
  await page.waitForTimeout(2_600);
  await expect(modal).toBeHidden();

  // A newer disk version asks again; this time take the disk version.
  disk = STARS_TEXT.replace('"card": "#181d2a"', '"card": "#00ff01"');
  await expect(modal).toBeVisible({ timeout: 5_000 });
  await modal.locator(".choice-option").nth(1).click();
  await expect.poll(() => editCount(page)).toBe(0);
  await expect.poll(() => countColor(page, [0, 255, 1], 2)).toBeGreaterThan(2_000);
  expect(await page.evaluate(() => (window as W).__studio?.baseText?.())).toBe(disk);
});

test("a palette colour says who shares it, and 'Own colour' detaches one node only", async ({ page }) => {
  const LAMP = "examples/cookbook/toggle-lamp.wisp.json";
  const lampText = readFileSync(LAMP, "utf8");
  await openStudio(page, STARS);
  await selectNode(page, "card");
  await expect(page.locator('[data-edit-key="node:card:fill"] .ed-note')).toHaveText("palette.card — used only here");

  await openStudio(page, LAMP);
  await selectNode(page, "base");
  const row = page.locator('[data-edit-key="node:base:fill"]');
  await expect(row.locator(".ed-note")).toHaveText("palette.metal — shared by 2 nodes; editing it changes all of them");
  const metal = JSON.parse(lampText).palette.metal as string;

  await row.getByRole("button", { name: "Own colour" }).click();
  await expect.poll(() => editCount(page)).toBe(1);
  // Now a plain colour on this node: no palette note, no action.
  await expect(row.locator(".ed-action")).toHaveCount(0);
  await expect(row.locator(".ed-hex")).toHaveValue(metal);
  await setField(page, "node:base:fill", "#ff00ff");
  await expect.poll(async () => (await editedText(page)).includes('"#ff00ff"')).toBe(true);

  // One place changed: base's own fill. The palette entry, and so "stem", keep the shared colour.
  const edited = JSON.parse(await editedText(page));
  expect(edited.palette.metal).toBe(metal);
  const paths = diffPaths(JSON.parse(lampText), edited);
  expect(paths).toHaveLength(1);
  expect(paths[0]).toMatch(/\/fill$/);
  expect(await editCount(page)).toBe(1);
  const note = await page.evaluate(() => (window as W).__studio?.agentNote?.() ?? "");
  expect(note).toContain('- set node "base" fill to #ff00ff (was $metal)');
});

test("a clip duration field shows the shortest value the engine accepts, and stepping stops there", async ({ page }) => {
  await openStudio(page, STARS);
  await openTweaks(page);
  const row = page.locator('[data-edit-key="comp:star:clip:pop"]');
  await expect(row.locator(".ed-note")).toHaveText("shortest allowed: 0.32 s (the last wrap.scale keyframe)");
  const input = row.locator("input");
  await expect(input).toHaveValue("0.32");
  await input.press("ArrowDown");
  await expect(input).toHaveValue("0.32");
  await expect(row.locator(".ed-error")).toBeHidden();
  expect(await editCount(page)).toBe(0);
  await input.press("ArrowUp");
  await expect.poll(() => editCount(page)).toBe(1);
  expect(JSON.parse(await editedText(page)).components.star.clips.pop.duration).toBe(0.33);
});

test("saving the edited text over the file counts as saved, without a prompt", async ({ page }) => {
  let disk: string | null = null;
  await page.route(/rating-stars\.wisp\.json/, (route) =>
    disk === null ? route.continue() : route.fulfill({ body: disk, contentType: "application/json" }),
  );
  await openStudio(page, STARS);
  await openTweaks(page);
  await setField(page, "palette:card", "#ff00ff");
  await expect.poll(() => editCount(page)).toBe(1);
  disk = await editedText(page);
  await expect.poll(() => editCount(page), { timeout: 5_000 }).toBe(0);
  await expect(page.locator("#choice-modal")).toBeHidden();
  expect(await countColor(page, [255, 0, 255])).toBeGreaterThan(2_000);
});

test("screenshots: editable inspector and Tweaks in both themes", async ({ page }) => {
  // Leaving an edited document asks "leave site?"; accept it between shots.
  page.on("dialog", (d) => void d.accept());
  for (const theme of ["dark", "light"] as const) {
    await openStudio(page, STARS, theme);
    await selectNode(page, "s2/body");
    await setField(page, "node:s2/body:stroke.width", "2.4");
    await expect.poll(() => editCount(page)).toBe(1);
    await page.screenshot({ animations: "disabled", path: `${OUT}/17-edit-inspector-component-${theme}.png` });

    await selectNode(page, "card");
    await setField(page, "node:card:radius", "-4");
    await expect(page.locator('[data-edit-key="node:card:radius"] .ed-error')).toBeVisible();
    await page.screenshot({ animations: "disabled", path: `${OUT}/18-edit-inspector-refused-${theme}.png` });
    await page.locator('[data-edit-key="node:card:radius"] input').press("Escape");

    await openTweaks(page);
    await setField(page, "palette:gold", "#ff8fa3");
    await expect.poll(() => editCount(page)).toBe(2);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.screenshot({ animations: "disabled", path: `${OUT}/22-tweaks-${theme}.png` });
    await page.locator("#btn-export").click();
    await page.screenshot({ animations: "disabled", path: `${OUT}/19-tweaks-export-${theme}.png` });
    await page.keyboard.press("Escape");

    await openStudio(page, COUNTER, theme);
    await selectNode(page, "readout");
    await setField(page, "node:readout:text", "Hi ${value:0}");
    await page.screenshot({ animations: "disabled", path: `${OUT}/20-edit-text-${theme}.png` });
  }
});
