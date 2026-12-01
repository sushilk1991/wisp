/**
 * The bone overlay: every bone drawn as a kite from its pivot to its tip, over the picture.
 * It is how an author (or an agent looking at a sheet) sees where the bones really are.
 * Sizes are in canvas pixels, so the overlay reads the same at any scale.
 */
import type { BoneInfo, Mat } from "../core/types.ts";

/** The part of a 2D context the overlay needs; a browser or node canvas context fits. */
export interface BoneOverlayCtx {
  save(): void;
  restore(): void;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  closePath(): void;
  arc(x: number, y: number, r: number, a0: number, a1: number): void;
  fill(): void;
  stroke(): void;
  fillText?(text: string, x: number, y: number): void;
  strokeText?(text: string, x: number, y: number): void;
  fillStyle: unknown;
  strokeStyle: unknown;
  globalAlpha: number;
  lineWidth: number;
  lineJoin: string;
  font?: string;
  textBaseline?: string;
}

export interface BoneOverlayOptions {
  /** Write each bone's id beside it. Default true. */
  labels?: boolean;
  /** Ids to draw in the accent colour (e.g. the bones of a selected skin). */
  highlight?: ReadonlySet<string>;
  /** Size of the overlay's own marks, in canvas pixels per unit. Default 1; pass the device pixel ratio or the render scale. */
  unit?: number;
}

const INK = "#10131a";
const BODY = "#ffffff";
const ACCENT = "#ffd23f";

/** Draw `bones` (artboard coordinates, as `instance.bones()` returns them) through `mat` onto `ctx`. */
export function drawBones(ctx: BoneOverlayCtx, bones: readonly BoneInfo[], mat: Mat, opts: BoneOverlayOptions = {}): void {
  if (bones.length === 0) return;
  const labels = opts.labels ?? true;
  const u = opts.unit !== undefined && opts.unit > 0 ? opts.unit : 1;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.lineJoin = "round";
  const px = (x: number, y: number): [number, number] => [mat[0] * x + mat[2] * y + mat[4], mat[1] * x + mat[3] * y + mat[5]];

  for (const b of bones) {
    const [ax, ay] = px(b.from[0], b.from[1]);
    const [bx, by] = px(b.to[0], b.to[1]);
    const dx = bx - ax, dy = by - ay;
    const len = Math.sqrt(dx * dx + dy * dy);
    if (!(len > 1e-6)) continue;
    const ux = dx / len, uy = dy / len;
    const half = Math.min(6 * u, Math.max(2 * u, len * 0.1));
    const sx = ax + ux * Math.min(len * 0.2, half * 2), sy = ay + uy * Math.min(len * 0.2, half * 2);
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(sx - uy * half, sy + ux * half);
    ctx.lineTo(bx, by);
    ctx.lineTo(sx + uy * half, sy - ux * half);
    ctx.closePath();
    ctx.globalAlpha = 0.8;
    ctx.fillStyle = opts.highlight?.has(b.id) ? ACCENT : BODY;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1.25 * u;
    ctx.strokeStyle = INK;
    ctx.stroke();
  }
  // Joints on top of every kite, so a chain reads as joints and links.
  for (const b of bones) {
    const [ax, ay] = px(b.from[0], b.from[1]);
    ctx.beginPath();
    ctx.arc(ax, ay, 2.75 * u, 0, Math.PI * 2);
    ctx.fillStyle = INK;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(ax, ay, 1.25 * u, 0, Math.PI * 2);
    ctx.fillStyle = BODY;
    ctx.fill();
  }
  if (labels && ctx.fillText) {
    ctx.font = `${Math.round(10 * u)}px sans-serif`;
    ctx.textBaseline = "middle";
    for (const b of bones) {
      const [ax, ay] = px(b.from[0], b.from[1]);
      const [bx, by] = px(b.to[0], b.to[1]);
      const dx = bx - ax, dy = by - ay;
      const len = Math.sqrt(dx * dx + dy * dy);
      if (!(len > 1e-6)) continue;
      // Beside the middle of the bone, on its left-hand side.
      const lx = (ax + bx) / 2 + (dy / len) * 9 * u, ly = (ay + by) / 2 - (dx / len) * 9 * u;
      const name = b.id.slice(b.id.lastIndexOf("/") + 1);
      if (ctx.strokeText) {
        ctx.lineWidth = 3 * u;
        ctx.strokeStyle = BODY;
        ctx.strokeText(name, lx, ly);
      }
      ctx.fillStyle = INK;
      ctx.fillText(name, lx, ly);
    }
  }
  ctx.restore();
}
