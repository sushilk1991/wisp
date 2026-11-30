import { describe, it, expect } from "vitest";
import { createCanvas } from "@napi-rs/canvas";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { drawDisplayList, fitTransform, type CtxLike } from "../../src/canvas/draw.ts";
import { renderToPng } from "../../src/cli/raster.ts";
import type { DisplayList, DrawOp } from "../../src/core/types.ts";

const I: [number, number, number, number, number, number] = [1, 0, 0, 1, 0, 0];
type RGBA = [number, number, number, number];
const rect = (x: number, y: number, w: number, h: number): [string, number, number][] =>
  [["M", x, y], ["L", x + w, y], ["L", x + w, y + h], ["L", x, y + h], ["Z"]] as never;

function list(ops: DrawOp[], background: RGBA | null = [1, 1, 1, 1]): DisplayList {
  return { width: 100, height: 100, background, ops };
}
function probe(l: DisplayList) {
  const c = createCanvas(100, 100);
  const ctx = c.getContext("2d");
  drawDisplayList(ctx as unknown as CtxLike, l);
  return (x: number, y: number) => Array.from(ctx.getImageData(x, y, 1, 1).data);
}
const fillOp = (color: RGBA, extra: Partial<Extract<DrawOp, { op: "path" }>> = {}): DrawOp => ({
  op: "path", id: "r", segs: rect(10, 10, 40, 40) as never, transform: I, opacity: 1,
  fill: { type: "solid", color }, ...extra,
});

describe("renderer", () => {
  it("solid fill + background", () => {
    const px = probe(list([fillOp([1, 0, 0, 1])]));
    expect(px(30, 30)).toEqual([255, 0, 0, 255]);
    expect(px(90, 90)).toEqual([255, 255, 255, 255]);
  });

  it("transform moves the shape", () => {
    const px = probe(list([fillOp([0, 0, 1, 1], { transform: [1, 0, 0, 1, 40, 40] })]));
    expect(px(70, 70)).toEqual([0, 0, 255, 255]);
    expect(px(30, 30)).toEqual([255, 255, 255, 255]);
  });

  it("opacity blends over background", () => {
    const px = probe(list([fillOp([0, 0, 0, 1], { opacity: 0.5 })]));
    const p = px(30, 30);
    expect(p[0]).toBeGreaterThan(120); expect(p[0]).toBeLessThan(135);
  });

  it("linear gradient interpolates in local space", () => {
    const op = fillOp([0, 0, 0, 1], {
      fill: { type: "linear", x1: 10, y1: 10, x2: 50, y2: 10, stops: [{ offset: 0, color: [0, 0, 0, 1] }, { offset: 1, color: [1, 1, 1, 1] }] },
    });
    const px = probe(list([op]));
    expect(px(12, 30)[0]).toBeLessThan(40);
    expect(px(48, 30)[0]).toBeGreaterThan(215);
    expect(px(30, 30)[0]).toBeGreaterThan(100); expect(px(30, 30)[0]).toBeLessThan(155);
  });

  it("radial gradient: bright center", () => {
    const op = fillOp([0, 0, 0, 1], {
      fill: { type: "radial", cx: 30, cy: 30, r: 20, fx: 30, fy: 30, stops: [{ offset: 0, color: [1, 1, 1, 1] }, { offset: 1, color: [0, 0, 0, 1] }] },
    });
    const px = probe(list([op], [0, 0, 0, 1]));
    expect(px(30, 30)[0]).toBeGreaterThan(215);
    expect(px(48, 30)[0]).toBeLessThan(60);
  });

  it("clip keeps outside pixels at background, scoped by save/restore", () => {
    const ops: DrawOp[] = [
      { op: "save" },
      { op: "clip", segs: rect(0, 0, 50, 100) as never, transform: I, fillRule: "nonzero" },
      fillOp([1, 0, 0, 1], { segs: rect(0, 0, 100, 100) as never }),
      { op: "restore" },
      fillOp([0, 0, 1, 1], { segs: rect(60, 60, 20, 20) as never }),
    ];
    const px = probe(list(ops));
    expect(px(25, 50)).toEqual([255, 0, 0, 255]);
    expect(px(75, 25)).toEqual([255, 255, 255, 255]); // clipped away
    expect(px(70, 70)).toEqual([0, 0, 255, 255]); // after restore, draws fine
  });

  it("stroke draws outline only", () => {
    const op: DrawOp = {
      op: "path", id: "s", segs: rect(20, 20, 40, 40) as never, transform: I, opacity: 1,
      stroke: { color: [0, 0, 0, 1], width: 4, cap: "butt", join: "miter" },
    };
    const px = probe(list([op]));
    expect(px(20, 40)).toEqual([0, 0, 0, 255]);
    expect(px(40, 40)).toEqual([255, 255, 255, 255]);
  });

  it("strokeSegs trims only the stroke (never the fill) and dashOffset shifts dashes", () => {
    // Full rect fill (red) with trimmed stroke only along the top edge (x: 20..80, y: 20)
    const trimOp: DrawOp = {
      op: "path",
      id: "trimmed",
      segs: rect(20, 20, 60, 60) as never,
      strokeSegs: [["M", 20, 20], ["L", 80, 20]],
      transform: I,
      opacity: 1,
      fill: { type: "solid", color: [1, 0, 0, 1] },
      stroke: { color: [0, 0, 0, 1], width: 6, cap: "butt", join: "miter" },
    };
    const pxTrim = probe(list([trimOp]));
    expect(pxTrim(50, 20)).toEqual([0, 0, 0, 255]); // top edge stroked
    expect(pxTrim(50, 50)).toEqual([255, 0, 0, 255]); // interior filled
    expect(pxTrim(50, 80)).toEqual([255, 255, 255, 255]); // bottom edge NOT stroked (fill ends at y=80)

    // Horizontal dashed line [20, 20]: dashOffset=0 paints x=10 (dash) & skips x=30 (gap);
    // dashOffset=20 shifts by one dash so x=10 is gap & x=30 is dash!
    const mkDash = (dashOffset: number): DrawOp => ({
      op: "path",
      id: "d",
      segs: [["M", 0, 50], ["L", 100, 50]],
      transform: I,
      opacity: 1,
      stroke: { color: [0, 0, 0, 1], width: 6, cap: "butt", join: "miter", dash: [20, 20], dashOffset },
    });
    const px0 = probe(list([mkDash(0)]));
    expect(px0(10, 50)).toEqual([0, 0, 0, 255]);
    expect(px0(30, 50)).toEqual([255, 255, 255, 255]);

    const px20 = probe(list([mkDash(20)]));
    expect(px20(10, 50)).toEqual([255, 255, 255, 255]);
    expect(px20(30, 50)).toEqual([0, 0, 0, 255]);
  });

  it("draw order: later ops paint over earlier", () => {
    const px = probe(list([fillOp([1, 0, 0, 1]), fillOp([0, 1, 0, 1])]));
    expect(px(30, 30)).toEqual([0, 255, 0, 255]);
  });

  it("fitTransform contain/cover", () => {
    expect(fitTransform(100, 100, 200, 100, "contain")).toEqual([1, 0, 0, 1, 50, 0]);
    expect(fitTransform(100, 100, 200, 100, "cover")).toEqual([2, 0, 0, 2, 0, -50]);
    expect(fitTransform(100, 50, 200, 200, "fill")).toEqual([2, 0, 0, 4, 0, 0]);
  });

  it("renderToPng writes a smoke PNG", () => {
    const smoke = list([
      fillOp([1, 0.4, 0.2, 1]),
      fillOp([0.2, 0.6, 1, 0.8], { transform: [1, 0, 0, 1, 30, 30] }),
      { op: "path", id: "c", segs: [["M", 50, 15], ["C", 75, 15, 85, 35, 85, 50], ["C", 85, 70, 68, 85, 50, 85], ["C", 32, 85, 15, 70, 15, 50], ["C", 15, 35, 25, 15, 50, 15], ["Z"]] as never,
        transform: I, opacity: 0.55, fill: { type: "radial", cx: 50, cy: 45, r: 38, fx: 42, fy: 38, stops: [{ offset: 0, color: [1, 1, 0.6, 1] }, { offset: 1, color: [1, 0.55, 0.1, 1] }] },
        shadow: { color: [0, 0, 0, 0.35], blur: 6, x: 3, y: 5 } },
    ], [0.98, 0.95, 0.9, 1]);
    const buf = renderToPng(smoke, { scale: 4 });
    expect(buf.subarray(1, 4).toString("latin1")).toBe("PNG");
    const outDir = join(dirname(fileURLToPath(import.meta.url)), "out");
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, "smoke.png"), buf);
  });
});
