/**
 * Contact sheets and the rest check for the icon set.
 *
 *   pnpm exec tsx examples/icons/render-sheets.ts
 *
 * Writes out/icons-dark.png and out/icons-light.png: every single-icon document through
 * rest · hover · pressed · three moments of the move · done, drawn with the host palette for that
 * surface (light ink on dark, dark ink on light). Also out/set-dark.png and out/set-light.png (the
 * showcase document at rest, 2×).
 *
 * Then the rest check: each icon is hovered, pressed (stateful ones twice, so they end where they
 * began; the cog six times, a full turn), left alone until settled, and its last frame is compared pixel by pixel with its first.
 * Exits 1 if any icon does not come back to exactly its rest drawing.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { createInstance, parse } from "../../src/core/index.ts";
import { renderToCanvas } from "../../src/cli/raster.ts";
import type { WispInstance } from "../../src/core/types.ts";

const DIR = resolve(import.meta.dirname);
const OUT = resolve(DIR, "out");
mkdirSync(OUT, { recursive: true });

const THEMES = {
  dark: { bg: "#12141B", panel: "#181B24", text: "#ECEEF4", sub: "#8A8F9C", line: "rgba(138,143,156,0.18)", ink: "#ECEEF4" },
  light: { bg: "#F7F6F2", panel: "#EFEDE7", text: "#1F2330", sub: "#6E7380", line: "rgba(110,115,128,0.20)", ink: "#1F2330" },
} as const;
type Theme = keyof typeof THEMES;

const ORDER = ["search", "bell", "mail", "send", "bookmark", "copy", "trash", "settings", "lock", "mic", "theme", "play"];
/** Three moments after release (seconds) that show the move best. */
const MOMENTS: Record<string, [number, number, number]> = {
  search: [0.06, 0.18, 0.27],
  bell: [0.06, 0.14, 0.3],
  mail: [0.1, 0.28, 0.62],
  send: [0.09, 0.16, 0.27],
  bookmark: [0.06, 0.14, 0.24],
  copy: [0.1, 0.3, 0.46],
  trash: [0.1, 0.17, 0.24],
  settings: [0.06, 0.16, 0.3],
  lock: [0.06, 0.15, 0.24],
  mic: [0.06, 0.13, 0.22],
  theme: [0.08, 0.18, 0.28],
  play: [0.05, 0.12, 0.2],
};
const FPS = 60;

function load(name: string, ink: string, file = `icons/${name}.wisp.json`): WispInstance {
  const raw = JSON.parse(readFileSync(resolve(DIR, file), "utf8"));
  raw.palette.ink = ink;
  const res = parse(JSON.stringify(raw));
  if (!res.doc) throw new Error(`${name}: ${JSON.stringify(res.diagnostics)}`);
  return createInstance(res.doc, { seed: 1 });
}
const step = (inst: WispInstance, sec: number) => {
  for (let i = 0, n = Math.round(sec * FPS); i < n; i++) inst.advance(1 / FPS);
};

/** The seven frames of one icon's strip. Each frame is its own run from t = 0, so nothing leaks between them. */
function frames(name: string, ink: string) {
  const C = 32;
  const prep = (inst: WispInstance) => {
    if (name === "mic") inst.setInput("level", 0.7);
    step(inst, 0.3);
  };
  const toRelease = (inst: WispInstance) => {
    prep(inst);
    inst.pointerMove(C, C);
    step(inst, 0.3);
    inst.pointerDown(C, C);
    step(inst, 0.08);
    inst.pointerUp(C, C);
  };
  const [a, b, c] = MOMENTS[name];
  const runs: { tag: string; drive: (i: WispInstance) => void }[] = [
    { tag: "rest", drive: prep },
    { tag: "hover", drive: (i) => { prep(i); i.pointerMove(C, C); step(i, 0.3); } },
    { tag: "pressed", drive: (i) => { prep(i); i.pointerMove(C, C); step(i, 0.3); i.pointerDown(C, C); step(i, 0.08); } },
    { tag: `+${Math.round(a * 1000)} ms`, drive: (i) => { toRelease(i); step(i, a); } },
    { tag: `+${Math.round(b * 1000)} ms`, drive: (i) => { toRelease(i); step(i, b); } },
    { tag: `+${Math.round(c * 1000)} ms`, drive: (i) => { toRelease(i); step(i, c); } },
    { tag: "done", drive: (i) => { toRelease(i); step(i, 1.2); i.pointerLeave(); step(i, 1.0); } },
  ];
  return runs.map(({ tag, drive }) => {
    const inst = load(name, ink);
    drive(inst);
    return { tag, list: inst.displayList() };
  });
}

function sheet(theme: Theme) {
  const t = THEMES[theme];
  const SCALE = 1.75; // 64-px documents (48-px icon) drawn at 112 px
  const IMG = 64 * SCALE;
  const cell = 118;
  const labelW = 104;
  const cols = 7;
  const groupW = labelW + cell * cols;
  const headerH = 56;
  const rowH = 136;
  const rows = ORDER.length / 2;
  const W = groupW * 2 + 24;
  const H = headerH + rowH * rows + 36;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = t.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = t.text;
  ctx.font = "700 15px Inter, -apple-system, sans-serif";
  ctx.textBaseline = "middle";
  ctx.fillText(`Wisp line icons · ${theme}`, 20, 22);
  ctx.fillStyle = t.sub;
  ctx.font = "400 12px Inter, -apple-system, sans-serif";
  ctx.fillText(`ink ${t.ink} · accent #FF5D3A · 24-unit grid, 1.75 stroke, icon drawn at 84 px from the 64 × 64 documents`, 20, 42);

  ORDER.forEach((name, idx) => {
    const g = idx % 2;
    const r = Math.floor(idx / 2);
    const gx = 12 + g * (groupW + 0);
    const y = headerH + r * rowH;
    ctx.fillStyle = r % 2 === 0 ? t.panel : t.bg;
    ctx.fillRect(gx, y, groupW, rowH);
    ctx.fillStyle = t.text;
    ctx.font = "600 13px ui-monospace, Menlo, monospace";
    ctx.textAlign = "left";
    ctx.fillText(name, gx + 12, y + rowH / 2);
    const fr = frames(name, t.ink);
    fr.forEach((f, c) => {
      const x = gx + labelW + c * cell;
      const img = renderToCanvas(f.list, { scale: SCALE });
      ctx.drawImage(img, x + (cell - IMG) / 2, y + 2, IMG, IMG);
      ctx.fillStyle = t.sub;
      ctx.font = "400 10.5px Inter, -apple-system, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(f.tag, x + cell / 2, y + rowH - 14);
    });
  });
  ctx.strokeStyle = t.line;
  ctx.beginPath();
  ctx.moveTo(12 + groupW + 0.5, headerH);
  ctx.lineTo(12 + groupW + 0.5, headerH + rowH * rows);
  ctx.stroke();
  ctx.fillStyle = t.sub;
  ctx.textAlign = "left";
  ctx.font = "400 11px Inter, -apple-system, sans-serif";
  ctx.fillText("rest → hover (preview) → pressed (pointer down) → three moments of the move after release → done (pointer gone, settled)", 20, H - 18);
  const out = resolve(OUT, `icons-${theme}.png`);
  writeFileSync(out, canvas.toBuffer("image/png"));
  console.log(`wrote ${out} (${W}×${H})`);
}

function setSheet(theme: Theme) {
  const t = THEMES[theme];
  const raw = JSON.parse(readFileSync(resolve(DIR, "icon-set.wisp.json"), "utf8"));
  raw.palette.ink = t.ink;
  const inst = createInstance(parse(JSON.stringify(raw)).doc!, { seed: 1 });
  step(inst, 0.3);
  const list = inst.displayList();
  const img = renderToCanvas(list, { scale: 2 });
  const canvas = createCanvas(img.width, img.height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = t.bg;
  ctx.fillRect(0, 0, img.width, img.height);
  ctx.drawImage(img, 0, 0);
  const out = resolve(OUT, `set-${theme}.png`);
  writeFileSync(out, canvas.toBuffer("image/png"));
  console.log(`wrote ${out} (${img.width}×${img.height})`);
}

/** Largest per-channel difference between two RGBA rasters of the same document. */
function maxDiff(a: Uint8ClampedArray, b: Uint8ClampedArray) {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i]));
  return m;
}

function restCheck(): boolean {
  let ok = true;
  for (const name of ORDER) {
    const inst = load(name, THEMES.light.ink);
    step(inst, 0.3);
    const first = renderToCanvas(inst.displayList(), { scale: 4 });
    const firstPx = first.getContext("2d").getImageData(0, 0, first.width, first.height).data;
    const stateful = ["bookmark", "lock", "mic", "theme", "play"].includes(name);
    // The cog rests one tooth (60°) on per press. One tooth on is the same six-fold shape, but a
    // rasteriser anti-aliases a 60°-rotated edge differently (max channel diff 219 on edge pixels), so
    // press it six times: a full turn must give back exactly the rest pixels.
    const presses = name === "settings" ? 6 : stateful ? 2 : 1;
    for (let n = 0; n < presses; n++) {
      inst.pointerMove(32, 32);
      step(inst, 0.3);
      inst.pointerDown(32, 32);
      step(inst, 0.08);
      inst.pointerUp(32, 32);
      step(inst, 1.2);
    }
    inst.pointerLeave();
    let waited = 0;
    while (!inst.settled && waited < 5) { step(inst, 0.1); waited += 0.1; }
    const last = renderToCanvas(inst.displayList(), { scale: 4 });
    const lastPx = last.getContext("2d").getImageData(0, 0, last.width, last.height).data;
    const d = maxDiff(firstPx, lastPx);
    const pass = inst.settled && d <= 2;
    ok &&= pass;
    console.log(`${pass ? "ok  " : "FAIL"} rest check ${name.padEnd(9)} settled=${inst.settled} max channel diff ${d}`);
  }
  return ok;
}

sheet("dark");
sheet("light");
setSheet("dark");
setSheet("light");
if (!restCheck()) process.exit(1);
