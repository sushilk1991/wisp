// Run from the repository root. The README pins the one external renderer file.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createCanvas, loadImage, type Canvas } from "@napi-rs/canvas";
import { chromium } from "@playwright/test";
import { renderToCanvas } from "../../src/cli/raster.ts";
import { createInstance, parse } from "../../src/core/index.ts";
import type { WispDoc } from "../../src/core/types.ts";
import { importTwoHearts, type Source } from "./import.ts";

const [rendererPath = "out/lottie-web-light-5.13.0.min.js", output = "out/lottie-spike"] = process.argv.slice(2);
const renderer = readFileSync(rendererPath, "utf8");
const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
if (sha256(renderer) !== "9588432bec30c8ef8200bac4a67d8aaad881047bc2a6c9fa624d90ec96402410") {
  throw new Error("Expected the pinned lottie-web 5.13.0 light player");
}
const sourceBytes = readFileSync(new URL("./two-hearts.lottie.json", import.meta.url));
if (sha256(sourceBytes) !== "0dd10406edd7c8ef16372581833dfea6963387cb86f5798f91b415dc8ff4b0c4") {
  throw new Error("Two Hearts fixture checksum changed");
}
const source: Source = JSON.parse(sourceBytes.toString("utf8"));
const { w, h, fr } = source;
const { doc, approximations } = importTwoHearts(source);
const parsed = parse(doc);
if (!parsed.doc) throw new Error(JSON.stringify(parsed.diagnostics));
mkdirSync(output, { recursive: true });
writeFileSync(join(output, "two-hearts.wisp.json"), JSON.stringify(doc, null, 2) + "\n");

// Controls keep the art and rasterizer fixed while breaking one assumption each.
const linearized = structuredClone(parsed.doc);
for (const track of Object.values(linearized.clips!.playback.tracks!)) {
  if (Array.isArray(track)) for (const key of track) key.ease = "linear";
}
const frozenParents = structuredClone(parsed.doc);
for (const node of frozenParents.nodes) delete frozenParents.clips!.playback.tracks![`${node.id}.rotation`];

function renderAt(document: WispDoc, seconds: number): Canvas {
  const player = createInstance(document);
  const wholeSteps = Math.floor(seconds * 60);
  for (let i = 0; i < wholeSteps; i++) player.advance(1 / 60);
  // Retain subframes. The CLI's --t rounds to a whole 60 Hz step.
  player.advance(seconds - wholeSteps / 60);
  return renderToCanvas(player.displayList());
}

function compare(ref: Uint8ClampedArray, actual: Uint8ClampedArray, heatmap?: Uint8ClampedArray) {
  let sum = 0, visibleSum = 0, visible = 0, changed = 0;
  for (let i = 0; i < ref.length; i += 4) {
    const refAlpha = ref[i + 3] / 255, actualAlpha = actual[i + 3] / 255;
    const delta = Math.max(
      255 * Math.abs(refAlpha - actualAlpha),
      Math.abs(ref[i] * refAlpha - actual[i] * actualAlpha),
      Math.abs(ref[i + 1] * refAlpha - actual[i + 1] * actualAlpha),
      Math.abs(ref[i + 2] * refAlpha - actual[i + 2] * actualAlpha),
    );
    sum += delta;
    if (refAlpha || actualAlpha) {
      visible++;
      visibleSum += delta;
      if (delta > 16) changed++;
    }
    if (heatmap) {
      heatmap[i] = heatmap[i + 1] = heatmap[i + 2] = Math.min(255, delta * 4);
      heatmap[i + 3] = 255;
    }
  }
  if (!visible) throw new Error("Both renders were empty");
  return {
    canvasMeanPercent: 100 * sum / (255 * w * h),
    foregroundMeanPercent: 100 * visibleSum / (255 * visible),
    foregroundPixelsAbove16Percent: 100 * changed / visible,
  };
}

const pixels = (canvas: Canvas) => canvas.getContext("2d").getImageData(0, 0, w, h).data;
const frames = Array.from({ length: 8 }, (_, i) => source.ip + (source.op - source.ip) * i / 8);
const tile = 272, gap = 12, row = tile + 29;
const sheet = createCanvas(tile * 3 + gap * 4, row * frames.length + 80);
const ctx = sheet.getContext("2d");
ctx.fillStyle = "#f2edf1";
ctx.fillRect(0, 0, sheet.width, sheet.height);
ctx.fillStyle = "#2d2030";
ctx.font = "bold 18px sans-serif";
ctx.fillText("Two Hearts  /  Google Noto Emoji  /  CC BY 4.0  /  converted to Wisp", gap, 25);
ctx.font = "bold 13px sans-serif";
["Lottie (Chromium SVG)", "Wisp (CLI rasterizer)", "Difference (4×)"].forEach((label, i) => ctx.fillText(label, gap + i * (tile + gap), 53));

const browser = await chromium.launch({ headless: true, args: ["--disable-features=MacAppCodeSignClone"] });
try {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1, serviceWorkers: "block" });
  await page.route("**/*", (route) => route.abort());
  await page.setContent(`<body style="margin:0"><div id="stage" style="width:${w}px;height:${h}px"></div></body>`);
  await page.addScriptTag({ content: renderer });
  const duration = await page.evaluate(async (animationData) => {
    type Player = { totalFrames: number; addEventListener(name: string, fn: () => void): void; setSubframe(enabled: boolean): void; goToAndStop(frame: number, isFrame: boolean): void };
    const globals = window as unknown as { player: Player; lottie: { loadAnimation(opts: object): Player } };
    const player = globals.lottie.loadAnimation({ container: document.querySelector("#stage"), animationData, renderer: "svg", loop: false, autoplay: false });
    globals.player = player;
    player.setSubframe(true);
    await new Promise<void>((resolve) => player.addEventListener("DOMLoaded", resolve));
    return player.totalFrames;
  }, source);
  if (duration !== source.op - source.ip) throw new Error(`Unexpected reference duration ${duration}`);
  const seek = (frame: number) => page.evaluate((relativeFrame) => {
    const { player } = window as unknown as { player: { goToAndStop: (frame: number, isFrame: boolean) => void } };
    player.goToAndStop(relativeFrame, true);
  }, frame - source.ip);
  const screenshot = () => page.locator("#stage").screenshot({ omitBackground: true });
  let firstReference: Buffer | undefined;
  const measurements = [];
  for (const [index, frame] of frames.entries()) {
    await seek(frame);
    const png = await screenshot();
    firstReference ??= png;
    const reference = createCanvas(w, h);
    reference.getContext("2d").drawImage(await loadImage(png), 0, 0);
    const seconds = (frame - source.ip) / fr;
    const wisp = renderAt(parsed.doc, seconds);
    const diff = createCanvas(w, h);
    const diffCtx = diff.getContext("2d");
    const heatmap = diffCtx.createImageData(w, h);
    const ref = pixels(reference);
    const metrics = compare(ref, pixels(wisp), heatmap.data);
    diffCtx.putImageData(heatmap, 0, 0);
    measurements.push({ frame, seconds, ...metrics,
      linearizedForegroundMeanPercent: compare(ref, pixels(renderAt(linearized, seconds))).foregroundMeanPercent,
      frozenParentsForegroundMeanPercent: compare(ref, pixels(renderAt(frozenParents, seconds))).foregroundMeanPercent,
    });
    const y = 64 + index * row;
    for (const [column, image] of [reference, wisp, diff].entries()) {
      const x = gap + column * (tile + gap);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(x, y, tile, tile);
      ctx.drawImage(image, x, y, tile, tile);
    }
    ctx.fillStyle = "#2d2030";
    ctx.font = "13px sans-serif";
    ctx.fillText(`Frame ${frame.toFixed(2)}   /   ${seconds.toFixed(4)} s`, gap, y + tile + 18);
    ctx.fillText(`${metrics.foregroundMeanPercent.toFixed(3)}% mean difference over visible pixels`, gap + 2 * (tile + gap), y + tile + 18);
  }

  await seek(frames[0]);
  const repeatedReferenceMatches = (await screenshot()).equals(firstReference!);
  if (!repeatedReferenceMatches) throw new Error("The reference changed after seeking back to frame 0");
  const report = { reference: `lottie-web 5.13.0 light (SVG), Chromium ${browser.version()}`,
    wisp: "TypeScript engine and CLI canvas rasterizer", raster: { width: w, height: h },
    sourceSha256: sha256(sourceBytes), repeatedReferenceMatches, approximations,
    omittedMetadata: ["The zero-duration rest marker is outside this spike's mapping."], measurements,
  };
  writeFileSync(join(output, "contact-sheet.png"), sheet.toBuffer("image/png"));
  writeFileSync(join(output, "metrics.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser.close();
}
