import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createCanvas, loadImage, type Canvas } from "@napi-rs/canvas";
import { chromium, type Browser } from "@playwright/test";
import { importLottie } from "../../src/cli/import-lottie.ts";
import { renderToCanvas } from "../../src/cli/raster.ts";
import { createInstance, parse } from "../../src/core/index.ts";
import type { Diagnostic, WispDoc } from "../../src/core/types.ts";
import type { Finding } from "../../src/cli/lottie/source.ts";
import { visualFindings } from "./coverage.ts";
import { cache, fixtures, orientationRendererHash, orientationRendererPath, rendererHash, rendererPath, sha256, type Fixture } from "./cache.ts";

const [output = "out/lottie-corpus/latest", ...selectors] = process.argv.slice(2);
const authored = ["painted-parent", "fractional-clock", "sampled-polystar", "group-opacity"].map((id) => {
  const local = `test/lottie/fixtures/${id}.json`;
  return { id, local, name: id, licence: "MIT", sha256: sha256(readFileSync(local)), url: "", coverage: "authored regression" };
});
const selected = selectors.length ? [...fixtures, ...authored].filter((fixture) => selectors.includes(fixture.id)) : fixtures;
if (!selected.length || (selectors.length && selected.length !== selectors.length)) throw new Error("Unknown corpus selector");
const renderer = readFileSync(rendererPath, "utf8");
if (sha256(renderer) !== rendererHash) throw new Error("Reference renderer checksum mismatch");
const thresholds = { foregroundMean: 5, affectedPixels: 20 };
const sampleCount = 8;
const pairTile = 70;
const tile = 180, gap = 10, rowHeight = tile + 23;

type Source = { w: number; h: number; fr: number; ip: number; op: number; layers: { ip?: number; op?: number }[] };
type Frame = { frame: number; seconds: number; foregroundMean: number; affectedPixels: number; canvasMean: number; foreground: number; referenceForeground: number; linearized?: number; frozenParents?: number; roundedColors?: number };
type Result = { id: string; oracle: "light" | "svg"; imported: boolean; supported: boolean; within: boolean; reason: string; warnings: Finding[]; diagnostics: Diagnostic[]; frames: Frame[]; sheet?: string; worst?: Frame; referenceRepeat?: boolean };

function renderAt(document: WispDoc, seconds: number, scale: number): Canvas {
  const player = createInstance(document);
  // Imported playback uses only clip tracks. There is no step-sensitive state to integrate.
  const steps = Math.floor(seconds / 0.25);
  for (let i = 0; i < steps; i++) player.advance(0.25);
  player.advance(seconds - steps * 0.25);
  return renderToCanvas(player.displayList(), { scale });
}

function compare(ref: Uint8ClampedArray, actual: Uint8ClampedArray, heatmap?: Uint8ClampedArray) {
  let sum = 0, foreground = 0, referenceForeground = 0, changed = 0;
  for (let i = 0; i < ref.length; i += 4) {
    const a = ref[i + 3] / 255, b = actual[i + 3] / 255;
    const delta = Math.max(255 * Math.abs(a - b), Math.abs(ref[i] * a - actual[i] * b),
      Math.abs(ref[i + 1] * a - actual[i + 1] * b), Math.abs(ref[i + 2] * a - actual[i + 2] * b));
    if (a || b) foreground++;
    if (a) referenceForeground++;
    if (delta > 16) changed++;
    sum += delta;
    if (heatmap) {
      heatmap[i] = heatmap[i + 1] = heatmap[i + 2] = Math.min(255, delta * 4);
      heatmap[i + 3] = 255;
    }
  }
  return { canvasMean: 100 * sum / (255 * ref.length / 4), foregroundMean: foreground ? 100 * sum / (255 * foreground) : 0,
    affectedPixels: foreground ? 100 * changed / foreground : 0, foreground, referenceForeground };
}

function frameNumbers(source: Source, referenceStart: number, playableFrames: number): number[] {
  const frames = Array.from({ length: sampleCount }, (_, i) => source.ip + (source.op - source.ip) * i / sampleCount);
  for (const timing of source.layers) for (const cut of [timing.ip, timing.op]) {
    if (cut !== undefined && cut > source.ip && cut < source.op) frames.push(cut - 0.001, cut, cut + 0.001);
  }
  // The reference discards a fractional final frame. Only compare its seekable window.
  return [...new Set(frames)].filter((frame) => frame >= referenceStart && frame < referenceStart + playableFrames).sort((a, b) => a - b);
}

const rank = (frame: Frame) => Math.max(frame.foregroundMean / thresholds.foregroundMean, frame.affectedPixels / thresholds.affectedPixels);
const primaryLoss = (warnings: Finding[]) => {
  const findings = visualFindings(warnings);
  return findings.find(({ code }) => code === "LOTTIE_TIME_REMAP") ??
    findings.find(({ code, category }) => category === "dropped" && code !== "LOTTIE_MATTE_SOURCE") ?? findings[0];
};

/** Exercise round-to-nearest RGB instead of the importer's floor rule for Two Hearts. */
function roundStaticColors(source: Source): WispDoc {
  const rounded = structuredClone(source);
  let changed = 0;
  const visit = (raw: unknown): void => {
    if (!raw || typeof raw !== "object") return;
    if (!Array.isArray(raw)) {
      const { ty, c } = raw as { ty?: string; c?: { a: number; k: number[] } };
      if (ty === "fl" || ty === "st") {
        if (c?.a !== 0 || !Array.isArray(c.k) || !c.k.slice(0, 3).every((v) => Number.isFinite(v) && v >= 0 && v <= 1)) {
          throw new Error("Two Hearts color fault requires static normalized RGB");
        }
        for (let i = 0; i < 3; i++) {
          const byte = c.k[i] * 255;
          if (Math.round(byte) !== Math.floor(byte)) changed++;
          c.k[i] = Math.round(byte) / 255;
        }
      }
    }
    for (const child of Object.values(raw)) visit(child);
  };
  visit(rounded);
  const { doc } = importLottie(JSON.stringify(rounded));
  if (!changed || !doc) throw new Error("Two Hearts color fault did not produce a rounded import");
  return doc;
}

async function measure(browser: Browser, fixture: Fixture & { local?: string }): Promise<Result> {
  const target = join(output, fixture.id);
  mkdirSync(target, { recursive: true });
  const input = fixture.local ?? join(cache, `${fixture.id}.json`);
  const bytes = readFileSync(input);
  if (sha256(bytes) !== fixture.sha256) throw new Error(`Invalid checksum ${fixture.id}`);
  const sourceText = bytes.toString("utf8");
  const source: Source = JSON.parse(sourceText);
  // The light build omits the getValueAtTime hook used by auto-orient.
  // The full build is restricted to this exact curated expression-free fixture.
  const oracle = fixture.id === "properties-position-path-auto-orient" ? "svg" : "light";
  let browserScript = renderer;
  if (oracle === "svg") {
    const pending: unknown[] = [source];
    while (pending.length) {
      const value = pending.pop();
      if (!value || typeof value !== "object") continue;
      if (!Array.isArray(value) && typeof (value as Record<string, unknown>).x === "string") throw new Error("Full reference renderer requires an expression-free fixture");
      for (const child of Object.values(value)) pending.push(child);
    }
    browserScript = readFileSync(orientationRendererPath, "utf8");
    if (sha256(browserScript) !== orientationRendererHash) throw new Error("Full SVG renderer checksum mismatch");
  }
  const wispPath = join(target, "import.wisp.json");
  const cli = spawnSync(process.execPath, ["bin/wisp.mjs", "import", "lottie", input, "-o", wispPath, "--report", join(target, "import-report.json"), "--json"], { encoding: "utf8", timeout: 30_000, maxBuffer: 10 * 1024 * 1024 });
  if (cli.error || ![0, 1].includes(cli.status ?? -1)) throw new Error(`CLI failed for ${fixture.id}: ${cli.error ?? cli.stderr}`);
  const { warnings, diagnostics }: { warnings: Finding[]; diagnostics: Diagnostic[] } = JSON.parse(cli.stdout);
  const result: Result = { id: fixture.id, oracle, imported: cli.status === 0, supported: cli.status === 0 && !visualFindings(warnings).length,
    within: false, reason: diagnostics[0]?.message ?? "", warnings, diagnostics, frames: [] };
  const importedDoc = result.imported ? parse(readFileSync(wispPath, "utf8")).doc : undefined;
  if (result.imported && !importedDoc) throw new Error(`CLI wrote invalid Wisp for ${fixture.id}`);
  const controls = importedDoc && ["noto-two-hearts", "painted-parent", "fractional-clock"].includes(fixture.id) ? {
    linearized: structuredClone(importedDoc), frozenParents: structuredClone(importedDoc),
  } : undefined;
  if (controls) {
    for (const track of Object.values(controls.linearized.clips?.playback.tracks ?? {})) {
      if (Array.isArray(track)) for (const key of track) if (Array.isArray(key.ease)) key.ease = "linear";
    }
    const tracks = controls.frozenParents.clips?.playback.tracks ?? {};
    for (const target of Object.keys(tracks)) if (target.includes("_parent_") && target.endsWith(".rotation")) delete tracks[target];
  }
  const roundedColors = fixture.id === "noto-two-hearts" ? roundStaticColors(source) : undefined;
  const longest = Math.max(source.w, source.h);
  const scale = Math.min(4, Math.max(1, 160 / longest), 512 / longest);
  const w = Math.max(1, Math.round(source.w * scale)), h = Math.max(1, Math.round(source.h * scale));
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1, serviceWorkers: "block" });
  await page.route("**/*", (route) => route.abort());
  try {
    await page.setContent(`<body style="margin:0"><div id="stage" style="width:${w}px;height:${h}px"></div></body>`);
    await page.addScriptTag({ content: browserScript });
    const { firstFrame, totalFrames } = await page.evaluate(async (sourceAnimation) => {
      type Player = { firstFrame: number; totalFrames: number; addEventListener(name: string, fn: () => void): void;
        setSubframe(enabled: boolean): void; goToAndStop(frame: number, asFrames: boolean): void; destroy(): void };
      const globals = window as unknown as { player?: Player; loadFrame(frame?: number): Promise<{ firstFrame: number; totalFrames: number }>;
        lottie: { loadAnimation(opts: object): Player } };
      // Fresh players make samples independent of seek direction and mutable SVG caches.
      globals.loadFrame = async (frame?: number) => {
        globals.player?.destroy();
        const player = globals.lottie.loadAnimation({ container: document.querySelector("#stage"), animationData: structuredClone(sourceAnimation),
          renderer: "svg", loop: false, autoplay: false });
        globals.player = player;
        player.setSubframe(true);
        await new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error("Reference did not load")), 8_000);
          player.addEventListener("DOMLoaded", () => { clearTimeout(timeout); resolve(); });
        });
        if (frame !== undefined) player.goToAndStop(frame - player.firstFrame, true);
        return { firstFrame: player.firstFrame, totalFrames: player.totalFrames };
      };
      return globals.loadFrame();
    }, source);
    const numbers = frameNumbers(source, firstFrame, totalFrames);
    if (numbers.length < sampleCount) throw new Error(`Only ${numbers.length} seekable samples`);
    const width = tile * 3 + gap * 4;
    const sheet = createCanvas(width, numbers.length * rowHeight + 67);
    const ctx = sheet.getContext("2d");
    ctx.fillStyle = "#f3edf3";
    ctx.fillRect(0, 0, sheet.width, sheet.height);
    ctx.fillStyle = "#211927";
    ctx.font = "bold 15px sans-serif";
    const credit = fixture.licence === "CC BY 4.0" ? "Google Noto Emoji, adapted" : fixture.licence === "MIT" ? (fixture.local ? "Wisp test fixture" : "useAnimations, adapted") : "LottieFiles/test-files";
    ctx.fillText(`${fixture.name} · ${credit} · ${fixture.licence}`, gap, 22, width - gap * 2);
    ctx.font = "12px sans-serif";
    ["Reference SVG", "Imported Wisp", "Difference (4×)"].forEach((label, i) => ctx.fillText(label, gap + i * (tile + gap), 43));
    const capture = async (frame: number) => {
      await page.evaluate((time) => (window as unknown as { loadFrame(frame: number): Promise<unknown> }).loadFrame(time), frame);
      return page.screenshot({ omitBackground: true, timeout: 8_000 });
    };
    let first: Buffer | undefined;
    const middle = (source.ip + source.op) / 2;
    const middleFrame = numbers.reduce((best, frame) => Math.abs(frame - middle) < Math.abs(best - middle) ? frame : best);
    for (const [index, frame] of numbers.entries()) {
      const png = await capture(frame);
      first ??= png;
      const reference = createCanvas(w, h);
      const refCtx = reference.getContext("2d");
      refCtx.drawImage(await loadImage(png), 0, 0);
      const seconds = (frame - source.ip) / source.fr;
      const current = importedDoc ? renderAt(importedDoc, seconds, scale) : createCanvas(w, h);
      const diff = createCanvas(w, h), heatmap = diff.getContext("2d").createImageData(w, h);
      const referencePixels = refCtx.getImageData(0, 0, w, h).data;
      const actualCtx = current.getContext("2d");
      const metrics = compare(referencePixels, actualCtx.getImageData(0, 0, w, h).data, heatmap.data);
      if (fixture.id === "group-opacity" && index === 0) {
        const probes = [["layer", 30, 20], ["group", 20, 50], ["precomp", 30, 80], ["single", 66, 20]] as const;
        const pixel = (ctx: typeof actualCtx, x: number, y: number) => Array.from(ctx.getImageData(Math.floor(x * scale), Math.floor(y * scale), 1, 1).data);
        const samples = probes.map(([scope, x, y]) => ({ scope, point: [x, y], reference: pixel(refCtx, x, y), wisp: pixel(actualCtx, x, y) }));
        if (samples.some(({ scope, reference, wisp }) => reference.join() !== "0,0,255,128" ||
            (scope === "single" ? wisp.join() !== "0,0,255,127" : wisp.join() !== "85,0,170,191"))) {
          throw new Error(`opacity fixture no longer reproduces the isolated composite: ${JSON.stringify(samples)}`);
        }
        writeFileSync(join(target, "pixels.json"), JSON.stringify(samples, null, 2) + "\n");
        console.log(JSON.stringify({ opacityPixels: samples }));
      }
      const controlError = (doc: WispDoc) => compare(referencePixels, renderAt(doc, seconds, scale).getContext("2d").getImageData(0, 0, w, h).data).foregroundMean;
      result.frames.push({ frame, seconds, ...metrics, ...(controls && {
        linearized: controlError(controls.linearized), frozenParents: controlError(controls.frozenParents),
      }), ...(roundedColors && { roundedColors: controlError(roundedColors) }) });
      diff.getContext("2d").putImageData(heatmap, 0, 0);
      const y = 52 + index * rowHeight;
      const fit = Math.min(tile / w, tile / h);
      for (const [column, image] of [reference, current, diff].entries()) {
        const x = gap + column * (tile + gap);
        ctx.fillStyle = column === 2 ? "#000000" : "#ffffff";
        ctx.fillRect(x, y, tile, tile);
        ctx.drawImage(image, x + (tile - w * fit) / 2, y + (tile - h * fit) / 2, w * fit, h * fit);
      }
      if (frame === middleFrame) {
        const pair = createCanvas(pairTile * 2 + 3, pairTile);
        const pairCtx = pair.getContext("2d");
        pairCtx.fillStyle = "#ffffff";
        for (const [column, image] of [reference, current].entries()) {
          const x = column * (pairTile + 3), fit = Math.min(pairTile / w, pairTile / h);
          pairCtx.fillRect(x, 0, pairTile, pairTile);
          pairCtx.drawImage(image, x + (pairTile - w * fit) / 2, (pairTile - h * fit) / 2, w * fit, h * fit);
        }
        writeFileSync(join(target, "middle.png"), pair.toBuffer("image/png"));
      }
      ctx.fillStyle = "#211927";
      ctx.fillText(`Frame ${frame.toFixed(3)} · ${seconds.toFixed(3)} s`, gap, y + tile + 15);
      ctx.fillText(`${metrics.foregroundMean.toFixed(2)}% mean / ${metrics.affectedPixels.toFixed(2)}% affected`, gap + 2 * (tile + gap), y + tile + 15);
    }
    result.referenceRepeat = (await capture(numbers[0])).equals(first!);
    result.sheet = join(target, "sheet.png");
    writeFileSync(result.sheet, sheet.toBuffer("image/png"));
    result.worst = result.frames.reduce((worst, frame) => rank(frame) > rank(worst) ? frame : worst);
    const hasReference = result.frames.some((frame) => frame.referenceForeground > 0);
    result.within = result.imported && result.referenceRepeat && hasReference && rank(result.worst) <= 1;
    if (!result.referenceRepeat) result.reason = "reference changed after repeat seek";
    else if (!hasReference) result.reason = "reference was empty at every probe";
    else if (!result.reason && !result.within) {
      const firstVisual = primaryLoss(warnings);
      result.reason = firstVisual ? `${firstVisual.code} at ${firstVisual.layer ?? firstVisual.path}: ${firstVisual.message}` : "unexplained pixel delta";
    }
  } catch (error) {
    result.reason = `render pipeline: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
  } finally {
    await page.close();
  }
  return result;
}

mkdirSync(output, { recursive: true });
const browser = await chromium.launch({ headless: true, args: ["--disable-features=MacAppCodeSignClone"] });
try {
  const results: Result[] = [];
  for (const fixture of selected) {
    const result = await measure(browser, fixture);
    results.push(result);
    console.log(`${result.id}: ${result.imported ? "imported" : "error"} ${result.worst?.foregroundMean.toFixed(3) ?? "unmeasured"}% ${result.within ? "within" : result.reason}`);
  }
  const ordered = [...results].sort((a, b) => (b.worst ? rank(b.worst) : Infinity) - (a.worst ? rank(a.worst) : Infinity) || a.id.localeCompare(b.id));
  const worst = ordered.filter((result) => !result.within).slice(0, 5).map(({ id, imported, worst, reason }) => ({ id, imported, worst, reason }));
  const supported = ordered.filter((result) => result.supported && result.worst && result.referenceRepeat).reverse();
  const inspectedCandidates = [supported[0], supported[Math.floor(supported.length / 2)], supported.at(-1)]
    .map((x) => x && ({ id: x.id, sheet: x.sheet, worst: x.worst }));
  const summary = { reference: `lottie-web 5.13.0 SVG (light except auto-orient) / Chromium ${browser.version()}`, thresholds, files: results.length,
    imported: results.filter((r) => r.imported).length, within: results.filter((r) => r.within).length,
    supported: supported.length, unmeasured: results.filter((r) => !r.worst).length, worst, inspectedCandidates };
  writeFileSync(join(output, "summary.json"), JSON.stringify({ ...summary, results }, null, 2) + "\n");
  console.log(JSON.stringify(summary, null, 2));
  if (summary.unmeasured) process.exitCode = 1;
} finally {
  await browser.close();
}
