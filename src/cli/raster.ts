/** Node rasterizer: display list → PNG via @napi-rs/canvas. */
import { createCanvas } from "@napi-rs/canvas";
import type { DisplayList } from "../core/types.ts";
import { drawDisplayList, type CtxLike } from "../canvas/draw.ts";

export interface RasterOptions {
  scale?: number;
}

/** CLI raster caps: refuse absurd canvases before allocating them. */
export const MAX_RASTER_DIM = 8192;
export const MAX_RASTER_PIXELS = 33_554_432;
export const DEFAULT_RASTER_HINT = "lower --scale or reduce the frame/artboard size";
export class RasterLimitError extends Error {
  constructor(message: string, public readonly hint: string = DEFAULT_RASTER_HINT) { super(message); }
}
export function checkRasterSize(width: number, height: number, hint?: string): void {
  if (width > MAX_RASTER_DIM || height > MAX_RASTER_DIM || width * height > MAX_RASTER_PIXELS) {
    throw new RasterLimitError(
      `raster ${width}x${height} exceeds the CLI limit (${MAX_RASTER_DIM}px per side, ${MAX_RASTER_PIXELS} pixels) — lower --scale or the frame count`,
      hint,
    );
  }
}

/** Render a display list onto a fresh napi canvas (list size × scale). */
export function renderToCanvas(list: DisplayList, opts: RasterOptions = {}) {
  const scale = opts.scale && opts.scale > 0 ? opts.scale : 1;
  const w = Math.max(1, Math.round(list.width * scale));
  const h = Math.max(1, Math.round(list.height * scale));
  checkRasterSize(w, h);
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext("2d") as unknown as CtxLike;
  drawDisplayList(ctx, list, [scale, 0, 0, scale, 0, 0]);
  return canvas;
}

export function renderToPng(list: DisplayList, opts: RasterOptions = {}): Buffer {
  return renderToCanvas(list, opts).toBuffer("image/png");
}
