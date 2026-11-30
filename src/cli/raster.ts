/** Node rasterizer: display list → PNG via @napi-rs/canvas. */
import { deflateSync } from "node:zlib";
import { createCanvas, type Canvas } from "@napi-rs/canvas";
import type { DisplayList } from "../core/types.ts";
import { drawDisplayList, type CtxLike } from "../canvas/draw.ts";

export interface RasterOptions {
  scale?: number;
}

export { MAX_RASTER_DIM, MAX_RASTER_PIXELS, DEFAULT_RASTER_HINT, RasterLimitError, checkRasterSize } from "./raster-limits.ts";
import { checkRasterSize } from "./raster-limits.ts";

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

/**
 * PNG bytes for a canvas. A fully opaque canvas (every contact sheet: it has a solid
 * backdrop) is written as 8-bit RGB with zlib level 1, about five times faster than the
 * canvas binding's encoder at a similar size (a 1458×8120 sheet: 126 ms vs 677 ms).
 * Anything with transparency goes through the binding's own encoder unchanged.
 */
export function encodePng(canvas: Canvas): Buffer {
  const { width: w, height: h } = canvas;
  const rgba = canvas.getContext("2d").getImageData(0, 0, w, h).data;
  const stride = w * 3 + 1;
  const raw = Buffer.allocUnsafe(stride * h);
  let o = 0, i = 0;
  for (let y = 0; y < h; y++) {
    raw[o++] = 0; // filter: none
    for (let x = 0; x < w; x++, i += 4) {
      if (rgba[i + 3] !== 255) return canvas.toBuffer("image/png");
      raw[o++] = rgba[i]!; raw[o++] = rgba[i + 1]!; raw[o++] = rgba[i + 2]!;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit truecolour; compression, filter, interlace 0
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw, { level: 1 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function pngChunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "latin1");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

let CRC_TABLE: Uint32Array | undefined;
function crc32(buf: Uint8Array): number {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
