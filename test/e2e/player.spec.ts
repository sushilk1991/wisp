import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { load as loadPlayer } from "../../src/player/index.ts";
import { parse } from "../../src/core/index.ts";
import { buildStandaloneHtml } from "../../src/cli/export.ts";

test("custom element removed during load leaves no live player (review #2)", async ({ page }) => {
  const docText = readFileSync(join(process.cwd(), "examples/hello/ball.wisp.json"), "utf8");
  let release: (() => void) | undefined;
  const held = new Promise<void>((r) => { release = r; });
  await page.route("**/slow.wisp.json", async (route) => {
    await held;
    await route.fulfill({ contentType: "application/json", body: docText });
  });
  await page.goto("/examples/hello/index.html");
  const result = await page.evaluate(async () => {
    // Browser-side module URL (vite serves it); keep TS from resolving it locally.
    await (new Function("u", "return import(u)") as (u: string) => Promise<unknown>)("/src/player/index.ts");
    const el = document.createElement("wisp-player") as HTMLElement & { player: unknown };
    el.setAttribute("src", "/slow.wisp.json");
    let ready = 0;
    el.addEventListener("wisp-ready", () => { ready++; });
    document.body.append(el);
    el.remove(); // disconnect before the fetch resolves
    (window as unknown as Record<string, unknown>)["__el"] = el;
    (window as unknown as Record<string, () => number>)["__ready"] = () => ready;
    return true;
  });
  expect(result).toBe(true);
  release!();
  await page.waitForTimeout(1500);
  const after = await page.evaluate(() => {
    const el = (window as unknown as Record<string, { player: unknown; isConnected: boolean }>)["__el"]!;
    const ready = (window as unknown as Record<string, () => number>)["__ready"]!();
    return { player: el.player ?? null, ready, connected: el.isConnected };
  });
  expect(after.connected).toBe(false);
  expect(after.player).toBeNull();
  expect(after.ready).toBe(0);

  // and a fresh element that stays connected still loads normally
  await page.evaluate(async () => {
    const el2 = document.createElement("wisp-player");
    el2.setAttribute("src", "/examples/hello/ball.wisp.json");
    document.body.append(el2);
    (window as unknown as Record<string, unknown>)["__el2"] = el2;
  });
  await expect.poll(() => page.evaluate(() => {
    const el2 = (window as unknown as Record<string, { player?: { playing: boolean } }>)["__el2"];
    return !!el2?.player;
  }), { timeout: 10_000 }).toBe(true);
});

test("pointercancel clears a press in window and canvas modes without a click or leave", async ({ page }) => {
  await page.goto("/examples/hello/index.html");
  const results = await page.evaluate(async () => {
    const moduleUrl = "/src/player/index.ts";
    const { load } = await import(/* @vite-ignore */ moduleUrl) as { load: typeof loadPlayer };
    const results = [];
    for (const pointer of ["window", "canvas"] as const) {
      const canvas = document.createElement("canvas");
      canvas.style.cssText = "position:fixed;top:0;left:0;width:100px;height:100px";
      document.body.append(canvas);
      const player = await load({
        wisp: "0.1", name: "cancel test", artboard: { width: 100, height: 100 },
        nodes: [{ id: "probe", type: "group", children: [] }],
        bindings: [
          { target: "probe.x", expr: "pointer.down", mode: "set" },
          { target: "probe.y", expr: "pointer.present", mode: "set" },
        ],
        machine: {
          layers: [{ name: "main", initial: "idle", states: { idle: {} } }],
          listeners: [
            { on: "click", do: [{ emit: "click" }] },
            { on: "pointerup", do: [{ emit: "up" }] },
            { on: "pointerleave", do: [{ emit: "leave" }] },
          ],
        },
      }, canvas, { pointer, autoplay: false });
      try {
        const instance = player.instance;
        const events: string[] = [];
        instance.on("event", (event) => { if (event.type === "event") events.push(event.name); });
        const dispatch = (type: string, clientX = 50) => canvas.dispatchEvent(new PointerEvent(type, {
          bubbles: true, pointerId: 1, pointerType: "touch", isPrimary: true, clientX, clientY: 50,
        }));
        dispatch("pointerdown");
        instance.advance(1 / 60);
        const down = instance.value("probe.x");
        dispatch("pointercancel", 500);
        dispatch("pointerleave", 500);
        instance.advance(1 / 60);
        const cancelled = { down: instance.value("probe.x"), present: instance.value("probe.y"), events: [...events] };
        dispatch("pointerup");
        instance.advance(1 / 60);
        const staleUp = [...events];
        dispatch("pointerdown");
        dispatch("pointerup");
        instance.advance(1 / 60);
        results.push({ pointer, down, cancelled, staleUp, finalEvents: events });
      } finally {
        player.destroy();
        canvas.remove();
      }
    }
    return results;
  });
  for (const result of results) {
    expect(result, result.pointer).toMatchObject({
      down: 1, cancelled: { down: 0, present: 1, events: [] }, staleUp: ["up"], finalEvents: ["up", "up", "click"],
    });
  }
});

test("built IIFE player bundle loads mascot-everywhere components, paints cleanly, and switches moods per instance", async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" || msg.type() === "warning") problems.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on("pageerror", (err) => problems.push(`pageerror: ${err.message}`));

  const iifeCode = readFileSync(join(process.cwd(), "dist/wisp.player.iife.min.js"), "utf8");
  const mascotJson = readFileSync(join(process.cwd(), "examples/mascot/mascot-everywhere.wisp.json"), "utf8");

  await page.route("**/built-player-harness.html", async (route) => {
    await route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html><body style="margin:0"><canvas id="c" style="width:960px;height:540px;display:block"></canvas></body></html>`,
    });
  });
  await page.route("**/wisp.player.iife.min.js", async (route) => {
    await route.fulfill({ contentType: "application/javascript", body: iifeCode });
  });
  await page.route("**/mascot-everywhere.wisp.json", async (route) => {
    await route.fulfill({ contentType: "application/json", body: mascotJson });
  });

  await page.goto("/built-player-harness.html");
  await page.addScriptTag({ url: "/wisp.player.iife.min.js" });

  const result = await page.evaluate(async () => {
    const Wisp = (window as unknown as { Wisp: { load: typeof loadPlayer } }).Wisp;
    const canvas = document.getElementById("c") as HTMLCanvasElement;
    const player = await Wisp.load("/mascot-everywhere.wisp.json", canvas, { autoplay: false, pointer: "none" });
    try {
      const inst = player.instance;
      // Switch all four instances to distinct moods: sulk (4), wave (1), think (2), sleep (5)
      player.set("welcomeMood", 4);
      player.set("loadingMood", 1);
      player.set("successMood", 2);
      player.set("offlineMood", 5);
      for (let i = 0; i < 40; i++) inst.advance(1 / 60);
      player.resize();

      const ctx = canvas.getContext("2d")!;
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const colors = new Set<number>();
      for (let i = 0; i < data.length; i += 4 * 97) {
        colors.add((data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!);
        if (colors.size >= 8) break;
      }

      const drawnIds = new Set(
        inst.displayList().ops.filter((op) => op.op === "path").map((op) => (op as { id: string }).id),
      );
      return {
        colorCount: colors.size,
        welcomeSulk: drawnIds.has("welcomeMascot/cloudBody") && !drawnIds.has("welcomeMascot/waveStarBig"),
        loadingWave: drawnIds.has("loadingMascot/waveStarBig") && !drawnIds.has("loadingMascot/thinkBubble"),
        successThink: drawnIds.has("successMascot/thinkBubble"),
        offlineSleep: drawnIds.has("offlineMascot/eyeSleepL") && !drawnIds.has("offlineMascot/cloudBody"),
      };
    } finally {
      player.destroy();
    }
  });

  expect(result.colorCount).toBeGreaterThanOrEqual(4);
  expect(result).toMatchObject({
    welcomeSulk: true,
    loadingWave: true,
    successThink: true,
    offlineSleep: true,
  });
  expect(problems).toEqual([]);
});

test("exported standalone HTML loads mascot-everywhere components, paints cleanly, and switches moods per instance", async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" || msg.type() === "warning") problems.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on("pageerror", (err) => problems.push(`pageerror: ${err.message}`));

  const mascotText = readFileSync(join(process.cwd(), "examples/mascot/mascot-everywhere.wisp.json"), "utf8");
  const parsed = parse(mascotText);
  expect(parsed.doc).toBeDefined();
  const html = buildStandaloneHtml(parsed.doc!);

  await page.route("**/exported-mascot-everywhere.html", async (route) => {
    await route.fulfill({ contentType: "text/html", body: html });
  });

  await page.goto("/exported-mascot-everywhere.html");
  await page.waitForFunction(() => !!(window as unknown as { __wisp?: { player?: unknown } }).__wisp?.player, null, {
    timeout: 15_000,
  });

  const result = await page.evaluate(() => {
    const { player, instance } = (window as unknown as {
      __wisp: { player: Awaited<ReturnType<typeof loadPlayer>>; instance: Awaited<ReturnType<typeof loadPlayer>>["instance"] };
    }).__wisp;
    player.pause();
    player.set("welcomeMood", 4);
    player.set("loadingMood", 1);
    player.set("successMood", 2);
    player.set("offlineMood", 5);
    for (let i = 0; i < 40; i++) instance.advance(1 / 60);
    player.resize();

    const canvas = document.getElementById("wisp-canvas") as HTMLCanvasElement;
    const ctx = canvas.getContext("2d")!;
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const colors = new Set<number>();
    for (let i = 0; i < data.length; i += 4 * 97) {
      colors.add((data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!);
      if (colors.size >= 8) break;
    }

    const drawnIds = new Set(
      instance.displayList().ops.filter((op) => op.op === "path").map((op) => (op as { id: string }).id),
    );
    return {
      colorCount: colors.size,
      welcomeSulk: drawnIds.has("welcomeMascot/cloudBody") && !drawnIds.has("welcomeMascot/waveStarBig"),
      loadingWave: drawnIds.has("loadingMascot/waveStarBig") && !drawnIds.has("loadingMascot/thinkBubble"),
      successThink: drawnIds.has("successMascot/thinkBubble"),
      offlineSleep: drawnIds.has("offlineMascot/eyeSleepL") && !drawnIds.has("offlineMascot/cloudBody"),
    };
  });

  expect(result.colorCount).toBeGreaterThanOrEqual(4);
  expect(result).toMatchObject({
    welcomeSulk: true,
    loadingWave: true,
    successThink: true,
    offlineSleep: true,
  });
  expect(problems).toEqual([]);
});
