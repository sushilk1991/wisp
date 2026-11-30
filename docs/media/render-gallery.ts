/**
 * Renders docs/media/gallery.png — one crisp still poster with every Wisp example labeled,
 * rasterized live from the Wisp engine at expressive poses.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { parse, createInstance } from "../../src/core/index.ts";
import { renderToCanvas } from "../../src/cli/raster.ts";
import type { WispInstance } from "../../src/core/types.ts";

const ROOT = resolve(import.meta.dirname, "../..");
const OUT = resolve(ROOT, "docs/media");
mkdirSync(OUT, { recursive: true });

function load(relPath: string, seed = 1): { inst: WispInstance; bg: string | null } {
  const raw = readFileSync(resolve(ROOT, relPath), "utf8");
  const res = parse(raw);
  if (!res.doc) throw new Error(`Failed to parse ${relPath}`);
  let bg = typeof res.doc.artboard.background === "string" ? res.doc.artboard.background : null;
  if (bg && bg.startsWith("$")) {
    bg = res.doc.palette?.[bg.slice(1)] ?? null;
  }
  return { inst: createInstance(res.doc, { seed }), bg };
}

function step(inst: WispInstance, sec: number, fps = 60) {
  const n = Math.max(0, Math.round(sec * fps));
  for (let i = 0; i < n; i++) inst.advance(1 / fps);
}

interface CardSpec {
  label: string;
  sub: string;
  file: string;
  bg?: string;
  drive: (i: WispInstance) => void;
}

const FLAGSHIPS: CardSpec[] = [
  {
    label: "Baby",
    sub: "examples/baby · 600×600",
    file: "examples/baby/baby.wisp.json",
    drive: (i) => {
      i.pointerMove(300, 165);
      step(i, 0.2);
      i.fire("love");
      step(i, 0.9);
    },
  },
  {
    label: "Mochi & the Yarn",
    sub: "examples/mochi · 720×480",
    file: "examples/mochi/mochi.wisp.json",
    drive: (i) => {
      i.pointerMove(510, 220);
      step(i, 0.65);
    },
  },
  {
    label: "Weather Card",
    sub: "examples/proof/weather · 420×420",
    file: "examples/proof/weather/weather.wisp.json",
    drive: (i) => {
      i.setInput("condition", 0);
      i.setInput("night", false);
      i.setInput("temp", 24);
      step(i, 0.5);
    },
  },
  {
    label: "Login Buddy (Pip)",
    sub: "examples/proof/login-buddy · 480×360",
    file: "examples/proof/login-buddy/login-buddy.wisp.json",
    drive: (i) => {
      i.setInput("typing", true);
      i.setInput("caret", 0.65);
      step(i, 0.55);
    },
  },
  {
    label: "App Onboarding",
    sub: "examples/onboarding · 390×844",
    file: "examples/onboarding/onboarding.wisp.json",
    drive: (i) => {
      i.setInput("page", 1);
      step(i, 2.6);
    },
  },
];

const UI_KIT: CardSpec[] = [
  {
    label: "like-button",
    sub: "128×128",
    file: "examples/ui-kit/like-button.wisp.json",
    bg: "#0F1218",
    drive: (i) => {
      i.pointerMove(64, 64);
      step(i, 0.1);
      i.pointerDown(64, 64);
      step(i, 0.04);
      i.pointerUp(64, 64);
      step(i, 0.2);
    },
  },
  {
    label: "toggle",
    sub: "160×96",
    file: "examples/ui-kit/toggle.wisp.json",
    bg: "#0F1218",
    drive: (i) => {
      i.setInput("on", true);
      step(i, 0.45);
    },
  },
  {
    label: "checkbox",
    sub: "128×128",
    file: "examples/ui-kit/checkbox.wisp.json",
    bg: "#0F1218",
    drive: (i) => {
      i.setInput("checked", true);
      step(i, 0.35);
    },
  },
  {
    label: "download-button",
    sub: "160×160",
    file: "examples/ui-kit/download-button.wisp.json",
    bg: "#0F1218",
    drive: (i) => {
      i.fire("start");
      i.setInput("progress", 0.68);
      step(i, 0.55);
    },
  },
  {
    label: "slider",
    sub: "320×128",
    file: "examples/ui-kit/slider.wisp.json",
    bg: "#0F1218",
    drive: (i) => {
      i.pointerDown(124, 82);
      step(i, 0.08);
      i.pointerMove(230, 82);
      step(i, 0.22);
    },
  },
  {
    label: "tab-bar",
    sub: "368×96",
    file: "examples/ui-kit/tab-bar.wisp.json",
    bg: "#0F1218",
    drive: (i) => {
      step(i, 0.1);
      i.setInput("active", 2);
      step(i, 0.25);
    },
  },
  {
    label: "bell",
    sub: "128×128",
    file: "examples/ui-kit/bell.wisp.json",
    bg: "#0F1218",
    drive: (i) => {
      i.setInput("count", 3);
      i.fire("ring");
      step(i, 0.16);
    },
  },
  {
    label: "loaders",
    sub: "160×160",
    file: "examples/ui-kit/loaders.wisp.json",
    bg: "#0F1218",
    drive: (i) => {
      i.setInput("kind", 1);
      step(i, 0.6);
    },
  },
  {
    label: "menu-toggle",
    sub: "128×128",
    file: "examples/ui-kit/menu-toggle.wisp.json",
    bg: "#0F1218",
    drive: (i) => {
      i.setInput("open", true);
      step(i, 0.4);
    },
  },
];

const REUSABLE_EXAMPLES: CardSpec[] = [
  { label: "empty/nothing-found", sub: "empty-states · 360×300", file: "examples/empty-states/nothing-found.wisp.json", drive: (i) => { i.pointerMove(240, 120); step(i, 0.35); } },
  { label: "empty/inbox-zero", sub: "empty-states · 360×300", file: "examples/empty-states/inbox-zero.wisp.json", drive: (i) => { i.fire("celebrate"); step(i, 0.42); } },
  { label: "empty/offline", sub: "empty-states · 360×300", file: "examples/empty-states/offline.wisp.json", drive: (i) => { i.fire("retry"); step(i, 0.44); } },
  { label: "charts/bar-chart", sub: "charts · 480×300", file: "examples/charts/bar-chart.wisp.json", drive: (i) => { step(i, 1.1); } },
  { label: "charts/line-chart", sub: "charts · 480×300", file: "examples/charts/line-chart.wisp.json", drive: (i) => { step(i, 1.1); } },
  { label: "chat", sub: "examples/chat · 420×340", file: "examples/chat/chat.wisp.json", drive: (i) => { i.fire("send"); step(i, 1.0); i.fire("send"); step(i, 0.95); } },
  { label: "not-found (404)", sub: "examples/not-found · 480×340", file: "examples/not-found/not-found.wisp.json", drive: (i) => { i.pointerMove(360, 100); step(i, 0.6); } },
  { label: "pull-to-refresh", sub: "examples/pull-to-refresh · 360×340", file: "examples/pull-to-refresh/pull-to-refresh.wisp.json", drive: (i) => { i.setInput("pull", 0.88); step(i, 0.55); } },
  { label: "rating (5 stars)", sub: "examples/rating · 400×180", file: "examples/rating/rating.wisp.json", drive: (i) => { i.setInput("rating", 5); i.fire("burst"); step(i, 0.38); } },
  { label: "equalizer", sub: "examples/equalizer · 440×260", file: "examples/equalizer/equalizer.wisp.json", drive: (i) => { step(i, 0.65); } },
  { label: "landing-hero", sub: "examples/landing-hero · 640×360", file: "examples/landing-hero/landing-hero.wisp.json", drive: (i) => { i.fire("shoot"); step(i, 0.38); } },
];

const COOKBOOK_AND_HELLO: CardSpec[] = [
  { label: "eyes-follow", sub: "cookbook", file: "examples/cookbook/eyes-follow.wisp.json", drive: (i) => { i.pointerMove(280, 60); step(i, 0.5); } },
  { label: "ghost-wave", sub: "cookbook", file: "examples/cookbook/ghost-wave.wisp.json", drive: (i) => { i.fire("hi"); step(i, 0.35); } },
  { label: "sleepy-cat", sub: "cookbook", file: "examples/cookbook/sleepy-cat.wisp.json", drive: (i) => { step(i, 0.6); } },
  { label: "heart-burst", sub: "cookbook", file: "examples/cookbook/heart-burst.wisp.json", drive: (i) => { i.fire("pop"); step(i, 0.45); } },
  { label: "toggle-lamp", sub: "cookbook", file: "examples/cookbook/toggle-lamp.wisp.json", drive: (i) => { i.setInput("on", true); step(i, 0.4); } },
  { label: "pulse-button", sub: "cookbook", file: "examples/cookbook/pulse-button.wisp.json", drive: (i) => { i.pointerMove(160, 100); step(i, 0.35); } },
  { label: "check-draw", sub: "cookbook", file: "examples/cookbook/check-draw.wisp.json", drive: (i) => { i.fire("done"); step(i, 0.65); } },
  { label: "progress-ring-trim", sub: "cookbook", file: "examples/cookbook/progress-ring-trim.wisp.json", drive: (i) => { i.setInput("progress", 0.72); step(i, 0.5); } },
  { label: "progress-ring", sub: "cookbook", file: "examples/cookbook/progress-ring.wisp.json", drive: (i) => { i.setInput("p", 0.72); step(i, 0.5); } },
  { label: "spinner", sub: "cookbook", file: "examples/cookbook/spinner.wisp.json", drive: (i) => { step(i, 0.4); } },
  { label: "loader", sub: "cookbook", file: "examples/cookbook/loader.wisp.json", drive: (i) => { step(i, 0.5); } },
  { label: "counter", sub: "cookbook", file: "examples/cookbook/counter.wisp.json", drive: (i) => { i.setInput("value", 42); step(i, 0.25); } },
  { label: "text-stagger", sub: "cookbook", file: "examples/cookbook/text-stagger.wisp.json", drive: (i) => { i.fire("go"); step(i, 0.85); } },
  { label: "tab-bar (recipe)", sub: "cookbook", file: "examples/cookbook/tab-bar.wisp.json", drive: (i) => { i.setInput("tab", 1); step(i, 0.4); } },
  { label: "hello/ball", sub: "starter", file: "examples/hello/ball.wisp.json", drive: (i) => { i.pointerMove(300, 140); step(i, 0.6); } },
  { label: "hello/eyes", sub: "starter", file: "examples/hello/eyes.wisp.json", drive: (i) => { i.pointerMove(320, 90); step(i, 0.5); } },
  { label: "hello/toggle", sub: "starter", file: "examples/hello/toggle.wisp.json", drive: (i) => { i.setInput("on", true); step(i, 0.4); } },
];

function drawRoundedRect(ctx: any, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawCard(ctx: any, card: CardSpec, x: number, y: number, w: number, h: number, labelH: number) {
  const { inst, bg } = load(card.file);
  card.drive(inst);
  const dl = inst.displayList();

  const stageH = h - labelH;
  const cardRadius = 12;

  ctx.save();
  drawRoundedRect(ctx, x, y, w, h, cardRadius);
  ctx.fillStyle = "#141923";
  ctx.fill();
  ctx.clip();

  // Stage area background
  const stageBg = card.bg ?? bg ?? "#0F1218";
  ctx.fillStyle = stageBg;
  ctx.fillRect(x, y, w, stageH);

  // Render Wisp artboard fitted cleanly into stage
  const pad = card.bg ? 12 : 4;
  const fit = Math.min((w - pad * 2) / dl.width, (stageH - pad * 2) / dl.height);
  const raster = renderToCanvas(dl, { scale: Math.max(1, fit * 2) });
  const dw = dl.width * fit;
  const dh = dl.height * fit;
  ctx.drawImage(raster, x + (w - dw) / 2, y + (stageH - dh) / 2, dw, dh);

  // Footer strip
  ctx.fillStyle = "#161C28";
  ctx.fillRect(x, y + stageH, w, labelH);
  ctx.strokeStyle = "rgba(143, 157, 184, 0.16)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x, y + stageH + 0.5);
  ctx.lineTo(x + w, y + stageH + 0.5);
  ctx.stroke();

  ctx.fillStyle = "#F4F7FC";
  ctx.font = labelH >= 42
    ? "600 14px -apple-system, BlinkMacSystemFont, Inter, sans-serif"
    : "600 12px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(card.label, x + 12, y + stageH + (labelH >= 42 ? 16 : 13));

  ctx.fillStyle = "#8F9DB8";
  ctx.font = labelH >= 42
    ? "400 11px ui-monospace, SFMono-Regular, Menlo, monospace"
    : "400 10px -apple-system, BlinkMacSystemFont, Inter, sans-serif";
  ctx.fillText(card.sub, x + 12, y + stageH + (labelH >= 42 ? 33 : 27));

  ctx.restore();

  // Outer crisp border
  drawRoundedRect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, cardRadius);
  ctx.strokeStyle = "rgba(143, 157, 184, 0.22)";
  ctx.lineWidth = 1;
  ctx.stroke();
}

const W = 1440;
const PAD = 32;
const GAP = 16;

// Section geometry
const headerH = 84;
const secTitleH = 34;

// Row 1: 5 flagships & proofs
const flagW = Math.floor((W - PAD * 2 - GAP * (FLAGSHIPS.length - 1)) / FLAGSHIPS.length);
const flagH = 290;

// Row 2: 9 UI kit (single clean row of 9? No, 3x3 or 5+4 or 9 cols? 9 cols at 140px is cramped for slider/tab-bar! Let's do 2 rows: 5 on row 1, 4 on row 2 — or 3 rows of 3? 5 + 4 or 3x3 at compact 116px height!)
// Even cleaner: 9 UI kit in 2 rows: Row A (5 square/compact: like-button, toggle, checkbox, bell, menu-toggle) + Row B (4 wider/detailed: download-button, slider, tab-bar, loaders)
const uiRow1Count = 5;
const uiRow2Count = 4;
const uiCardH = 140;

// Row 3: 11 Reusable Product Examples (2 rows: 6 on row 1, 5 on row 2)
const reCols1 = 6;
const reCols2 = 5;
const reCardH = 152;

// Row 4: 17 cookbook + starters in 3 rows of 6 (18 slots, last slot clean summary badge!)
const cbCols = 6;
const cbRows = 3;
const cbW = Math.floor((W - PAD * 2 - GAP * (cbCols - 1)) / cbCols);
const cbH = 138;

const yFlagTitle = headerH + 8;
const yFlag = yFlagTitle + secTitleH;

const yUiTitle = yFlag + flagH + 26;
const yUiRow1 = yUiTitle + secTitleH;
const yUiRow2 = yUiRow1 + uiCardH + GAP;

const yReTitle = yUiRow2 + uiCardH + 26;
const yReRow1 = yReTitle + secTitleH;
const yReRow2 = yReRow1 + reCardH + GAP;

const yCbTitle = yReRow2 + reCardH + 26;
const yCb = yCbTitle + secTitleH;

const H = yCb + cbRows * cbH + (cbRows - 1) * GAP + PAD;

const canvas = createCanvas(W, H);
const ctx = canvas.getContext("2d");

// Canvas background
ctx.fillStyle = "#0B0E14";
ctx.fillRect(0, 0, W, H);

// Header
ctx.fillStyle = "#F4F7FC";
ctx.font = "700 28px -apple-system, BlinkMacSystemFont, Inter, sans-serif";
ctx.textAlign = "left";
ctx.textBaseline = "top";
ctx.fillText("Wisp Example Gallery", PAD, 22);

ctx.fillStyle = "#8F9DB8";
ctx.font = "400 14px -apple-system, BlinkMacSystemFont, Inter, sans-serif";
ctx.fillText(
  "42 interactive vector documents — characters, product scenes, UI kit controls, reusable widgets, cookbook recipes & starters — rendered directly by Wisp",
  PAD,
  56,
);

function sectionHeading(title: string, y: number) {
  ctx.fillStyle = "#8290FF";
  ctx.font = "700 12px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(title.toUpperCase(), PAD, y + 14);
}

// 1. Flagships & Proofs
sectionHeading("Flagship Scenes & Product Proofs (5)", yFlagTitle);
for (let i = 0; i < FLAGSHIPS.length; i++) {
  drawCard(ctx, FLAGSHIPS[i], PAD + i * (flagW + GAP), yFlag, flagW, flagH, 48);
}

// 2. UI Kit
sectionHeading("UI Kit — Transparent Controls on Dark Surface (9)", yUiTitle);
const uiRow1 = [UI_KIT[0], UI_KIT[1], UI_KIT[2], UI_KIT[6], UI_KIT[8]];
const uiRow2 = [UI_KIT[3], UI_KIT[4], UI_KIT[5], UI_KIT[7]];

const uiW1 = Math.floor((W - PAD * 2 - GAP * (uiRow1Count - 1)) / uiRow1Count);
for (let i = 0; i < uiRow1.length; i++) {
  drawCard(ctx, uiRow1[i], PAD + i * (uiW1 + GAP), yUiRow1, uiW1, uiCardH, 38);
}
const uiW2 = Math.floor((W - PAD * 2 - GAP * (uiRow2Count - 1)) / uiRow2Count);
for (let i = 0; i < uiRow2.length; i++) {
  drawCard(ctx, uiRow2[i], PAD + i * (uiW2 + GAP), yUiRow2, uiW2, uiCardH, 38);
}

// 3. Reusable Product Examples (11)
sectionHeading("Reusable Product Examples — Empty States, Charts, Chat, 404, Pull-to-Refresh, Rating, Equalizer & Hero (11)", yReTitle);
const reRow1 = REUSABLE_EXAMPLES.slice(0, 6);
const reRow2 = REUSABLE_EXAMPLES.slice(6);
const reW1 = Math.floor((W - PAD * 2 - GAP * (reCols1 - 1)) / reCols1);
for (let i = 0; i < reRow1.length; i++) {
  drawCard(ctx, reRow1[i], PAD + i * (reW1 + GAP), yReRow1, reW1, reCardH, 38);
}
const reW2 = Math.floor((W - PAD * 2 - GAP * (reCols2 - 1)) / reCols2);
for (let i = 0; i < reRow2.length; i++) {
  drawCard(ctx, reRow2[i], PAD + i * (reW2 + GAP), yReRow2, reW2, reCardH, 38);
}

// 4. Cookbook & Starters
sectionHeading("Cookbook Recipes (14) & Starters (3)", yCbTitle);
for (let i = 0; i < COOKBOOK_AND_HELLO.length; i++) {
  const r = Math.floor(i / cbCols);
  const c = i % cbCols;
  drawCard(ctx, COOKBOOK_AND_HELLO[i], PAD + c * (cbW + GAP), yCb + r * (cbH + GAP), cbW, cbH, 36);
}

// 18th slot: clean brand spec tile
{
  const r = 2;
  const c = 5;
  const x = PAD + c * (cbW + GAP);
  const y = yCb + r * (cbH + GAP);
  drawRoundedRect(ctx, x, y, cbW, cbH, 12);
  ctx.fillStyle = "#131926";
  ctx.fill();
  ctx.strokeStyle = "rgba(91, 108, 255, 0.35)";
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = "#8290FF";
  ctx.font = "700 13px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("*.wisp.json", x + cbW / 2, y + cbH / 2 - 18);

  ctx.fillStyle = "#DDE5F4";
  ctx.font = "500 11px -apple-system, BlinkMacSystemFont, Inter, sans-serif";
  ctx.fillText("One readable JSON file", x + cbW / 2, y + cbH / 2 + 4);
  ctx.fillStyle = "#8F9DB8";
  ctx.font = "400 10px -apple-system, BlinkMacSystemFont, Inter, sans-serif";
  ctx.fillText("TS · Rust/WASM · iOS · Android", x + cbW / 2, y + cbH / 2 + 22);
}

const outPath = resolve(OUT, "gallery.png");
writeFileSync(outPath, canvas.toBuffer("image/png"));
console.log(`✓ Wrote ${outPath} (${W}×${H})`);
