/**
 * Zero-dependency TrueType (`glyf`) font reader, template parser/evaluator,
 * and deterministic text layout engine (SPEC §18, 0.2 preview).
 *
 * Pure TypeScript with no Node or DOM APIs (SPEC §1.6).
 */
import type { PathSeg } from "./types.ts";
import { evalExpr, parseExpr, type ExprError, type ExprEvalEnv, type ExprNode } from "./expr.ts";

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

export interface FontParseError {
  ok: false;
  reason?: number;
  a?: string | number;
  b?: number;
  message: string;
}

const fontBad = (reason: number, a?: string | number, b?: number): FontParseError => ({
  ok: false,
  reason,
  a,
  b,
  message: `E181#${reason}`,
});

export function decodeBase64(
  input: string,
  maxBytes = MAX_FONT_BYTES,
): { ok: true; bytes: Uint8Array } | FontParseError {
  let cleanLen = 0;
  let padCount = 0;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    if (c === 32 || c === 9 || c === 10 || c === 13) continue;
    if (c === 61) {
      if (++padCount > 2) return fontBad(0);
      cleanLen++;
      continue;
    }
    if (padCount > 0 || c >= 128 || B64_LUT[c] < 0) return fontBad(1, i);
    cleanLen++;
  }
  if (cleanLen === 0 || (cleanLen & 3) !== 0) return fontBad(2);
  const outLen = (cleanLen / 4) * 3 - padCount;
  if (outLen > maxBytes) return fontBad(3, outLen, maxBytes);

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

function transformSegs(
  src: PathSeg[],
  a: number,
  b: number,
  c: number,
  d: number,
  tx: number,
  ty: number,
  out: PathSeg[],
): void {
  for (let i = 0; i < src.length; i++) {
    const s = src[i];
    if (s[0] === "Z") out.push(["Z"]);
    else if (s[0] === "C") {
      out.push([
        "C",
        a * s[1] + c * s[2] + tx,
        b * s[1] + d * s[2] + ty,
        a * s[3] + c * s[4] + tx,
        b * s[3] + d * s[4] + ty,
        a * s[5] + c * s[6] + tx,
        b * s[5] + d * s[6] + ty,
      ]);
    } else {
      out.push([s[0], a * s[1] + c * s[2] + tx, b * s[1] + d * s[2] + ty]);
    }
  }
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

export interface ParsedFont {
  readonly bytes: Uint8Array;
  readonly unitsPerEm: number;
  readonly numGlyphs: number;
  glyphIndex(codePoint: number): number;
  advanceWidth(gid: number): number;
  kerning(leftGid: number, rightGid: number): number;
  glyphOutline(gid: number): PathSeg[];
}

function createParsedFont(
  b: Uint8Array,
  unitsPerEm: number,
  numGlyphs: number,
  advances: Uint16Array,
  locaOffsets: Uint32Array,
  glyfOffset: number,
  glyfLength: number,
  cmap: ParsedCmap,
  kernPairs: Map<number, number>,
): ParsedFont {
  const glyphCache = new Map<number, PathSeg[]>();

  const decodeSimple = (off: number, limit: number, numContours: number): PathSeg[] => {
    if (numContours === 0 || off + numContours * 2 + 2 > limit) return [];
    const endPts = new Uint16Array(numContours);
    let maxPt = -1;
    for (let i = 0; i < numContours; i++) {
      const ep = u16(b, off);
      off += 2;
      if (ep < maxPt) return [];
      endPts[i] = maxPt = ep;
    }
    const numPts = maxPt + 1;
    if (numPts <= 0) return [];
    off += 2 + u16(b, off);
    if (off > limit) return [];

    const flags = new Uint8Array(numPts);
    for (let i = 0; i < numPts; ) {
      if (off >= limit) return [];
      const fl = b[off++];
      flags[i++] = fl;
      if (fl & 8) {
        if (off >= limit) return [];
        const rep = b[off++];
        for (let r = 0; r < rep && i < numPts; r++) flags[i++] = fl;
      }
    }

    const readCoords = (shortBit: number, sameBit: number): Int32Array | null => {
      const arr = new Int32Array(numPts);
      let acc = 0;
      for (let i = 0; i < numPts; i++) {
        const fl = flags[i];
        if (fl & shortBit) {
          if (off >= limit) return null;
          const d = b[off++];
          acc += fl & sameBit ? d : -d;
        } else if (!(fl & sameBit)) {
          if (off + 2 > limit) return null;
          acc += i16(b, off);
          off += 2;
        }
        arr[i] = acc;
      }
      return arr;
    };
    const xs = readCoords(2, 16);
    const ys = xs ? readCoords(4, 32) : null;
    if (!xs || !ys) return [];

    const segs: PathSeg[] = [];
    const emitQuad = (x0: number, y0: number, qx: number, qy: number, x1: number, y1: number) => {
      segs.push([
        "C",
        x0 + (2 / 3) * (qx - x0),
        y0 + (2 / 3) * (qy - y0),
        x1 + (2 / 3) * (qx - x1),
        y1 + (2 / 3) * (qy - y1),
        x1,
        y1,
      ]);
    };

    let contourStart = 0;
    for (let c = 0; c < numContours; c++) {
      const contourEnd = endPts[c];
      if (contourEnd - contourStart + 1 <= 0) { contourStart = contourEnd + 1; continue; }
      const firstOn = (flags[contourStart] & 1) !== 0;
      const lastOn = (flags[contourEnd] & 1) !== 0;
      let sx: number, sy: number, iterStart: number, iterEnd: number;
      if (firstOn) {
        sx = xs[contourStart]; sy = ys[contourStart]; iterStart = contourStart + 1; iterEnd = contourEnd;
      } else if (lastOn) {
        sx = xs[contourEnd]; sy = ys[contourEnd]; iterStart = contourStart; iterEnd = contourEnd - 1;
      } else {
        sx = (xs[contourEnd] + xs[contourStart]) / 2; sy = (ys[contourEnd] + ys[contourStart]) / 2;
        iterStart = contourStart; iterEnd = contourEnd;
      }
      segs.push(["M", sx, sy]);
      let cx = sx, cy = sy, hasOff = false, ox = 0, oy = 0;
      for (let i = iterStart; i <= iterEnd; i++) {
        const px = xs[i], py = ys[i];
        if (flags[i] & 1) {
          if (hasOff) { emitQuad(cx, cy, ox, oy, px, py); hasOff = false; }
          else segs.push(["L", px, py]);
          cx = px; cy = py;
        } else {
          if (hasOff) {
            const mx = (ox + px) / 2, my = (oy + py) / 2;
            emitQuad(cx, cy, ox, oy, mx, my);
            cx = mx; cy = my;
          }
          ox = px; oy = py; hasOff = true;
        }
      }
      if (hasOff) emitQuad(cx, cy, ox, oy, sx, sy);
      segs.push(["Z"]);
      contourStart = contourEnd + 1;
    }
    return segs;
  };

  const decodeComposite = (off: number, limit: number, depth: number): PathSeg[] => {
    const segs: PathSeg[] = [];
    for (;;) {
      if (off + 4 > limit) break;
      const flags = u16(b, off);
      const childGid = u16(b, off + 2);
      off += 4;
      let arg1 = 0, arg2 = 0;
      const argsAreXY = (flags & 2) !== 0;
      if (flags & 1) {
        if (off + 4 > limit) break;
        arg1 = argsAreXY ? i16(b, off) : u16(b, off);
        arg2 = argsAreXY ? i16(b, off + 2) : u16(b, off + 2);
        off += 4;
      } else {
        if (off + 2 > limit) break;
        const a1 = b[off++], a2 = b[off++];
        arg1 = argsAreXY && a1 >= 128 ? a1 - 256 : a1;
        arg2 = argsAreXY && a2 >= 128 ? a2 - 256 : a2;
      }
      let a = 1, bMat = 0, cMat = 0, d = 1;
      if (flags & 8) {
        if (off + 2 > limit) break;
        a = d = i16(b, off) / 16384;
        off += 2;
      } else if (flags & 64) {
        if (off + 4 > limit) break;
        a = i16(b, off) / 16384;
        d = i16(b, off + 2) / 16384;
        off += 4;
      } else if (flags & 128) {
        if (off + 8 > limit) break;
        a = i16(b, off) / 16384;
        bMat = i16(b, off + 2) / 16384;
        cMat = i16(b, off + 4) / 16384;
        d = i16(b, off + 6) / 16384;
        off += 8;
      }
      let dx = argsAreXY ? arg1 : 0, dy = argsAreXY ? arg2 : 0;
      if (argsAreXY && (flags & 0x0800) && !(flags & 0x1000)) {
        const sdx = a * dx + cMat * dy;
        dy = bMat * dx + d * dy;
        dx = sdx;
      }
      transformSegs(decodeGlyph(childGid, depth + 1), a, bMat, cMat, d, dx, dy, segs);
      if (!(flags & 32)) break;
    }
    return segs;
  };

  const decodeGlyph = (gid: number, depth: number): PathSeg[] => {
    if (depth > MAX_COMPOSITE_DEPTH || gid < 0 || gid >= numGlyphs) return [];
    const start = locaOffsets[gid], end = locaOffsets[gid + 1];
    if (end <= start || end > glyfLength) return [];
    const base = glyfOffset + start, limit = glyfOffset + end;
    if (base + 10 > limit) return [];
    const numContours = i16(b, base);
    return numContours >= 0 ? decodeSimple(base + 10, limit, numContours) : decodeComposite(base + 10, limit, depth);
  };

  return {
    bytes: b,
    unitsPerEm,
    numGlyphs,
    glyphIndex(codePoint: number): number {
      if (cmap.format === 12) {
        let lo = 0, hi = cmap.numGroups - 1;
        while (lo <= hi) {
          const mid = (lo + hi) >>> 1;
          const off = cmap.groupsOff + mid * 12;
          const start = u32(b, off), end = u32(b, off + 4);
          if (codePoint < start) hi = mid - 1;
          else if (codePoint > end) lo = mid + 1;
          else {
            const gid = u32(b, off + 8) + (codePoint - start);
            return gid < numGlyphs ? gid : 0;
          }
        }
        return 0;
      }
      if (codePoint > 0xffff) return 0;
      const { segCount, endCodeOff, startCodeOff, idDeltaOff, idRangeOff, tableEnd } = cmap;
      let lo = 0, hi = segCount - 1, seg = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >>> 1;
        if (codePoint <= u16(b, endCodeOff + mid * 2)) { seg = mid; hi = mid - 1; }
        else lo = mid + 1;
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
      return gid < numGlyphs ? gid : 0;
    },
    advanceWidth: (gid) => (gid < 0 || gid >= numGlyphs ? (advances[0] ?? 0) : advances[gid]),
    kerning: (l, r) => (kernPairs.size === 0 ? 0 : (kernPairs.get(l * 65536 + r) ?? 0)),
    glyphOutline(gid: number): PathSeg[] {
      const safeGid = gid >= 0 && gid < numGlyphs ? gid : 0;
      let segs = glyphCache.get(safeGid);
      if (!segs) glyphCache.set(safeGid, (segs = decodeGlyph(safeGid, 0)));
      return segs;
    },
  };
}

// ─────────────────────────── TrueType Font Parser + Cache ───────────────────────────

export type FontParseResult = { ok: true; font: ParsedFont } | FontParseError;

const parsedFontCache = new Map<string, FontParseResult>();

function parseCmapSubtable(b: Uint8Array, table: TableSlice): { ok: true; cmap: ParsedCmap } | FontParseError {
  if (table.length < 4) return fontBad(4);
  const numTables = u16(b, table.offset + 2);
  if (4 + numTables * 8 > table.length) return fontBad(5);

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

  if (bestOff < 0) return fontBad(6);

  const cmapEnd = table.offset + table.length;
  if (bestFmt === 12) {
    if (bestOff + 16 > cmapEnd) return fontBad(7);
    const subLen = u32(b, bestOff + 4);
    const numGroups = u32(b, bestOff + 12);
    if (bestOff + subLen > cmapEnd || 16 + numGroups * 12 > subLen) return fontBad(8);
    return { ok: true, cmap: { format: 12, numGroups, groupsOff: bestOff + 16 } };
  }

  if (bestOff + 14 > cmapEnd) return fontBad(9);
  const subLen = u16(b, bestOff + 2);
  const segCountX2 = u16(b, bestOff + 6);
  if (segCountX2 === 0 || (segCountX2 & 1) !== 0) return fontBad(10);
  const segCount = segCountX2 >>> 1;
  const endCodeOff = bestOff + 14;
  const startCodeOff = endCodeOff + segCountX2 + 2;
  const idDeltaOff = startCodeOff + segCountX2;
  const idRangeOff = idDeltaOff + segCountX2;
  const tableEnd = Math.min(cmapEnd, bestOff + subLen);
  if (idRangeOff + segCountX2 > tableEnd) return fontBad(11);
  return {
    ok: true,
    cmap: { format: 4, segCount, endCodeOff, startCodeOff, idDeltaOff, idRangeOff, tableEnd },
  };
}

function parseKernTable(b: Uint8Array, table: TableSlice | undefined): Map<number, number> {
  const pairs = new Map<number, number>();
  if (!table || table.length < 4) return pairs;
  const end = table.offset + table.length;
  const readPairs = (pOff: number, nPairs: number, next: number, override: boolean): void => {
    for (let p = 0; p < nPairs && pOff + 6 <= next; p++, pOff += 6) {
      const key = u16(b, pOff) * 65536 + u16(b, pOff + 2);
      const val = i16(b, pOff + 4);
      pairs.set(key, override ? val : (pairs.get(key) ?? 0) + val);
    }
  };
  if (u16(b, table.offset) === 0) {
    const nTables = u16(b, table.offset + 2);
    let off = table.offset + 4;
    for (let t = 0; t < nTables && off + 6 <= end; t++) {
      const len = u16(b, off + 2);
      const cov = u16(b, off + 4);
      const next = off + len;
      if (len < 6 || next > end) break;
      if (cov >>> 8 === 0 && (cov & 1) && !(cov & 6) && off + 14 <= next) {
        readPairs(off + 14, u16(b, off + 6), next, (cov & 8) !== 0);
      }
      off = next;
    }
  } else if (table.length >= 8 && u32(b, table.offset) === 0x00010000) {
    const nTables = u32(b, table.offset + 4);
    let off = table.offset + 8;
    for (let t = 0; t < nTables && off + 8 <= end; t++) {
      const len = u32(b, off);
      const cov = u16(b, off + 4);
      const next = off + len;
      if (len < 8 || next > end) break;
      if ((cov & 0xff) === 0 && !(cov & 0xe000) && off + 16 <= next) {
        readPairs(off + 16, u16(b, off + 8), next, false);
      }
      off = next;
    }
  }
  return pairs;
}

export function parseTrueTypeBytes(bytes: Uint8Array): FontParseResult {
  if (bytes.length > MAX_FONT_BYTES) return fontBad(12, bytes.length);
  if (bytes.length < 12) return fontBad(13);
  const sfnt = u32(bytes, 0);
  if (sfnt === 0x4f54544f) return fontBad(14);
  if (sfnt === 0x74746366) return fontBad(15);
  if (sfnt !== 0x00010000 && sfnt !== 0x74727565) return fontBad(16, sfnt);

  const numTables = u16(bytes, 4);
  if (numTables === 0 || 12 + numTables * 16 > bytes.length) return fontBad(17);

  const tables = new Map<string, TableSlice>();
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16;
    const tag = tagStr(bytes, rec);
    const offset = u32(bytes, rec + 8);
    const length = u32(bytes, rec + 12);
    if (offset + length > bytes.length) return fontBad(18, tag);
    tables.set(tag, { offset, length });
  }

  if (tables.has("fvar")) return fontBad(19);
  if (tables.has("CFF ") || tables.has("CFF2")) return fontBad(20);

  const req = ["head", "maxp", "hhea", "hmtx", "loca", "glyf", "cmap"];
  let missingMask = 0;
  for (let i = 0; i < 7; i++) {
    if (!tables.has(req[i])) missingMask |= 1 << i;
  }
  if (missingMask) return fontBad(21, missingMask);

  const head = tables.get("head")!;
  const maxp = tables.get("maxp")!;
  const hhea = tables.get("hhea")!;
  const hmtx = tables.get("hmtx")!;
  const loca = tables.get("loca")!;
  const glyf = tables.get("glyf")!;
  const cmapTable = tables.get("cmap")!;

  if (head.length < 54) return fontBad(22);
  const unitsPerEm = u16(bytes, head.offset + 18);
  const indexToLocFormat = i16(bytes, head.offset + 50);
  if (unitsPerEm === 0) return fontBad(23);
  if (indexToLocFormat !== 0 && indexToLocFormat !== 1) return fontBad(24, indexToLocFormat);

  if (maxp.length < 6) return fontBad(25);
  const numGlyphs = u16(bytes, maxp.offset + 4);
  if (numGlyphs === 0) return fontBad(26);

  if (hhea.length < 36) return fontBad(27);
  const numberOfHMetrics = u16(bytes, hhea.offset + 34);
  if (numberOfHMetrics === 0 || numberOfHMetrics > numGlyphs) return fontBad(28, numberOfHMetrics, numGlyphs);
  if (hmtx.length < numberOfHMetrics * 4) return fontBad(29);
  const advances = new Uint16Array(numGlyphs);
  for (let i = 0; i < numberOfHMetrics; i++) advances[i] = u16(bytes, hmtx.offset + i * 4);
  advances.fill(advances[numberOfHMetrics - 1], numberOfHMetrics);

  const locaEntrySize = indexToLocFormat === 0 ? 2 : 4;
  if (loca.length < (numGlyphs + 1) * locaEntrySize) return fontBad(30);
  const locaOffsets = new Uint32Array(numGlyphs + 1);
  for (let i = 0; i <= numGlyphs; i++) {
    const off = indexToLocFormat === 0 ? u16(bytes, loca.offset + i * 2) * 2 : u32(bytes, loca.offset + i * 4);
    if (off > glyf.length || (i > 0 && off < locaOffsets[i - 1])) return fontBad(31);
    locaOffsets[i] = off;
  }

  const cmapRes = parseCmapSubtable(bytes, cmapTable);
  if (!cmapRes.ok) return cmapRes;

  return {
    ok: true,
    font: createParsedFont(
      bytes,
      unitsPerEm,
      numGlyphs,
      advances,
      locaOffsets,
      glyf.offset,
      glyf.length,
      cmapRes.cmap,
      parseKernTable(bytes, tables.get("kern")),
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

export interface TemplateParseError {
  ok: false;
  offset: number;
  reason?: number;
  a?: string | number;
  b?: number;
  exprError?: ExprError;
  message: string;
}

export type TemplateParseResult = { ok: true; parts: TemplatePart[] } | TemplateParseError;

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
        return { ok: false, offset: i, reason: 0, message: `E150@${i}` };
      }

      const inner = template.slice(exprStart, j);
      const { exprStr, decimals, invalidSpec } = splitFormatSpec(inner);
      if (invalidSpec) {
        return { ok: false, offset: exprStart, reason: 1, a: inner, b: i, message: `E150@${exprStart}` };
      }
      if (exprStr.trim().length === 0) {
        return { ok: false, offset: exprStart, reason: 2, a: i, message: `E150@${exprStart}` };
      }
      const parsed = parseExpr(exprStr);
      if (!parsed.ok) {
        const off = exprStart + parsed.error.column - 1;
        return { ok: false, offset: off, reason: 3, exprError: parsed.error, message: `E150@${off}` };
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
  maxWidth?: number;
}

/**
 * Lay out `text` using SPEC §18 rules (including optional `maxWidth` shrink-to-fit)
 * into normalized `PathSeg[]` in node local space (y-down) plus the fitted font size.
 */
export function layoutText(
  font: ParsedFont,
  text: string,
  opts: TextLayoutOptions,
): { segs: PathSeg[]; fitSize: number } {
  const { size, atX, atY, align, letterSpacing, lineHeight, maxWidth } = opts;
  if (size <= 0 || text.length === 0) return { segs: [], fitSize: size };
  const lines = text.split("\n");
  const lineGids: number[][] = [];
  let fitSize = size;

  if (maxWidth !== undefined) {
    let minFit = Infinity;
    for (let li = 0; li < lines.length; li++) {
      const gids: number[] = [];
      for (const ch of lines[li]) gids.push(font.glyphIndex(ch.codePointAt(0)!));
      lineGids.push(gids);
      if (gids.length === 0) continue;
      let advUnits = 0;
      for (let gi = 0; gi < gids.length; gi++) {
        if (gi > 0) advUnits += font.kerning(gids[gi - 1], gids[gi]);
        advUnits += font.advanceWidth(gids[gi]);
      }
      const a = advUnits / font.unitsPerEm;
      if (a > 0) {
        const cand = (maxWidth - letterSpacing * (gids.length - 1)) / a;
        if (cand < minFit) minFit = cand;
      }
    }
    if (minFit < fitSize) fitSize = minFit > 0 ? minFit : 0;
  }

  if (fitSize <= 0) return { segs: [], fitSize: 0 };

  const scale = fitSize / font.unitsPerEm;
  const out: PathSeg[] = [];

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    if (line.length === 0) continue;

    let gids: number[];
    if (lineGids.length > 0) {
      gids = lineGids[li];
    } else {
      gids = [];
      for (const ch of line) gids.push(font.glyphIndex(ch.codePointAt(0)!));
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
    const baselineY = atY + li * fitSize * lineHeight;

    for (let gi = 0; gi < gids.length; gi++) {
      const outline = font.glyphOutline(gids[gi]);
      if (outline.length > 0) {
        transformSegs(outline, scale, 0, 0, -scale, startX + glyphX[gi], baselineY, out);
      }
    }
  }

  return { segs: out, fitSize };
}

/**
 * Lay out `text` using SPEC §18 simple rules into one normalized `PathSeg[]`
 * in node local space (y-down). When `fitOut` is given, writes the fitted font
 * size (`fitSize`) to `fitOut.fitSize`.
 */
export function layoutTextToSegs(
  font: ParsedFont,
  text: string,
  opts: TextLayoutOptions,
  fitOut?: { fitSize?: number },
): PathSeg[] {
  const res = layoutText(font, text, opts);
  if (fitOut) fitOut.fitSize = res.fitSize;
  return res.segs;
}
