import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { gate, maxima } from "./gate.ts";
import { fixtures } from "./cache.ts";
import type { CorpusResult } from "./coverage.ts";

const [, , run, output, showcase] = process.argv;
if (!run || !output) throw new Error("usage: pnpm exec tsx test/lottie/montage.ts <corpus run> <output directory> [showcase sim output]");
const { results } = JSON.parse(readFileSync(join(run, "summary.json"), "utf8")) as { results: CorpusResult[] };
const passed = gate(results);
const cols = 7, width = 171, height = 115, margin = 14, top = 82;
const sheet = createCanvas(cols * width + margin * 2, Math.ceil(fixtures.length / cols) * height + top + 17);
const ctx = sheet.getContext("2d");
ctx.fillStyle = "#fcf4f1";
ctx.fillRect(0, 0, sheet.width, sheet.height);
ctx.fillStyle = "#251b29";
ctx.font = "bold 23px sans-serif";
ctx.fillText("Lottie import · 47 middle frames", margin, 33);
ctx.font = "13px sans-serif";
ctx.fillText(`${passed.supported} supported files within budget, ${passed.partialWithin} more within budget with reported losses, ${passed.knownMisses} known misses`, margin, 54);
ctx.fillText("Reference on the left · Wisp on the right · Foreground mean shown per file", margin, 71);
for (const [i, fixture] of fixtures.entries()) {
  const row = passed.cases.find(({ id }) => id === fixture.id)!;
  const x = margin + (i % cols) * width, y = top + Math.floor(i / cols) * height;
  const supported = row.cohort === "vector" || row.cohort === "gradient";
  const miss = row.cohort === "known-miss";
  ctx.fillStyle = miss ? "#8b2431" : supported ? "#235d4d" : "#79501a";
  ctx.font = "bold 11px sans-serif";
  ctx.fillText(`${miss ? "MISS" : supported ? "SUPPORTED" : "REPORTED LOSS"} · ${row.maxima[0].toFixed(2)}%`, x, y + 12);
  ctx.fillStyle = "#292231";
  ctx.font = "10px sans-serif";
  ctx.fillText(fixture.name, x, y + 26, width - 12);
  ctx.drawImage(await loadImage(join(run, fixture.id, "middle.png")), x, y + 31);
}
ctx.fillStyle = "#554452";
ctx.font = "11px sans-serif";
ctx.fillText("LottieFiles/test-files (CC0) · Google Noto Emoji, adapted (CC BY 4.0) · useAnimations, adapted (MIT)", margin, sheet.height - 11);
mkdirSync(output, { recursive: true });
writeFileSync(join(output, "overview.png"), sheet.toBuffer("image/png"));
const supported = results.filter(({ supported }) => supported).sort((a, b) => maxima(a)[0] - maxima(b)[0] || a.id.localeCompare(b.id));
const selections = {
  best: supported[0].id,
  median: supported[Math.floor(supported.length / 2)].id,
  "worst-supported": supported.at(-1)!.id,
  "precomp-stretch": "layers-precomp-time-stretch",
  "missing-image": "layers-image-layer",
};
for (const [name, id] of Object.entries(selections)) {
  const source = await loadImage(join(run, id, "sheet.png"));
  // Keep every measured row and reduce the review PNG to 75% of the original.
  const compact = createCanvas(Math.round(source.width * 0.75), Math.round(source.height * 0.75));
  compact.getContext("2d").drawImage(source, 0, 0, compact.width, compact.height);
  writeFileSync(join(output, `${name}.png`), compact.toBuffer("image/png"));
}
console.log(JSON.stringify(selections));

if (showcase) {
  const cards = [["rest", "Rest · 0.20 s"], ["hover", "Hover · 0.54 s"], ["pressed", "Press and hold · 0.84 s"]];
  const size = 245, gutter = 14, offset = 66;
  const states = createCanvas(cards.length * size + (cards.length + 1) * gutter, offset + size + 48);
  const panel = states.getContext("2d");
  panel.fillStyle = "#fffaf9";
  panel.fillRect(0, 0, states.width, states.height);
  panel.fillStyle = "#482638";
  panel.font = "bold 23px sans-serif";
  panel.fillText("Two Hearts · pointer reactions", gutter, 31);
  panel.font = "13px sans-serif";
  panel.fillText("Snapshots from one continuous playback of the imported animation", gutter, 50);
  for (const [i, [name, label]] of cards.entries()) {
    const x = gutter + i * (size + gutter);
    panel.drawImage(await loadImage(join(showcase, `${name}.png`)), x, offset, size, size);
    panel.fillText(label, x, offset + size + 19);
  }
  panel.fillStyle = "#694956";
  panel.font = "11px sans-serif";
  panel.fillText("Google Noto Emoji, adapted · CC BY 4.0", gutter, states.height - 9);
  writeFileSync(join(output, "showcase.png"), states.toBuffer("image/png"));
}
