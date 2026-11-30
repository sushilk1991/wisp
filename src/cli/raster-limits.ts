/**
 * CLI raster caps, kept free of the canvas binding so commands that only need the limits
 * (and `reportError`, which recognises RasterLimitError) never load it.
 */
export const MAX_RASTER_DIM = 8192;
export const MAX_RASTER_PIXELS = 33_554_432;
export const DEFAULT_RASTER_HINT = "lower --scale or reduce the frame/artboard size";
export class RasterLimitError extends Error {
  constructor(message: string, public readonly hint: string = DEFAULT_RASTER_HINT) { super(message); }
}
/** Refuse absurd canvases before allocating them. */
export function checkRasterSize(width: number, height: number, hint?: string): void {
  if (width > MAX_RASTER_DIM || height > MAX_RASTER_DIM || width * height > MAX_RASTER_PIXELS) {
    throw new RasterLimitError(
      `raster ${width}x${height} exceeds the CLI limit (${MAX_RASTER_DIM}px per side, ${MAX_RASTER_PIXELS} pixels) — lower --scale or the frame count`,
      hint,
    );
  }
}
