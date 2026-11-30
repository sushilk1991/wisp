/**
 * Zero-dependency TrueType (`glyf`) font reader, template parser/evaluator,
 * and deterministic text layout engine (SPEC §18, 0.2 preview).
 *
 * Pure TypeScript with no Node or DOM APIs (SPEC §1.6).
 */
import type { PathSeg } from "./types.ts";
import { evalExpr, parseExpr, type ExprEvalEnv, type ExprNode } from "./expr.ts";

/** SPEC §18: maximum decoded font size (2 MiB). */
export const MAX_FONT_BYTES = 2 * 1024 * 1024;
const MAX_COMPOSITE_DEPTH = 16;
const FONT_CACHE_LIMIT = 32;

// ─────────────────────────── Pure-JS Base64 Decoder ───────────────────────────

const B64_LUT = new Int16Array(128).fill(-1);
{
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  for (let i = 0; i < chars.length; i++) B64_LUT[chars.charCodeAt(i)] = i;
}

export function decodeBase64(
  input: string,
  maxBytes = MAX_FONT_BYTES,
): { ok: true; bytes: Uint8Array } | { ok: false; message: string } {
  // Count non-whitespace characters and validate alphabet/padding in one pre-pass
  let cleanLen = 0;
  let padCount = 0;
  let sawPad = false;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    if (c === 32 || c === 9 || c === 10 || c === 13) continue;
    if (c === 61) {
      sawPad = true;
      padCount++;
      if (padCount > 2) return { ok: false, message: "Invalid base64 padding." };
      cleanLen++;
      continue;
    }
    if (sawPad || c >= 128 || B64_LUT[c] < 0) {
      return { ok: false, message: `Invalid base64 character at offset ${i}.` };
    }
    cleanLen++;
  }
  if (cleanLen === 0 || cleanLen % 4 !== 0) {
    return { ok: false, message: "Base64 string length must be a non-zero multiple of 4." };
  }
  const outLen = (cleanLen / 4) * 3 - padCount;
  if (outLen > maxBytes) {
    return { ok: false, message: `Decoded font size (${outLen} bytes) exceeds 2 MiB limit (${maxBytes}).` };
  }

  const out = new Uint8Array(outLen);
  let outPos = 0;
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    if (c === 32 || c === 9 || c === 10 || c === 13 || c === 61) continue;
    acc = (acc << 6) | B64_LUT[c];
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      if (outPos < outLen) out[outPos++] = (acc >>> bits) & 0xff;
    }
  }
  return { ok: true, bytes: out };
}

// ─────────────────────────── Binary Reader Helpers ───────────────────────────

function u16(b: Uint8Array, o: number): number {
  return (b[o] << 8) | b[o + 1];
}

function i16(b: Uint8Array, o: number): number {
  const v = (b[o] << 8) | b[o + 1];
  return v >= 0x8000 ? v - 0x10000 : v;
}

function u32(b: Uint8Array, o: number): number {
  return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
}

function tagStr(b: Uint8Array, o: number): string {
  return String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
}

// ─────────────────────────── Parsed TrueType Font ───────────────────────────

interface TableSlice {
  offset: number;
  length: number;
}

interface CmapFormat4 {
  format: 4;
  segCount: number;
  endCodeOff: number;
  startCodeOff: number;
  idDeltaOff: number;
  idRangeOff: number;
  tableEnd: number;
}

interface CmapFormat12 {
  format: 12;
  numGroups: number;
  groupsOff: number;
}

type ParsedCmap = CmapFormat4 | CmapFormat12;

export class ParsedFont {
  readonly bytes: Uint8Array;
  readonly unitsPerEm: number;
  readonly numGlyphs: number;
  private readonly advances: Uint16Array;
  private readonly locaOffsets: Uint32Array;
  private readonly glyfOffset: number;
  private readonly glyfLength: number;
  private readonly cmap: ParsedCmap;
  private readonly kernPairs: Map<number, number>;
  private readonly glyphCache = new Map<number, PathSeg[]>();

  constructor(
    bytes: Uint8Array,
    unitsPerEm: number,
    numGlyphs: number,
    advances: Uint16Array,
    locaOffsets: Uint32Array,
    glyfOffset: number,
    glyfLength: number,
    cmap: ParsedCmap,
    kernPairs: Map<number, number>,
  ) {
    this.bytes = bytes;
    this.unitsPerEm = unitsPerEm;
    this.numGlyphs = numGlyphs;
    this.advances = advances;
    this.locaOffsets = locaOffsets;
    this.glyfOffset = glyfOffset;
    this.glyfLength = glyfLength;
    this.cmap = cmap;
    this.kernPairs = kernPairs;
  }

  /** Map a Unicode code point to a glyph index (0 if missing). */
  glyphIndex(codePoint: number): number {
    const b = this.bytes;
    if (this.cmap.format === 12) {
      const { numGroups, groupsOff } = this.cmap;
      let lo = 0;
      let hi = numGroups - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >>> 1;
        const off = groupsOff + mid * 12;
        const start = u32(b, off);
        const end = u32(b, off + 4);
        if (codePoint < start) hi = mid - 1;
        else if (codePoint > end) lo = mid + 1;
        else {
          const gid = u32(b, off + 8) + (codePoint - start);
          return gid < this.numGlyphs ? gid : 0;
        }
      }
      return 0;
    }

    // Format 4 (BMP only)
    if (codePoint > 0xffff) return 0;
    const { segCount, endCodeOff, startCodeOff, idDeltaOff, idRangeOff, tableEnd } = this.cmap;
    let lo = 0;
    let hi = segCount - 1;
    let seg = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const endCode = u16(b, endCodeOff + mid * 2);
      if (codePoint <= endCode) {
        seg = mid;
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }
    if (seg < 0) return 0;
    const startCode = u16(b, startCodeOff + seg * 2);
    if (codePoint < startCode) return 0;
    const idDelta = i16(b, idDeltaOff + seg * 2);
    const idRangeOffset = u16(b, idRangeOff + seg * 2);
    let gid: number;
    if (idRangeOffset === 0) {
      gid = (codePoint + idDelta) & 0xffff;
    } else {
      const addr = idRangeOff + seg * 2 + idRangeOffset + (codePoint - startCode) * 2;
      if (addr + 2 > tableEnd) return 0;
      const raw = u16(b, addr);
      if (raw === 0) return 0;
      gid = (raw + idDelta) & 0xffff;
    }
    return gid < this.numGlyphs ? gid : 0;
  }

  /** Horizontal advance width in font units. */
  advanceWidth(gid: number): number {
    if (gid < 0 || gid >= this.numGlyphs) return this.advances[0] ?? 0;
    return this.advances[gid];
  }

  /** Pair kerning value in font units from `kern` format 0 (0 if absent). */
  kerning(leftGid: number, rightGid: number): number {
    if (this.kernPairs.size === 0) return 0;
    return this.kernPairs.get(leftGid * 65536 + rightGid) ?? 0;
  }

  /** Cached glyph outline in font units (y-up, quadratic curves converted to cubics). */
  glyphOutline(gid: number): PathSeg[] {
    const safeGid = gid >= 0 && gid < this.numGlyphs ? gid : 0;
    const cached = this.glyphCache.get(safeGid);
    if (cached) return cached;
    const segs = this.decodeGlyph(safeGid, 0);
    this.glyphCache.set(safeGid, segs);
    return segs;
  }

  private decodeGlyph(gid: number, depth: number): PathSeg[] {
    if (depth > MAX_COMPOSITE_DEPTH || gid < 0 || gid >= this.numGlyphs) return [];
    const start = this.locaOffsets[gid];
    const end = this.locaOffsets[gid + 1];
    if (end <= start || end > this.glyfLength) return [];
    const base = this.glyfOffset + start;
    const limit = this.glyfOffset + end;
    if (base + 10 > limit) return [];

    const b = this.bytes;
    const numContours = i16(b, base);
    if (numContours >= 0) {
      return this.decodeSimpleGlyph(base + 10, limit, numContours);
    }
    return this.decodeCompositeGlyph(base + 10, limit, depth);
  }

  private decodeSimpleGlyph(off: number, limit: number, numContours: number): PathSeg[] {
    if (numContours === 0) return [];
    const b = this.bytes;
    if (off + numContours * 2 + 2 > limit) return [];

    const endPts = new Uint16Array(numContours);
    let maxPt = -1;
    for (let i = 0; i < numContours; i++) {
      const ep = u16(b, off);
      off += 2;
      if (ep < maxPt) return [];
      endPts[i] = ep;
      maxPt = ep;
    }
    const numPts = maxPt + 1;
    if (numPts <= 0) return [];

    const instructionLen = u16(b, off);
    off += 2 + instructionLen;
    if (off > limit) return [];

    // Flags
    const flags = new Uint8Array(numPts);
    for (let i = 0; i < numPts; ) {
      if (off >= limit) return [];
      const fl = b[off++];
      flags[i++] = fl;
      if ((fl & 0x08) !== 0) {
        if (off >= limit) return [];
        const rep = b[off++];
        for (let r = 0; r < rep && i < numPts; r++) flags[i++] = fl;
      }
    }

    // X coordinates (delta-encoded)
    const xs = new Int32Array(numPts);
    let x = 0;
    for (let i = 0; i < numPts; i++) {
      const fl = flags[i];
      if ((fl & 0x02) !== 0) {
        if (off >= limit) return [];
        const dx = b[off++];
        x += (fl & 0x10) !== 0 ? dx : -dx;
      } else if ((fl & 0x10) === 0) {
        if (off + 2 > limit) return [];
        x += i16(b, off);
        off += 2;
      }
      xs[i] = x;
    }

    // Y coordinates (delta-encoded)
    const ys = new Int32Array(numPts);
    let y = 0;
    for (let i = 0; i < numPts; i++) {
      const fl = flags[i];
      if ((fl & 0x04) !== 0) {
        if (off >= limit) return [];
        const dy = b[off++];
        y += (fl & 0x20) !== 0 ? dy : -dy;
      } else if ((fl & 0x20) === 0) {
        if (off + 2 > limit) return [];
        y += i16(b, off);
        off += 2;
      }
      ys[i] = y;
    }

    // Convert contours to normalized M/L/C/Z segments (matching path.ts quadratic-to-cubic)
    const segs: PathSeg[] = [];
    const emitQuad = (x0: number, y0: number, qx: number, qy: number, x1: number, y1: number) => {
      const c1x = x0 + (2 / 3) * (qx - x0);
      const c1y = y0 + (2 / 3) * (qy - y0);
      const c2x = x1 + (2 / 3) * (qx - x1);
      const c2y = y1 + (2 / 3) * (qy - y1);
      segs.push(["C", c1x, c1y, c2x, c2y, x1, y1]);
    };

    let contourStart = 0;
    for (let c = 0; c < numContours; c++) {
      const contourEnd = endPts[c];
      const count = contourEnd - contourStart + 1;
      if (count <= 0) {
        contourStart = contourEnd + 1;
        continue;
      }

      const firstOn = (flags[contourStart] & 0x01) !== 0;
      const lastOn = (flags[contourEnd] & 0x01) !== 0;

      let sx: number;
      let sy: number;
      let iterStart: number;
      let iterEnd: number;

      if (firstOn) {
        sx = xs[contourStart];
        sy = ys[contourStart];
        iterStart = contourStart + 1;
        iterEnd = contourEnd;
      } else if (lastOn) {
        sx = xs[contourEnd];
        sy = ys[contourEnd];
        iterStart = contourStart;
        iterEnd = contourEnd - 1;
      } else {
        sx = (xs[contourEnd] + xs[contourStart]) / 2;
        sy = (ys[contourEnd] + ys[contourStart]) / 2;
        iterStart = contourStart;
        iterEnd = contourEnd;
      }

      segs.push(["M", sx, sy]);
      let cx = sx;
      let cy = sy;
      let hasOff = false;
      let ox = 0;
      let oy = 0;

      for (let i = iterStart; i <= iterEnd; i++) {
        const px = xs[i];
        const py = ys[i];
        const on = (flags[i] & 0x01) !== 0;
        if (on) {
          if (hasOff) {
            emitQuad(cx, cy, ox, oy, px, py);
            hasOff = false;
          } else {
            segs.push(["L", px, py]);
          }
          cx = px;
          cy = py;
        } else {
          if (hasOff) {
            const mx = (ox + px) / 2;
            const my = (oy + py) / 2;
            emitQuad(cx, cy, ox, oy, mx, my);
            cx = mx;
            cy = my;
          }
          ox = px;
          oy = py;
          hasOff = true;
        }
      }

      if (hasOff) {
        emitQuad(cx, cy, ox, oy, sx, sy);
      }
      segs.push(["Z"]);
      contourStart = contourEnd + 1;
    }

    return segs;
  }

  private decodeCompositeGlyph(off: number, limit: number, depth: number): PathSeg[] {
    const b = this.bytes;
    const segs: PathSeg[] = [];

    for (;;) {
      if (off + 4 > limit) break;
      const flags = u16(b, off);
      const childGid = u16(b, off + 2);
      off += 4;

      let arg1 = 0;
      let arg2 = 0;
      const argsAreWords = (flags & 0x0001) !== 0;
      const argsAreXY = (flags & 0x0002) !== 0;
      if (argsAreWords) {
        if (off + 4 > limit) break;
        arg1 = argsAreXY ? i16(b, off) : u16(b, off);
        arg2 = argsAreXY ? i16(b, off + 2) : u16(b, off + 2);
        off += 4;
      } else {
        if (off + 2 > limit) break;
        const a1 = b[off++];
        const a2 = b[off++];
        arg1 = argsAreXY ? (a1 >= 128 ? a1 - 256 : a1) : a1;
        arg2 = argsAreXY ? (a2 >= 128 ? a2 - 256 : a2) : a2;
      }

      let a = 1;
      let bMat = 0;
      let cMat = 0;
      let d = 1;
      if ((flags & 0x0008) !== 0) {
        // WE_HAVE_A_SCALE
        if (off + 2 > limit) break;
        a = d = i16(b, off) / 16384;
        off += 2;
      } else if ((flags & 0x0040) !== 0) {
        // WE_HAVE_AN_X_AND_Y_SCALE
        if (off + 4 > limit) break;
        a = i16(b, off) / 16384;
        d = i16(b, off + 2) / 16384;
        off += 4;
      } else if ((flags & 0x0080) !== 0) {
        // WE_HAVE_A_TWO_BY_TWO: xscale, scale01, scale10, yscale
        if (off + 8 > limit) break;
        a = i16(b, off) / 16384;
        bMat = i16(b, off + 2) / 16384;
        cMat = i16(b, off + 4) / 16384;
        d = i16(b, off + 6) / 16384;
        off += 8;
      }

      let dx = argsAreXY ? arg1 : 0;
      let dy = argsAreXY ? arg2 : 0;
      // SCALED_COMPONENT_OFFSET (0x0800) scales the offset by the 2x2 matrix
      if (argsAreXY && (flags & 0x0800) !== 0 && (flags & 0x1000) === 0) {
        const sdx = a * dx + cMat * dy;
        const sdy = bMat * dx + d * dy;
        dx = sdx;
        dy = sdy;
      }

      const childSegs = this.decodeGlyph(childGid, depth + 1);
      for (let i = 0; i < childSegs.length; i++) {
        const s = childSegs[i];
        switch (s[0]) {
          case "M":
            segs.push(["M", a * s[1] + cMat * s[2] + dx, bMat * s[1] + d * s[2] + dy]);
            break;
          case "L":
            segs.push(["L", a * s[1] + cMat * s[2] + dx, bMat * s[1] + d * s[2] + dy]);
            break;
          case "C":
            segs.push([
              "C",
              a * s[1] + cMat * s[2] + dx,
              bMat * s[1] + d * s[2] + dy,
              a * s[3] + cMat * s[4] + dx,
              bMat * s[3] + d * s[4] + dy,
              a * s[5] + cMat * s[6] + dx,
              bMat * s[5] + d * s[6] + dy,
            ]);
            break;
          case "Z":
            segs.push(["Z"]);
            break;
        }
      }

      if ((flags & 0x0020) === 0) break; // MORE_COMPONENTS
    }

    return segs;
  }
}

// ─────────────────────────── TrueType Font Parser + Cache ───────────────────────────

export type FontParseResult = { ok: true; font: ParsedFont } | { ok: false; message: string };

const parsedFontCache = new Map<string, FontParseResult>();

function parseCmapSubtable(b: Uint8Array, table: TableSlice): { ok: true; cmap: ParsedCmap } | { ok: false; message: string } {
  if (table.length < 4) return { ok: false, message: "Truncated cmap table." };
  const numTables = u16(b, table.offset + 2);
  if (4 + numTables * 8 > table.length) return { ok: false, message: "Truncated cmap encoding records." };

  let bestScore = -1;
  let bestOff = -1;
  let bestFmt = -1;

  for (let i = 0; i < numTables; i++) {
    const rec = table.offset + 4 + i * 8;
    const platformId = u16(b, rec);
    const encodingId = u16(b, rec + 2);
    const relOff = u32(b, rec + 4);
    if (relOff + 2 > table.length) continue;
    const subOff = table.offset + relOff;
    const fmt = u16(b, subOff);
    if (fmt !== 4 && fmt !== 12) continue;

    let score = fmt === 12 ? 20 : 10;
    if (fmt === 12 && ((platformId === 3 && encodingId === 10) || (platformId === 0 && encodingId === 4))) {
      score = 100;
    } else if (
      fmt === 4 &&
      ((platformId === 3 && encodingId === 1) || (platformId === 0 && (encodingId === 3 || encodingId === 0)))
    ) {
      score = 80;
    }
    if (score > bestScore) {
      bestScore = score;
      bestOff = subOff;
      bestFmt = fmt;
    }
  }

  if (bestOff < 0) {
    return { ok: false, message: "Font cmap has no supported format 4 or format 12 Unicode subtable." };
  }

  const cmapEnd = table.offset + table.length;
  if (bestFmt === 12) {
    if (bestOff + 16 > cmapEnd) return { ok: false, message: "Truncated cmap format 12 subtable." };
    const subLen = u32(b, bestOff + 4);
    const numGroups = u32(b, bestOff + 12);
    if (bestOff + subLen > cmapEnd || 16 + numGroups * 12 > subLen) {
      return { ok: false, message: "Invalid cmap format 12 group bounds." };
    }
    return { ok: true, cmap: { format: 12, numGroups, groupsOff: bestOff + 16 } };
  }

  // Format 4
  if (bestOff + 14 > cmapEnd) return { ok: false, message: "Truncated cmap format 4 subtable." };
  const subLen = u16(b, bestOff + 2);
  const segCountX2 = u16(b, bestOff + 6);
  if (segCountX2 === 0 || (segCountX2 & 1) !== 0) {
    return { ok: false, message: "Invalid cmap format 4 segCountX2." };
  }
  const segCount = segCountX2 >>> 1;
  const endCodeOff = bestOff + 14;
  const startCodeOff = endCodeOff + segCountX2 + 2;
  const idDeltaOff = startCodeOff + segCountX2;
  const idRangeOff = idDeltaOff + segCountX2;
  const tableEnd = Math.min(cmapEnd, bestOff + subLen);
  if (idRangeOff + segCountX2 > tableEnd) {
    return { ok: false, message: "Truncated cmap format 4 segment arrays." };
  }
  return {
    ok: true,
    cmap: { format: 4, segCount, endCodeOff, startCodeOff, idDeltaOff, idRangeOff, tableEnd },
  };
}

function parseKernTable(b: Uint8Array, table: TableSlice | undefined): Map<number, number> {
  const pairs = new Map<number, number>();
  if (!table || table.length < 4) return pairs;
  const end = table.offset + table.length;
  const version16 = u16(b, table.offset);

  if (version16 === 0) {
    // OpenType / Windows kern v0
    const nTables = u16(b, table.offset + 2);
    let off = table.offset + 4;
    for (let t = 0; t < nTables; t++) {
      if (off + 6 > end) break;
      const len = u16(b, off + 2);
      const cov = u16(b, off + 4);
      const next = off + len;
      if (len < 6 || next > end) break;
      const fmt = cov >>> 8;
      const horizontal = (cov & 0x0001) !== 0;
      const minimum = (cov & 0x0002) !== 0;
      const crossStream = (cov & 0x0004) !== 0;
      const override = (cov & 0x0008) !== 0;
      if (fmt === 0 && horizontal && !minimum && !crossStream && off + 14 <= next) {
        const nPairs = u16(b, off + 6);
        let pOff = off + 14;
        for (let p = 0; p < nPairs && pOff + 6 <= next; p++, pOff += 6) {
          const left = u16(b, pOff);
          const right = u16(b, pOff + 2);
          const val = i16(b, pOff + 4);
          const key = left * 65536 + right;
          if (override) pairs.set(key, val);
          else pairs.set(key, (pairs.get(key) ?? 0) + val);
        }
      }
      off = next;
    }
  } else if (table.length >= 8 && u32(b, table.offset) === 0x00010000) {
    // Apple kern v1
    const nTables = u32(b, table.offset + 4);
    let off = table.offset + 8;
    for (let t = 0; t < nTables; t++) {
      if (off + 8 > end) break;
      const len = u32(b, off);
      const cov = u16(b, off + 4);
      const next = off + len;
      if (len < 8 || next > end) break;
      const fmt = cov & 0x00ff;
      const vertical = (cov & 0x8000) !== 0;
      const crossStream = (cov & 0x4000) !== 0;
      const variation = (cov & 0x2000) !== 0;
      if (fmt === 0 && !vertical && !crossStream && !variation && off + 16 <= next) {
        const nPairs = u16(b, off + 8);
        let pOff = off + 16;
        for (let p = 0; p < nPairs && pOff + 6 <= next; p++, pOff += 6) {
          const left = u16(b, pOff);
          const right = u16(b, pOff + 2);
          const val = i16(b, pOff + 4);
          const key = left * 65536 + right;
          pairs.set(key, (pairs.get(key) ?? 0) + val);
        }
      }
      off = next;
    }
  }
  return pairs;
}

export function parseTrueTypeBytes(bytes: Uint8Array): FontParseResult {
  if (bytes.length > MAX_FONT_BYTES) {
    return { ok: false, message: `Font size (${bytes.length} bytes) exceeds 2 MiB limit.` };
  }
  if (bytes.length < 12) {
    return { ok: false, message: "Font data is too short to be a valid TrueType file." };
  }
  const sfnt = u32(bytes, 0);
  if (sfnt === 0x4f54544f) {
    return { ok: false, message: "OpenType CFF ('OTTO') fonts are not supported; embed a TrueType ('glyf') font." };
  }
  if (sfnt === 0x74746366) {
    return { ok: false, message: "TrueType font collections ('ttcf') are not supported; embed a single .ttf font." };
  }
  if (sfnt !== 0x00010000 && sfnt !== 0x74727565) {
    return { ok: false, message: `Unsupported font header 0x${sfnt.toString(16)}; expected TrueType ('glyf') font.` };
  }

  const numTables = u16(bytes, 4);
  if (numTables === 0 || 12 + numTables * 16 > bytes.length) {
    return { ok: false, message: "Truncated TrueType table directory." };
  }

  const tables = new Map<string, TableSlice>();
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16;
    const tag = tagStr(bytes, rec);
    const offset = u32(bytes, rec + 8);
    const length = u32(bytes, rec + 12);
    if (offset + length > bytes.length) {
      return { ok: false, message: `Table "${tag}" extends beyond end of font.` };
    }
    tables.set(tag, { offset, length });
  }

  if (tables.has("fvar")) {
    return { ok: false, message: "Variable fonts ('fvar') are not supported; embed a static instance." };
  }
  if (tables.has("CFF ") || tables.has("CFF2")) {
    return { ok: false, message: "CFF outlines are not supported; embed a TrueType ('glyf') font." };
  }

  const head = tables.get("head");
  const maxp = tables.get("maxp");
  const hhea = tables.get("hhea");
  const hmtx = tables.get("hmtx");
  const loca = tables.get("loca");
  const glyf = tables.get("glyf");
  const cmapTable = tables.get("cmap");

  if (!head || !maxp || !hhea || !hmtx || !loca || !glyf || !cmapTable) {
    const missing = ["head", "maxp", "hhea", "hmtx", "loca", "glyf", "cmap"].filter((t) => !tables.has(t));
    return { ok: false, message: `Missing required TrueType table(s): ${missing.join(", ")}.` };
  }

  if (head.length < 54) return { ok: false, message: "Truncated head table." };
  const unitsPerEm = u16(bytes, head.offset + 18);
  const indexToLocFormat = i16(bytes, head.offset + 50);
  if (unitsPerEm === 0) return { ok: false, message: "Invalid unitsPerEm (0) in head table." };
  if (indexToLocFormat !== 0 && indexToLocFormat !== 1) {
    return { ok: false, message: `Invalid indexToLocFormat (${indexToLocFormat}) in head table.` };
  }

  if (maxp.length < 6) return { ok: false, message: "Truncated maxp table." };
  const numGlyphs = u16(bytes, maxp.offset + 4);
  if (numGlyphs === 0) return { ok: false, message: "Font contains 0 glyphs." };

  if (hhea.length < 36) return { ok: false, message: "Truncated hhea table." };
  const numberOfHMetrics = u16(bytes, hhea.offset + 34);
  if (numberOfHMetrics === 0 || numberOfHMetrics > numGlyphs) {
    return { ok: false, message: `Invalid numberOfHMetrics (${numberOfHMetrics}) for ${numGlyphs} glyphs.` };
  }
  if (hmtx.length < numberOfHMetrics * 4) return { ok: false, message: "Truncated hmtx table." };
  const advances = new Uint16Array(numGlyphs);
  for (let i = 0; i < numberOfHMetrics; i++) {
    advances[i] = u16(bytes, hmtx.offset + i * 4);
  }
  const lastAdv = advances[numberOfHMetrics - 1];
  for (let i = numberOfHMetrics; i < numGlyphs; i++) advances[i] = lastAdv;

  const locaEntrySize = indexToLocFormat === 0 ? 2 : 4;
  if (loca.length < (numGlyphs + 1) * locaEntrySize) {
    return { ok: false, message: "Truncated loca table." };
  }
  const locaOffsets = new Uint32Array(numGlyphs + 1);
  for (let i = 0; i <= numGlyphs; i++) {
    const off =
      indexToLocFormat === 0
        ? u16(bytes, loca.offset + i * 2) * 2
        : u32(bytes, loca.offset + i * 4);
    if (off > glyf.length || (i > 0 && off < locaOffsets[i - 1])) {
      return { ok: false, message: "Invalid loca glyph offset." };
    }
    locaOffsets[i] = off;
  }

  const cmapRes = parseCmapSubtable(bytes, cmapTable);
  if (!cmapRes.ok) return cmapRes;

  const kernPairs = parseKernTable(bytes, tables.get("kern"));

  return {
    ok: true,
    font: new ParsedFont(
      bytes,
      unitsPerEm,
      numGlyphs,
      advances,
      locaOffsets,
      glyf.offset,
      glyf.length,
      cmapRes.cmap,
      kernPairs,
    ),
  };
}

export function parseTrueTypeBase64(data: string): FontParseResult {
  const cached = parsedFontCache.get(data);
  if (cached) return cached;
  const decoded = decodeBase64(data, MAX_FONT_BYTES);
  const res: FontParseResult = decoded.ok ? parseTrueTypeBytes(decoded.bytes) : decoded;
  if (parsedFontCache.size >= FONT_CACHE_LIMIT) {
    const firstKey = parsedFontCache.keys().next().value;
    if (firstKey !== undefined) parsedFontCache.delete(firstKey);
  }
  parsedFontCache.set(data, res);
  return res;
}

// ─────────────────────────── Template Parsing & Evaluation ───────────────────────────

export type TemplatePart =
  | { kind: "literal"; text: string }
  | { kind: "expr"; source: string; ast: ExprNode; decimals?: number; offset: number; bareIdent?: string };

export type TemplateParseResult =
  | { ok: true; parts: TemplatePart[] }
  | { ok: false; offset: number; message: string };

/**
 * Split trailing `:N` format specifier (N in 0..6) from an expression inside `${...}`,
 * ignoring colons that belong to ternary `? ... : ...` expressions or quoted strings.
 */
function splitFormatSpec(inner: string): { exprStr: string; decimals?: number; invalidSpec?: boolean } {
  let depth = 0;
  let ternaryDepth = 0;
  let inQuote: string | null = null;
  let lastTopColon = -1;

  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (inQuote) {
      if (ch === "\\" && i + 1 < inner.length) {
        i++;
      } else if (ch === inQuote) {
        inQuote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      inQuote = ch;
    } else if (ch === "(") {
      depth++;
    } else if (ch === ")") {
      if (depth > 0) depth--;
    } else if (depth === 0) {
      if (ch === "?") {
        ternaryDepth++;
      } else if (ch === ":") {
        if (ternaryDepth > 0) {
          ternaryDepth--;
        } else {
          lastTopColon = i;
        }
      }
    }
  }

  if (lastTopColon < 0) return { exprStr: inner };
  const spec = inner.slice(lastTopColon + 1).trim();
  if (/^[0-6]$/.test(spec)) {
    return { exprStr: inner.slice(0, lastTopColon), decimals: Number(spec) };
  }
  return { exprStr: inner, invalidSpec: true };
}

/**
 * Parse a SPEC §18 text template (`${expr}`, `${expr:N}`, `$${` literal escape).
 * Parse errors report the character offset inside `template`.
 */
export function parseTextTemplate(template: string): TemplateParseResult {
  const parts: TemplatePart[] = [];
  let litBuf = "";
  const flushLit = () => {
    if (litBuf.length > 0) {
      parts.push({ kind: "literal", text: litBuf });
      litBuf = "";
    }
  };

  let i = 0;
  while (i < template.length) {
    if (template[i] === "$" && template[i + 1] === "$" && template[i + 2] === "{") {
      litBuf += "${";
      i += 3;
      continue;
    }
    if (template[i] === "$" && template[i + 1] === "{") {
      flushLit();
      const exprStart = i + 2;
      let j = exprStart;
      let inQuote: string | null = null;
      while (j < template.length) {
        const ch = template[j];
        if (inQuote) {
          if (ch === "\\" && j + 1 < template.length) j += 2;
          else {
            if (ch === inQuote) inQuote = null;
            j++;
          }
          continue;
        }
        if (ch === '"' || ch === "'") {
          inQuote = ch;
          j++;
        } else if (ch === "}") {
          break;
        } else {
          j++;
        }
      }
      if (j >= template.length || template[j] !== "}") {
        return { ok: false, offset: i, message: `Unclosed template "\${" at offset ${i}.` };
      }

      const inner = template.slice(exprStart, j);
      const { exprStr, decimals, invalidSpec } = splitFormatSpec(inner);
      if (invalidSpec) {
        return {
          ok: false,
          offset: exprStart,
          message: `Invalid template format specifier in "\${${inner}}" at offset ${i}; expected :0 through :6.`,
        };
      }
      if (exprStr.trim().length === 0) {
        return { ok: false, offset: exprStart, message: `Empty template expression at offset ${i}.` };
      }
      const parsed = parseExpr(exprStr);
      if (!parsed.ok) {
        return {
          ok: false,
          offset: exprStart + parsed.error.column - 1,
          message: `Template expression error at offset ${exprStart + parsed.error.column - 1}: ${parsed.error.message}`,
        };
      }
      const bareIdent =
        decimals === undefined && parsed.ast.kind === "ident" && exprStr === parsed.ast.name
          ? parsed.ast.name
          : undefined;
      parts.push({
        kind: "expr",
        source: exprStr,
        ast: parsed.ast,
        decimals,
        offset: exprStart,
        ...(bareIdent !== undefined ? { bareIdent } : {}),
      });
      i = j + 1;
      continue;
    }
    litBuf += template[i++];
  }
  flushLit();
  return { ok: true, parts };
}

export function formatTemplateNumber(val: number, decimals?: number): string {
  const n = Number.isFinite(val) ? val : 0;
  if (decimals !== undefined) {
    let s = n.toFixed(decimals);
    if (s === "-0" || /^-0\.0+$/.test(s)) s = s.slice(1);
    return s;
  }
  let s = n.toFixed(3);
  s = s.replace(/(\.\d*?[1-9])0+$/, "$1").replace(/\.0+$/, "");
  if (s === "-0") s = "0";
  return s;
}

export function evalTextTemplate(parts: TemplatePart[], env: ExprEvalEnv): string {
  if (parts.length === 0) return "";
  if (parts.length === 1 && parts[0].kind === "literal") return parts[0].text;
  let out = "";
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.kind === "literal") {
      out += p.text;
    } else if (p.bareIdent !== undefined && env.getStringInput) {
      const sv = env.getStringInput(p.bareIdent);
      if (sv !== undefined) {
        out += sv;
      } else {
        out += formatTemplateNumber(evalExpr(p.ast, env), p.decimals);
      }
    } else {
      out += formatTemplateNumber(evalExpr(p.ast, env), p.decimals);
    }
  }
  return out;
}

// ─────────────────────────── Text Layout → PathSeg[] ───────────────────────────

export interface TextLayoutOptions {
  size: number;
  atX: number;
  atY: number;
  align: "left" | "center" | "right";
  letterSpacing: number;
  lineHeight: number;
}

/**
 * Lay out `text` using SPEC §18 simple rules into one normalized `PathSeg[]`
 * in node local space (y-down).
 */
export function layoutTextToSegs(font: ParsedFont, text: string, opts: TextLayoutOptions): PathSeg[] {
  const { size, atX, atY, align, letterSpacing, lineHeight } = opts;
  if (size <= 0 || text.length === 0) return [];
  const scale = size / font.unitsPerEm;
  const lines = text.split("\n");
  const out: PathSeg[] = [];

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    if (line.length === 0) continue;

    const gids: number[] = [];
    for (const ch of line) {
      gids.push(font.glyphIndex(ch.codePointAt(0)!));
    }

    const glyphX = new Float64Array(gids.length);
    let penX = 0;
    for (let gi = 0; gi < gids.length; gi++) {
      if (gi > 0) {
        penX += font.kerning(gids[gi - 1], gids[gi]) * scale;
        penX += letterSpacing;
      }
      glyphX[gi] = penX;
      penX += font.advanceWidth(gids[gi]) * scale;
    }

    const lineWidth = penX;
    const startX =
      align === "center" ? atX - lineWidth / 2 : align === "right" ? atX - lineWidth : atX;
    const baselineY = atY + li * size * lineHeight;

    for (let gi = 0; gi < gids.length; gi++) {
      const outline = font.glyphOutline(gids[gi]);
      if (outline.length === 0) continue;
      const ox = startX + glyphX[gi];
      for (let si = 0; si < outline.length; si++) {
        const s = outline[si];
        switch (s[0]) {
          case "M":
            out.push(["M", ox + s[1] * scale, baselineY - s[2] * scale]);
            break;
          case "L":
            out.push(["L", ox + s[1] * scale, baselineY - s[2] * scale]);
            break;
          case "C":
            out.push([
              "C",
              ox + s[1] * scale,
              baselineY - s[2] * scale,
              ox + s[3] * scale,
              baselineY - s[4] * scale,
              ox + s[5] * scale,
              baselineY - s[6] * scale,
            ]);
            break;
          case "Z":
            out.push(["Z"]);
            break;
        }
      }
    }
  }

  return out;
}
