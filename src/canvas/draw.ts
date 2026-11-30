/**
 * Display-list renderer (SPEC §8). Works unchanged on a browser
 * CanvasRenderingContext2D and on @napi-rs/canvas: the context is typed
 * structurally and nothing DOM- or Node-specific is imported here.
 */
import type { DisplayList, Mat, PathSeg, ResolvedPaint, RGBA } from "../core/types.ts";

export interface GradientLike {
  addColorStop(offset: number, color: string): void;
}

/** The subset of CanvasRenderingContext2D the renderer needs. */
export interface CtxLike {
  save(): void;
  restore(): void;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  bezierCurveTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number): void;
  closePath(): void;
  fill(fillRule?: string): void;
  stroke(): void;
  clip(fillRule?: string): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  clearRect(x: number, y: number, w: number, h: number): void;
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): GradientLike;
  createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number): GradientLike;
  setLineDash?(dash: number[]): void;
  lineDashOffset?: number;
  fillStyle: unknown;
  strokeStyle: unknown;
  globalAlpha: number;
  globalCompositeOperation: string;
  lineWidth: number;
  lineCap: string;
  lineJoin: string;
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
}

export const IDENTITY: Mat = [1, 0, 0, 1, 0, 0];

/** Returns a · b (apply b first, then a), in setTransform order. */
export function multiplyMat(a: Mat, b: Mat): Mat {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

export type FitMode = "contain" | "cover" | "fill" | "none";

/** Transform that fits a listW×listH artboard into a canvasW×canvasH canvas, centered. */
export function fitTransform(listW: number, listH: number, canvasW: number, canvasH: number, fit: FitMode = "contain"): Mat {
  if (listW <= 0 || listH <= 0 || canvasW <= 0 || canvasH <= 0) return [...IDENTITY] as Mat;
  if (fit === "none") return [1, 0, 0, 1, (canvasW - listW) / 2, (canvasH - listH) / 2];
  if (fit === "fill") return [canvasW / listW, 0, 0, canvasH / listH, 0, 0];
  const s = fit === "cover" ? Math.max(canvasW / listW, canvasH / listH) : Math.min(canvasW / listW, canvasH / listH);
  return [s, 0, 0, s, (canvasW - listW * s) / 2, (canvasH - listH * s) / 2];
}

function css(c: RGBA): string {
  const r = Math.round(Math.max(0, Math.min(1, c[0])) * 255);
  const g = Math.round(Math.max(0, Math.min(1, c[1])) * 255);
  const b = Math.round(Math.max(0, Math.min(1, c[2])) * 255);
  return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, c[3]))})`;
}

function paintStyle(ctx: CtxLike, p: ResolvedPaint): unknown {
  if (p.type === "solid") return css(p.color);
  let g: GradientLike;
  if (p.type === "linear") {
    g = ctx.createLinearGradient(p.x1, p.y1, p.x2, p.y2);
  } else {
    g = ctx.createRadialGradient(p.fx, p.fy, 0, p.cx, p.cy, Math.max(0, p.r));
  }
  for (const s of p.stops) g.addColorStop(Math.max(0, Math.min(1, s.offset)), css(s.color));
  return g;
}

function buildPath(ctx: CtxLike, segs: PathSeg[]): void {
  ctx.beginPath();
  for (const s of segs) {
    switch (s[0]) {
      case "M": ctx.moveTo(s[1], s[2]); break;
      case "L": ctx.lineTo(s[1], s[2]); break;
      case "C": ctx.bezierCurveTo(s[1], s[2], s[3], s[4], s[5], s[6]); break;
      case "Z": ctx.closePath(); break;
    }
  }
}

/**
 * Draw a display list. `view` is an optional transform applied on top of
 * every op's own transform (e.g. from fitTransform); default identity.
 * The artboard background (when non-null) is painted under `view` first.
 * The caller's context state is preserved (wrapped in save/restore).
 */
export function drawDisplayList(ctx: CtxLike, list: DisplayList, view: Mat = IDENTITY): void {
  ctx.save();
  try {
    if (list.background) {
      ctx.setTransform(view[0], view[1], view[2], view[3], view[4], view[5]);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
      ctx.shadowColor = "rgba(0,0,0,0)";
      ctx.shadowBlur = 0;
      ctx.fillStyle = css(list.background);
      ctx.fillRect(0, 0, list.width, list.height);
    }
    for (const op of list.ops) {
      switch (op.op) {
        case "save":
          ctx.save();
          break;
        case "restore":
          ctx.restore();
          break;
        case "clip": {
          const m = multiplyMat(view, op.transform);
          ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
          buildPath(ctx, op.segs);
          ctx.clip(op.fillRule === "evenodd" ? "evenodd" : "nonzero");
          break;
        }
        case "path": {
          const m = multiplyMat(view, op.transform);
          ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
          buildPath(ctx, op.segs);
          ctx.globalAlpha = Math.max(0, Math.min(1, op.opacity));
          ctx.globalCompositeOperation = op.blend ?? "source-over";
          const hasShadow = !!op.shadow && op.shadow.color[3] > 0 && (op.shadow.blur > 0 || op.shadow.x !== 0 || op.shadow.y !== 0);
          const setShadow = (on: boolean) => {
            if (on && op.shadow) {
              ctx.shadowColor = css(op.shadow.color);
              ctx.shadowBlur = op.shadow.blur;
              ctx.shadowOffsetX = op.shadow.x;
              ctx.shadowOffsetY = op.shadow.y;
            } else {
              ctx.shadowColor = "rgba(0,0,0,0)";
              ctx.shadowBlur = 0;
              ctx.shadowOffsetX = 0;
              ctx.shadowOffsetY = 0;
            }
          };
          if (op.fill) {
            setShadow(hasShadow);
            ctx.fillStyle = paintStyle(ctx, op.fill);
            ctx.fill(op.fillRule === "evenodd" ? "evenodd" : "nonzero");
          }
          if (op.stroke) {
            // Shadow belongs to the fill pass when there is one; stroke-only shapes get it on the stroke.
            setShadow(hasShadow && !op.fill);
            if (op.strokeSegs) buildPath(ctx, op.strokeSegs);
            ctx.strokeStyle = css(op.stroke.color);
            ctx.lineWidth = op.stroke.width;
            ctx.lineCap = op.stroke.cap;
            ctx.lineJoin = op.stroke.join;
            if (ctx.setLineDash) ctx.setLineDash(op.stroke.dash ?? []);
            if ("lineDashOffset" in ctx) ctx.lineDashOffset = op.stroke.dashOffset ?? 0;
            ctx.stroke();
          }
          break;
        }
      }
    }
  } finally {
    ctx.restore();
  }
}
