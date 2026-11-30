/**
 * Renders:
 *  1) examples/ui-kit/out/kit.png — all 9 UI kit components in rest & active states
 *     on both dark (#0F1218) and light (#F6F8FB) surfaces.
 *  2) examples/ui-kit/out/motion-strip.png — 6-frame motion inspection strips for
 *     the 6 interactive/morph/physics components (download-button, slider, tab-bar,
 *     bell, loaders, menu-toggle) so every arc, lag, overshoot, and morph is visible.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { parse, createInstance } from "../../src/core/index.ts";
import { renderToCanvas } from "../../src/cli/raster.ts";
import type { WispInstance } from "../../src/core/types.ts";

const DIR = resolve(import.meta.dirname);
const OUT = resolve(DIR, "out");
mkdirSync(OUT, { recursive: true });

function loadInst(name: string): WispInstance {
  const raw = readFileSync(resolve(DIR, `${name}.wisp.json`), "utf8");
  const res = parse(raw);
  if (!res.doc) {
    throw new Error(`Failed to parse ${name}: ${JSON.stringify(res.diagnostics)}`);
  }
  return createInstance(res.doc, { seed: 1 });
}

function stepFor(inst: WispInstance, sec: number, fps = 60) {
  const n = Math.max(0, Math.round(sec * fps));
  for (let i = 0; i < n; i++) inst.advance(1 / fps);
}

interface KitRow {
  id: string;
  title: string;
  restLabel: string;
  activeLabel: string;
  driveRest: (inst: WispInstance) => void;
  driveActive: (inst: WispInstance) => void;
}

const ROWS: KitRow[] = [
  {
    id: "like-button",
    title: "like-button",
    restLabel: "unliked",
    activeLabel: "liked + burst",
    driveRest: (inst) => {
      stepFor(inst, 0.2);
    },
    driveActive: (inst) => {
      inst.pointerMove(64, 64);
      stepFor(inst, 0.1);
      inst.pointerDown(64, 64);
      stepFor(inst, 0.04);
      inst.pointerUp(64, 64);
      stepFor(inst, 0.2); // catches colored sparks bursting cleanly outside the heart!
    },
  },
  {
    id: "toggle",
    title: "toggle",
    restLabel: "off (moon)",
    activeLabel: "on (sun + gradient)",
    driveRest: (inst) => {
      stepFor(inst, 0.2);
    },
    driveActive: (inst) => {
      inst.setInput("on", true);
      stepFor(inst, 0.45);
    },
  },
  {
    id: "checkbox",
    title: "checkbox",
    restLabel: "unchecked",
    activeLabel: "checked (trimEnd)",
    driveRest: (inst) => {
      stepFor(inst, 0.2);
    },
    driveActive: (inst) => {
      inst.setInput("checked", true);
      stepFor(inst, 0.35);
    },
  },
  {
    id: "download-button",
    title: "download-button",
    restLabel: "idle arrow",
    activeLabel: "downloading 68%",
    driveRest: (inst) => {
      stepFor(inst, 0.2);
    },
    driveActive: (inst) => {
      inst.fire("start");
      inst.setInput("progress", 0.68);
      stepFor(inst, 0.55);
    },
  },
  {
    id: "slider",
    title: "slider",
    restLabel: "rest (0.35)",
    activeLabel: "dragging (0.82 + tip)",
    driveRest: (inst) => {
      stepFor(inst, 0.4);
    },
    driveActive: (inst) => {
      inst.pointerMove(124, 82);
      stepFor(inst, 0.1);
      inst.pointerDown(124, 82);
      stepFor(inst, 0.05);
      inst.pointerMove(180, 82);
      stepFor(inst, 0.05);
      inst.pointerMove(237, 82);
      stepFor(inst, 0.22);
    },
  },
  {
    id: "tab-bar",
    title: "tab-bar",
    restLabel: "tab 0 (home)",
    activeLabel: "tab 2 (bell ring)",
    driveRest: (inst) => {
      stepFor(inst, 0.45);
    },
    driveActive: (inst) => {
      stepFor(inst, 0.1);
      inst.setInput("active", 2);
      stepFor(inst, 0.22); // pill landed/stretching & bell swinging!
    },
  },
  {
    id: "bell",
    title: "bell",
    restLabel: "still (count=0)",
    activeLabel: "ringing + badge",
    driveRest: (inst) => {
      stepFor(inst, 0.2);
    },
    driveActive: (inst) => {
      inst.setInput("count", 3);
      inst.fire("ring");
      stepFor(inst, 0.16); // mid-swing with lagging clapper & wave arcs!
    },
  },
  {
    id: "loaders",
    title: "loaders",
    restLabel: "kind=0 (orbit)",
    activeLabel: "kind=1 (trim ring)",
    driveRest: (inst) => {
      stepFor(inst, 0.35);
    },
    driveActive: (inst) => {
      inst.setInput("kind", 1);
      stepFor(inst, 0.65);
    },
  },
  {
    id: "menu-toggle",
    title: "menu-toggle",
    restLabel: "closed (bars)",
    activeLabel: "opened (close X)",
    driveRest: (inst) => {
      stepFor(inst, 0.2);
    },
    driveActive: (inst) => {
      inst.setInput("open", true);
      stepFor(inst, 0.4);
    },
  },
];

function renderKitSheet() {
  const labelW = 164;
  const colW = 248;
  const rowH = 128;
  const headerH = 52;
  const footerH = 26;
  const W = labelW + colW * 4;
  const H = headerH + rowH * ROWS.length + footerH;

  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");

  // Overall framing background
  ctx.fillStyle = "#141821";
  ctx.fillRect(0, 0, W, H);

  // Column surfaces
  const DARK = "#0F1218";
  const LIGHT = "#F6F8FB";
  const colBgs = [DARK, DARK, LIGHT, LIGHT];
  const colTitles = ["DARK · REST", "DARK · ACTIVE", "LIGHT · REST", "LIGHT · ACTIVE"];

  for (let c = 0; c < 4; c++) {
    const x = labelW + c * colW;
    ctx.fillStyle = colBgs[c];
    ctx.fillRect(x, headerH, colW, rowH * ROWS.length);

    // Header pill
    ctx.fillStyle = c < 2 ? "#1A202D" : "#E8EDF5";
    ctx.fillRect(x, 0, colW, headerH);
    ctx.fillStyle = c < 2 ? "#DDE5F4" : "#222A3A";
    ctx.font = "600 12px -apple-system, BlinkMacSystemFont, Inter, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(colTitles[c], x + colW / 2, headerH / 2);
  }

  // Left header
  ctx.fillStyle = "#161B26";
  ctx.fillRect(0, 0, labelW, headerH);
  ctx.fillStyle = "#8F9DB8";
  ctx.font = "700 12px -apple-system, BlinkMacSystemFont, Inter, sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText("WISP UI KIT (9)", 16, headerH / 2);

  // Subtle vertical dividers
  ctx.strokeStyle = "rgba(128, 144, 176, 0.22)";
  ctx.lineWidth = 1;
  for (let c = 0; c <= 4; c++) {
    const x = labelW + c * colW + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, H - footerH);
    ctx.stroke();
  }

  // Render each row
  for (let r = 0; r < ROWS.length; r++) {
    const row = ROWS[r];
    const y = headerH + r * rowH;

    // Row label panel
    ctx.fillStyle = r % 2 === 0 ? "#161B26" : "#191F2C";
    ctx.fillRect(0, y, labelW, rowH);

    ctx.fillStyle = "#F4F7FC";
    ctx.font = "600 13px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(row.title, 16, y + rowH / 2 - 14);

    ctx.fillStyle = "#8F9DB8";
    ctx.font = "400 11px -apple-system, BlinkMacSystemFont, Inter, sans-serif";
    ctx.fillText(`rest: ${row.restLabel}`, 16, y + rowH / 2 + 6);
    ctx.fillText(`act:  ${row.activeLabel}`, 16, y + rowH / 2 + 22);

    // Prepare rest and active raster canvases once per row (transparent background!)
    const restInst = loadInst(row.id);
    row.driveRest(restInst);
    const restDl = restInst.displayList();

    const actInst = loadInst(row.id);
    row.driveActive(actInst);
    const actDl = actInst.displayList();

    const maxW = colW - 24;
    const maxH = rowH - 20;
    const fitScale = Math.min(maxW / restDl.width, maxH / restDl.height, 1.0);
    // Rasterize at 2x fitScale for crispness, draw scaled down
    const restCvs = renderToCanvas(restDl, { scale: Math.max(1, fitScale * 2) });
    const actCvs = renderToCanvas(actDl, { scale: Math.max(1, fitScale * 2) });
    const drawW = restDl.width * fitScale;
    const drawH = restDl.height * fitScale;

    const cells = [restCvs, actCvs, restCvs, actCvs];
    for (let c = 0; c < 4; c++) {
      const cx = labelW + c * colW + (colW - drawW) / 2;
      const cy = y + (rowH - drawH) / 2;
      ctx.drawImage(cells[c], cx, cy, drawW, drawH);
    }

    // Horizontal row separator
    ctx.strokeStyle = "rgba(128, 144, 176, 0.16)";
    ctx.beginPath();
    ctx.moveTo(0, y + rowH + 0.5);
    ctx.lineTo(W, y + rowH + 0.5);
    ctx.stroke();
  }

  // Footer
  ctx.fillStyle = "#141821";
  ctx.fillRect(0, H - footerH, W, footerH);
  ctx.fillStyle = "#8F9DB8";
  ctx.font = "400 11px -apple-system, BlinkMacSystemFont, Inter, sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(
    "Shared palette: #1C2230 surface · #5B6CFF accent · #F43F6E rose · #22C58B emerald · #F5B841 amber · 8px grid · transparent artboards on #0F1218 dark & #F6F8FB light",
    16,
    H - footerH / 2,
  );

  const outPath = resolve(OUT, "kit.png");
  writeFileSync(outPath, canvas.toBuffer("image/png"));
  console.log(`✓ Wrote ${outPath} (${W}×${H})`);
}

interface StripSpec {
  id: string;
  label: string;
  frames: { tag: string; build: (inst: WispInstance) => void }[];
}

const STRIPS: StripSpec[] = [
  {
    id: "download-button",
    label: "download-button",
    frames: [
      { tag: "idle", build: (i) => stepFor(i, 0.15) },
      { tag: "25%", build: (i) => { i.fire("start"); i.setInput("progress", 0.25); stepFor(i, 0.4); } },
      { tag: "60%", build: (i) => { i.fire("start"); i.setInput("progress", 0.6); stepFor(i, 0.45); } },
      { tag: "92%", build: (i) => { i.fire("start"); i.setInput("progress", 0.92); stepFor(i, 0.5); } },
      { tag: "pulse", build: (i) => { i.fire("start"); i.setInput("progress", 1.0); stepFor(i, 0.52); } },
      { tag: "done", build: (i) => { i.fire("start"); i.setInput("progress", 1.0); stepFor(i, 0.95); } },
    ],
  },
  {
    id: "slider",
    label: "slider",
    frames: [
      { tag: "rest 0.35", build: (i) => stepFor(i, 0.3) },
      { tag: "down", build: (i) => { i.pointerDown(124, 82); stepFor(i, 0.14); } },
      { tag: "drag 0.60", build: (i) => { i.pointerDown(124, 82); stepFor(i, 0.08); i.pointerMove(184, 82); stepFor(i, 0.06); } },
      { tag: "drag 0.88", build: (i) => { i.pointerDown(124, 82); stepFor(i, 0.08); i.pointerMove(184, 82); stepFor(i, 0.06); i.pointerMove(251, 82); stepFor(i, 0.06); } },
      { tag: "hold 0.88", build: (i) => { i.pointerDown(124, 82); stepFor(i, 0.08); i.pointerMove(251, 82); stepFor(i, 0.25); } },
      { tag: "released", build: (i) => { i.pointerDown(124, 82); stepFor(i, 0.08); i.pointerMove(251, 82); stepFor(i, 0.15); i.pointerUp(251, 82); stepFor(i, 0.35); } },
    ],
  },
  {
    id: "tab-bar",
    label: "tab-bar",
    frames: [
      { tag: "t0 home", build: (i) => stepFor(i, 0.4) },
      { tag: "slide->1", build: (i) => { stepFor(i, 0.1); i.setInput("active", 1); stepFor(i, 0.09); } },
      { tag: "t1 sweep", build: (i) => { stepFor(i, 0.1); i.setInput("active", 1); stepFor(i, 0.24); } },
      { tag: "slide->2", build: (i) => { stepFor(i, 0.1); i.setInput("active", 2); stepFor(i, 0.11); } },
      { tag: "t2 ring", build: (i) => { stepFor(i, 0.1); i.setInput("active", 2); stepFor(i, 0.28); } },
      { tag: "t3 nod", build: (i) => { stepFor(i, 0.1); i.setInput("active", 3); stepFor(i, 0.36); } },
    ],
  },
  {
    id: "bell",
    label: "bell",
    frames: [
      { tag: "still", build: (i) => stepFor(i, 0.15) },
      { tag: "t=0.08", build: (i) => { i.setInput("count", 3); i.fire("ring"); stepFor(i, 0.08); } },
      { tag: "t=0.14", build: (i) => { i.setInput("count", 3); i.fire("ring"); stepFor(i, 0.14); } },
      { tag: "t=0.25", build: (i) => { i.setInput("count", 3); i.fire("ring"); stepFor(i, 0.25); } },
      { tag: "t=0.38", build: (i) => { i.setInput("count", 3); i.fire("ring"); stepFor(i, 0.38); } },
      { tag: "settled", build: (i) => { i.setInput("count", 3); i.fire("ring"); stepFor(i, 0.9); } },
    ],
  },
  {
    id: "loaders",
    label: "loaders",
    frames: [
      { tag: "orbit A", build: (i) => stepFor(i, 0.1) },
      { tag: "orbit B", build: (i) => stepFor(i, 0.55) },
      { tag: "ring A", build: (i) => { i.setInput("kind", 1); stepFor(i, 0.4); } },
      { tag: "ring B", build: (i) => { i.setInput("kind", 1); stepFor(i, 0.9); } },
      { tag: "blob A", build: (i) => { i.setInput("kind", 2); stepFor(i, 0.5); } },
      { tag: "blob B", build: (i) => { i.setInput("kind", 2); stepFor(i, 1.3); } },
    ],
  },
  {
    id: "menu-toggle",
    label: "menu-toggle",
    frames: [
      { tag: "closed", build: (i) => stepFor(i, 0.15) },
      { tag: "open 25%", build: (i) => { i.setInput("open", true); stepFor(i, 0.09); } },
      { tag: "arc 50%", build: (i) => { i.setInput("open", true); stepFor(i, 0.15); } },
      { tag: "open 80%", build: (i) => { i.setInput("open", true); stepFor(i, 0.23); } },
      { tag: "opened X", build: (i) => { i.setInput("open", true); stepFor(i, 0.4); } },
      { tag: "close arc", build: (i) => { i.setInput("open", true); stepFor(i, 0.4); i.setInput("open", false); stepFor(i, 0.15); } },
    ],
  },
];

function renderMotionStrip() {
  const labelW = 148;
  const colW = 186;
  const rowH = 128;
  const headerH = 38;
  const W = labelW + colW * 6;
  const H = headerH + rowH * STRIPS.length;

  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#0F1218";
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = "#161B26";
  ctx.fillRect(0, 0, W, headerH);
  ctx.fillStyle = "#DDE5F4";
  ctx.font = "600 12px -apple-system, BlinkMacSystemFont, Inter, sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText("MOTION INSPECTION STRIPS — 6 KEY FRAMES PER COMPONENT (DARK #0F1218)", 16, headerH / 2);

  for (let r = 0; r < STRIPS.length; r++) {
    const strip = STRIPS[r];
    const y = headerH + r * rowH;

    ctx.fillStyle = r % 2 === 0 ? "#141923" : "#171D28";
    ctx.fillRect(0, y, labelW, rowH);
    ctx.fillStyle = "#F4F7FC";
    ctx.font = "600 12px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(strip.label, 14, y + rowH / 2);

    for (let c = 0; c < strip.frames.length; c++) {
      const f = strip.frames[c];
      const inst = loadInst(strip.id);
      f.build(inst);
      const dl = inst.displayList();
      const maxW = colW - 16;
      const maxH = rowH - 28;
      const fit = Math.min(maxW / dl.width, maxH / dl.height, 1.0);
      const cvs = renderToCanvas(dl, { scale: Math.max(1, fit * 2) });
      const dw = dl.width * fit;
      const dh = dl.height * fit;
      const x = labelW + c * colW;

      ctx.drawImage(cvs, x + (colW - dw) / 2, y + 4 + (maxH - dh) / 2, dw, dh);

      ctx.fillStyle = "#8F9DB8";
      ctx.font = "500 10px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.fillText(f.tag, x + colW / 2, y + rowH - 5);
    }

    ctx.strokeStyle = "rgba(128, 144, 176, 0.16)";
    ctx.beginPath();
    ctx.moveTo(0, y + rowH + 0.5);
    ctx.lineTo(W, y + rowH + 0.5);
    ctx.stroke();
  }

  const outPath = resolve(OUT, "motion-strip.png");
  writeFileSync(outPath, canvas.toBuffer("image/png"));
  console.log(`✓ Wrote ${outPath} (${W}×${H})`);
}

renderKitSheet();
renderMotionStrip();
