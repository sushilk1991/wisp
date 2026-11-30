/**
 * `wisp font embed` subsetter: a small TrueType (`glyf`) subsetter in pure
 * TypeScript, so embedding a font needs no Python and no FontTools.
 *
 * It keeps glyph 0, every requested glyph and the components of composite
 * glyphs; rebuilds `glyf`, `loca`, `hmtx`, `cmap` (format 4, format 12 when a
 * code point is outside the BMP) and a filtered `kern` format 0; fixes `head`,
 * `hhea` and `maxp`; and drops hinting (`fpgm`, `prep`, `cvt `) and every layout
 * table (`GSUB`, `GPOS`, `GDEF`, ...), which the 0.2 text preview never runs.
 *
 * Glyph ids are preserved (dropped glyphs become empty), so composite glyph
 * references, advances and kerning keep their original meaning and a subset
 * renders exactly like the full font (SPEC §18).
 */
import { parseTrueTypeBytes } from "../core/font.ts";

export class TrueTypeSubsetError extends Error {}

const TABLE_HEAD = 12;

interface TableRecord {
  tag: string;
  checksum: number;
  offset: number;
  length: number;
}

const u16 = (b: Uint8Array, o: number) => (b[o]! << 8) | b[o + 1]!;
const i16 = (b: Uint8Array, o: number) => {
  const v = u16(b, o);
  return v >= 0x8000 ? v - 0x10000 : v;
};
const u32 = (b: Uint8Array, o: number) => ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0;
const tagOf = (b: Uint8Array, o: number) => String.fromCharCode(b[o]!, b[o + 1]!, b[o + 2]!, b[o + 3]!);

function readDirectory(bytes: Uint8Array): Map<string, TableRecord> {
  if (bytes.length < 12) throw new TrueTypeSubsetError("Font data is too short to be a TrueType file.");
  const sfnt = u32(bytes, 0);
  if (sfnt !== 0x00010000 && sfnt !== 0x74727565) {
    throw new TrueTypeSubsetError("Only TrueType ('glyf') fonts can be subset; this header says something else.");
  }
  const numTables = u16(bytes, 4);
  if (numTables === 0 || TABLE_HEAD + numTables * 16 > bytes.length) {
    throw new TrueTypeSubsetError("Truncated TrueType table directory.");
  }
  const tables = new Map<string, TableRecord>();
  for (let i = 0; i < numTables; i++) {
    const rec = TABLE_HEAD + i * 16;
    const tag = tagOf(bytes, rec);
    const offset = u32(bytes, rec + 8);
    const length = u32(bytes, rec + 12);
    if (offset + length > bytes.length) throw new TrueTypeSubsetError(`Table "${tag}" extends beyond the end of the font.`);
    tables.set(tag, { tag, checksum: u32(bytes, rec + 4), offset, length });
  }
  return tables;
}

function need(tables: Map<string, TableRecord>, tag: string): TableRecord {
  const t = tables.get(tag);
  if (!t) throw new TrueTypeSubsetError(`Font is missing the required "${tag}" table.`);
  return t;
}

const pad4 = (n: number) => (n + 3) & ~3;
const pad2 = (n: number) => (n + 1) & ~1;

function checksum(bytes: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < bytes.length; i += 4) {
    sum = (sum + (((bytes[i]! << 24) | ((bytes[i + 1] ?? 0) << 16) | ((bytes[i + 2] ?? 0) << 8) | (bytes[i + 3] ?? 0)) >>> 0)) >>> 0;
  }
  return sum;
}

// ─────────────────────────────── kerning ───────────────────────────────

/** Every pair from a `kern` format 0 subtable (Windows v0 or Apple v1). */
function readKernPairs(bytes: Uint8Array, table: TableRecord | undefined): Map<number, number> {
  const pairs = new Map<number, number>();
  if (!table || table.length < 4) return pairs;
  const end = table.offset + table.length;
  const add = (left: number, right: number, value: number) => {
    const key = left * 65536 + right;
    pairs.set(key, (pairs.get(key) ?? 0) + value);
  };
  if (u16(bytes, table.offset) === 0) {
    const nTables = u16(bytes, table.offset + 2);
    let off = table.offset + 4;
    for (let t = 0; t < nTables && off + 6 <= end; t++) {
      const len = u16(bytes, off + 2);
      const cov = u16(bytes, off + 4);
      const next = off + len;
      if (len < 6 || next > end) break;
      const horizontal = (cov & 0x0001) !== 0;
      const minimum = (cov & 0x0002) !== 0;
      const crossStream = (cov & 0x0004) !== 0;
      if ((cov >>> 8) === 0 && horizontal && !minimum && !crossStream && off + 14 <= next) {
        const nPairs = u16(bytes, off + 6);
        for (let p = 0, pOff = off + 14; p < nPairs && pOff + 6 <= next; p++, pOff += 6) {
          add(u16(bytes, pOff), u16(bytes, pOff + 2), i16(bytes, pOff + 4));
        }
      }
      off = next;
    }
  } else if (table.length >= 8 && u32(bytes, table.offset) === 0x00010000) {
    const nTables = u32(bytes, table.offset + 4);
    let off = table.offset + 8;
    for (let t = 0; t < nTables && off + 8 <= end; t++) {
      const len = u32(bytes, off);
      const cov = u16(bytes, off + 4);
      const next = off + len;
      if (len < 8 || next > end) break;
      const vertical = (cov & 0x8000) !== 0;
      const crossStream = (cov & 0x4000) !== 0;
      const variation = (cov & 0x2000) !== 0;
      if ((cov & 0x00ff) === 0 && !vertical && !crossStream && !variation && off + 16 <= next) {
        const nPairs = u16(bytes, off + 8);
        for (let p = 0, pOff = off + 16; p < nPairs && pOff + 6 <= next; p++, pOff += 6) {
          add(u16(bytes, pOff), u16(bytes, pOff + 2), i16(bytes, pOff + 4));
        }
      }
      off = next;
    }
  }
  return pairs;
}

function buildKernTable(pairs: [number, number, number][]): Uint8Array {
  pairs.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const sub = 14 + pairs.length * 6;
  const out = new Uint8Array(4 + sub);
  const view = new DataView(out.buffer);
  view.setUint16(0, 0); // version 0
  view.setUint16(2, 1); // nTables
  view.setUint16(4, 0); // subtable version
  view.setUint16(6, sub); // subtable length
  view.setUint16(8, 0x0001); // coverage: horizontal
  view.setUint16(10, pairs.length);
  // searchRange, entrySelector, rangeShift (as required by the format; unused here)
  const entrySelector = Math.floor(Math.log2(Math.max(1, pairs.length)));
  const searchRange = 6 * 2 ** entrySelector;
  view.setUint16(12, searchRange);
  view.setUint16(14, entrySelector);
  view.setUint16(16, pairs.length * 6 - searchRange);
  // The subtable itself starts at offset 4; its header is 14 bytes, so the pair
  // array starts at 18 in the table as a whole.
  let off = 18;
  for (const [left, right, value] of pairs) {
    view.setUint16(off, left);
    view.setUint16(off + 2, right);
    view.setInt16(off + 4, Math.max(-32768, Math.min(32767, value)));
    off += 6;
  }
  return out;
}

// ─────────────────────────────── glyph data ───────────────────────────────

interface GlyphInfo {
  points: number;
  contours: number;
  components: number[];
  /** Component count and nesting depth for `maxp`. */
  componentCount: number;
  depth: number;
}

/** Strip instructions from one glyph's data (hinting never runs in the preview). */
function stripInstructions(data: Uint8Array): { data: Uint8Array; info: GlyphInfo } {
  const info: GlyphInfo = { points: 0, contours: 0, components: [], componentCount: 0, depth: 0 };
  if (data.length < 10) return { data: new Uint8Array(0), info };
  const numContours = i16(data, 0);
  if (numContours === 0) return { data: new Uint8Array(0), info };

  if (numContours > 0) {
    info.contours = numContours;
    const endPts = 10 + numContours * 2;
    if (endPts + 2 > data.length) return { data: new Uint8Array(0), info };
    info.points = u16(data, endPts - 2) + 1;
    const instructionLength = u16(data, endPts);
    const rest = endPts + 2 + instructionLength;
    if (rest > data.length) return { data: new Uint8Array(0), info };
    const out = new Uint8Array(endPts + 2 + (data.length - rest));
    out.set(data.subarray(0, endPts), 0);
    out[endPts] = 0;
    out[endPts + 1] = 0;
    out.set(data.subarray(rest), endPts + 2);
    return { data: out, info };
  }

  // Composite: -1, and the flags of the last component say whether instructions follow.
  const out = data.slice();
  let off = 10;
  let lastFlagsAt = -1;
  let last = false;
  for (;;) {
    if (off + 4 > out.length) return { data: new Uint8Array(0), info: { ...info, components: [] } };
    const flags = u16(out, off);
    info.components.push(u16(out, off + 2));
    info.componentCount++;
    lastFlagsAt = off;
    off += 4;
    off += (flags & 0x0001) !== 0 ? 4 : 2;
    if ((flags & 0x0008) !== 0) off += 2;
    else if ((flags & 0x0040) !== 0) off += 4;
    else if ((flags & 0x0080) !== 0) off += 8;
    last = (flags & 0x0020) === 0;
    if (last) break;
  }
  if ((u16(out, lastFlagsAt) & 0x0100) !== 0) {
    const flags = u16(out, lastFlagsAt) & ~0x0100;
    out[lastFlagsAt] = flags >>> 8;
    out[lastFlagsAt + 1] = flags & 0xff;
    const instructionLength = off + 2 <= out.length ? u16(out, off) : 0;
    const rest = Math.min(out.length, off + 2 + instructionLength);
    const trimmed = new Uint8Array(off + (out.length - rest));
    trimmed.set(out.subarray(0, off), 0);
    trimmed.set(out.subarray(rest), off);
    return { data: trimmed, info };
  }
  return { data: out, info };
}

// ─────────────────────────────── cmap ───────────────────────────────

export function buildCmapSubset(mappings: [number, number][]): Uint8Array {
  // 0xFFFF is the required terminator segment, so it cannot carry a mapping in format 4.
  const bmp = mappings.filter(([cp]) => cp < 0xffff);
  const hasSupplementary = mappings.length !== bmp.length;
  if (hasSupplementary) return buildCmap12(mappings);

  // One segment per code point keeps the builder honest: idDelta = glyph - code.
  const segCount = bmp.length + 1; // + the required 0xFFFF terminator
  const length = 16 + segCount * 8;
  const out = new Uint8Array(20 + length);
  const view = new DataView(out.buffer);
  view.setUint16(0, 0); // version
  view.setUint16(2, 2); // two encoding records, both pointing at the format 4 subtable
  view.setUint16(4, 0); view.setUint16(6, 3); view.setUint32(8, 20); // (0, 3) Unicode BMP
  view.setUint16(12, 3); view.setUint16(14, 1); view.setUint32(16, 20); // (3, 1) Windows Unicode BMP

  const base = 20;
  view.setUint16(base, 4);
  view.setUint16(base + 2, length);
  view.setUint16(base + 4, 0); // language
  view.setUint16(base + 6, segCount * 2);
  const entrySelector = Math.floor(Math.log2(segCount));
  const searchRange = 2 * 2 ** entrySelector;
  view.setUint16(base + 8, searchRange);
  view.setUint16(base + 10, entrySelector);
  view.setUint16(base + 12, segCount * 2 - searchRange);

  const endCode = base + 14;
  const startCode = endCode + segCount * 2 + 2;
  const idDelta = startCode + segCount * 2;
  const idRangeOffset = idDelta + segCount * 2;
  bmp.forEach(([cp, gid], i) => {
    view.setUint16(endCode + i * 2, cp);
    view.setUint16(startCode + i * 2, cp);
    view.setUint16(idDelta + i * 2, (gid - cp) & 0xffff);
    view.setUint16(idRangeOffset + i * 2, 0);
  });
  const last = segCount - 1;
  view.setUint16(endCode + last * 2, 0xffff);
  view.setUint16(startCode + last * 2, 0xffff);
  view.setUint16(idDelta + last * 2, 1);
  view.setUint16(idRangeOffset + last * 2, 0);
  return out;
}

function buildCmap12(mappings: [number, number][]): Uint8Array {
  // Group runs of code points whose glyphs advance in step, so the table stays small.
  const groups: [number, number, number][] = [];
  let i = 0;
  while (i < mappings.length) {
    const start = mappings[i]![0];
    const startGid = mappings[i]![1];
    let j = i + 1;
    while (j < mappings.length) {
      const [cp, gid] = mappings[j]!;
      const prev = mappings[j - 1]![0];
      if (cp === prev + 1 && gid === mappings[j - 1]![1] + 1) j++;
      else break;
    }
    groups.push([start, mappings[j - 1]![0], startGid]);
    i = j;
  }
  const subLength = 16 + groups.length * 12;
  const out = new Uint8Array(20 + subLength);
  const view = new DataView(out.buffer);
  view.setUint16(0, 0); // version
  view.setUint16(2, 2); // encoding records
  view.setUint16(4, 0); view.setUint16(6, 4); view.setUint32(8, 20); // (0, 4) Unicode full
  view.setUint16(12, 3); view.setUint16(14, 10); view.setUint32(16, 20); // (3, 10) Windows full
  const base = 20;
  view.setUint16(base, 12);
  view.setUint16(base + 2, 0);
  view.setUint32(base + 4, subLength);
  view.setUint32(base + 8, 0); // language
  view.setUint32(base + 12, groups.length);
  groups.forEach(([start, end, gid], g) => {
    const at = base + 16 + g * 12;
    view.setUint32(at, start);
    view.setUint32(at + 4, end);
    view.setUint32(at + 8, gid);
  });
  return out;
}

// ─────────────────────────────── subsetter ───────────────────────────────

export interface SubsetResult {
  bytes: Uint8Array;
  glyphs: number;
  sourceGlyphs: number;
}

/**
 * Subset a static TrueType font to `codePoints` (glyph 0 is always kept).
 * Unsupported input (CFF, variable fonts, collections) raises
 * `TrueTypeSubsetError` with a message a user can act on.
 */
export function subsetTrueTypeFont(source: Uint8Array, codePoints: number[]): SubsetResult {
  const tables = readDirectory(source);
  if (tables.has("CFF ") || tables.has("CFF2")) throw new TrueTypeSubsetError("CFF outlines are not supported; embed a TrueType ('glyf') font.");
  if (tables.has("fvar")) throw new TrueTypeSubsetError("Variable fonts are not supported; embed a static instance.");

  const head = need(tables, "head");
  const hhea = need(tables, "hhea");
  const maxp = need(tables, "maxp");
  const hmtx = need(tables, "hmtx");
  const loca = need(tables, "loca");
  const glyf = need(tables, "glyf");
  if (head.length < 54) throw new TrueTypeSubsetError("Truncated head table.");
  if (maxp.length < 6) throw new TrueTypeSubsetError("Truncated maxp table.");
  if (hhea.length < 36) throw new TrueTypeSubsetError("Truncated hhea table.");

  const numGlyphs = u16(source, maxp.offset + 4);
  if (numGlyphs === 0) throw new TrueTypeSubsetError("Font contains 0 glyphs.");
  const indexToLocFormat = i16(source, head.offset + 50);
  if (indexToLocFormat !== 0 && indexToLocFormat !== 1) throw new TrueTypeSubsetError("Invalid indexToLocFormat in head.");
  const numberOfHMetrics = u16(source, hhea.offset + 34);
  if (numberOfHMetrics === 0 || numberOfHMetrics > numGlyphs) throw new TrueTypeSubsetError("Invalid numberOfHMetrics in hhea.");

  // Code point → glyph via the engine's own reader, so cmap coverage matches what renders.
  const parsed = parseTrueTypeBytes(source);
  if (!parsed.ok) throw new TrueTypeSubsetError(parsed.message);
  const font = parsed.font;

  const glyphOffset = (gid: number): number =>
    indexToLocFormat === 0 ? u16(source, loca.offset + gid * 2) * 2 : u32(source, loca.offset + gid * 4);
  if (loca.length < (numGlyphs + 1) * (indexToLocFormat === 0 ? 2 : 4)) throw new TrueTypeSubsetError("Truncated loca table.");
  const glyphBytes = (gid: number): Uint8Array => {
    const start = glyphOffset(gid);
    const end = glyphOffset(gid + 1);
    if (end <= start) return new Uint8Array(0);
    return source.subarray(glyf.offset + start, glyf.offset + end);
  };

  // Keep glyph 0, the requested glyphs, and (transitively) their components.
  const wanted = new Set<number>([0]);
  const mappings = new Map<number, number>();
  for (const cp of [...new Set(codePoints)].sort((a, b) => a - b)) {
    const gid = font.glyphIndex(cp);
    if (gid === 0) continue;
    wanted.add(gid);
    mappings.set(cp, gid);
  }
  const infos = new Map<number, GlyphInfo>();
  const glyphData = new Map<number, Uint8Array>();
  const queue = [...wanted];
  while (queue.length) {
    const gid = queue.pop()!;
    if (glyphData.has(gid)) continue;
    const stripped = stripInstructions(glyphBytes(gid));
    glyphData.set(gid, stripped.data);
    infos.set(gid, stripped.info);
    for (const child of stripped.info.components) {
      if (!wanted.has(child)) { wanted.add(child); queue.push(child); }
    }
  }

  // glyf + loca: glyph ids are preserved, so dropped glyphs simply have no data.
  const offsetFormat = indexToLocFormat === 0 && glyf.length > 131070 ? 1 : indexToLocFormat;
  const offsets = new Uint32Array(numGlyphs + 1);
  const chunks: Uint8Array[] = [];
  let cursor = 0;
  const keptGids = [...wanted].sort((a, b) => a - b);
  let keptIndex = 0;
  for (let gid = 0; gid <= numGlyphs; gid++) {
    offsets[gid] = cursor;
    if (gid === numGlyphs) break;
    if (keptIndex < keptGids.length && keptGids[keptIndex] === gid) {
      keptIndex++;
      const data = glyphData.get(gid) ?? new Uint8Array(0);
      if (data.length > 0) {
        chunks.push(data);
        cursor += offsetFormat === 0 ? pad2(data.length) : pad4(data.length);
      }
    }
  }
  const glyfOut = new Uint8Array(cursor);
  {
    let at = 0;
    for (const chunk of chunks) {
      glyfOut.set(chunk, at);
      at += offsetFormat === 0 ? pad2(chunk.length) : pad4(chunk.length);
    }
  }

  const locaOut = new Uint8Array((numGlyphs + 1) * (offsetFormat === 0 ? 2 : 4));
  {
    const view = new DataView(locaOut.buffer);
    for (let gid = 0; gid <= numGlyphs; gid++) {
      if (offsetFormat === 0) view.setUint16(gid * 2, offsets[gid]! / 2);
      else view.setUint32(gid * 4, offsets[gid]!);
    }
  }

  // hmtx: advances for kept glyphs, zero for dropped ones, trailing lsb-only entries.
  const metricsCount = Math.min(numGlyphs, Math.max(1, keptGids[keptGids.length - 1]! + 1));
  const hmtxOut = new Uint8Array(metricsCount * 4 + (numGlyphs - metricsCount) * 2);
  {
    const view = new DataView(hmtxOut.buffer);
    const sourceLsbs = (gid: number): number => {
      if (gid < numberOfHMetrics) return i16(source, hmtx.offset + gid * 4 + 2);
      const at = hmtx.offset + numberOfHMetrics * 4 + (gid - numberOfHMetrics) * 2;
      return at + 2 <= hmtx.offset + hmtx.length ? i16(source, at) : 0;
    };
    for (let gid = 0; gid < numGlyphs; gid++) {
      const advance = wanted.has(gid) ? font.advanceWidth(gid) : 0;
      const lsb = sourceLsbs(gid);
      if (gid < metricsCount) {
        view.setUint16(gid * 4, advance);
        view.setInt16(gid * 4 + 2, lsb);
      } else {
        view.setInt16(metricsCount * 4 + (gid - metricsCount) * 2, lsb);
      }
    }
  }

  // maxp 1.0 with honest composite limits and no hinting budget.
  const maxpOut = new Uint8Array(32);
  {
    const view = new DataView(maxpOut.buffer);
    let maxPoints = 0, maxContours = 0, maxComponents = 0;
    for (const gid of keptGids) {
      const info = infos.get(gid)!;
      if (info.components.length === 0) {
        maxPoints = Math.max(maxPoints, info.points);
        maxContours = Math.max(maxContours, info.contours);
      }
      maxComponents = Math.max(maxComponents, info.componentCount);
    }
    const totals = (gid: number, depth: number, seen: Set<number>): { points: number; contours: number; depth: number } => {
      if (depth > 8 || seen.has(gid)) return { points: 0, contours: 0, depth };
      seen.add(gid);
      const info = infos.get(gid);
      if (!info) return { points: 0, contours: 0, depth };
      if (info.components.length === 0) return { points: info.points, contours: info.contours, depth };
      let points = 0, contours = 0, maxDepth = depth;
      for (const child of info.components) {
        const sub = totals(child, depth + 1, seen);
        points += sub.points;
        contours += sub.contours;
        maxDepth = Math.max(maxDepth, sub.depth);
      }
      return { points, contours, depth: maxDepth };
    };
    let maxCompositePoints = 0, maxCompositeContours = 0, maxDepth = 0;
    for (const gid of keptGids) {
      const info = infos.get(gid)!;
      if (info.components.length === 0) continue;
      const total = totals(gid, 1, new Set());
      maxCompositePoints = Math.max(maxCompositePoints, total.points);
      maxCompositeContours = Math.max(maxCompositeContours, total.contours);
      maxDepth = Math.max(maxDepth, total.depth);
    }
    view.setUint32(0, 0x00010000);
    view.setUint16(4, numGlyphs);
    view.setUint16(6, maxPoints);
    view.setUint16(8, maxContours);
    view.setUint16(10, maxCompositePoints);
    view.setUint16(12, maxCompositeContours);
    view.setUint16(14, 1); // maxZones: no hinting, one zone
    view.setUint16(16, 0); // maxTwilightPoints
    view.setUint16(18, 0); // maxStorage
    view.setUint16(20, 0); // maxFunctionDefs
    view.setUint16(22, 0); // maxInstructionDefs
    view.setUint16(24, 0); // maxStackElements
    view.setUint16(26, 0); // maxSizeOfInstructions
    view.setUint16(28, maxComponents);
    view.setUint16(30, maxDepth);
  }

  // head (54 bytes) and hhea (36 bytes): copy, fix the loca format and metric count.
  const headOut = source.slice(head.offset, head.offset + 54);
  new DataView(headOut.buffer).setInt16(50, offsetFormat);
  new DataView(headOut.buffer).setUint32(8, 0); // checksumAdjustment, fixed at the end
  const hheaOut = source.slice(hhea.offset, hhea.offset + 36);
  new DataView(hheaOut.buffer).setUint16(34, metricsCount);

  const cmapOut = buildCmapSubset([...mappings.entries()].sort((a, b) => a[0] - b[0]));

  const kernSource = readKernPairs(source, tables.get("kern"));
  const keptPairs: [number, number, number][] = [];
  for (const [key, value] of kernSource) {
    const left = Math.floor(key / 65536);
    const right = key % 65536;
    if (wanted.has(left) && wanted.has(right) && value !== 0) keptPairs.push([left, right, value]);
  }
  const kernOut = keptPairs.length ? buildKernTable(keptPairs) : null;

  const outTables: { tag: string; data: Uint8Array }[] = [
    { tag: "head", data: headOut },
    { tag: "hhea", data: hheaOut },
    { tag: "maxp", data: maxpOut },
    { tag: "hmtx", data: hmtxOut },
    { tag: "cmap", data: cmapOut },
    { tag: "loca", data: locaOut },
    { tag: "glyf", data: glyfOut },
    ...(kernOut ? [{ tag: "kern", data: kernOut }] : []),
  ].sort((a, b) => (a.tag < b.tag ? -1 : 1));

  const numTables = outTables.length;
  const entrySelector = Math.floor(Math.log2(numTables));
  const searchRange = 16 * 2 ** entrySelector;
  let total = TABLE_HEAD + numTables * 16;
  for (const t of outTables) total += pad4(t.data.length);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x00010000);
  view.setUint16(4, numTables);
  view.setUint16(6, searchRange);
  view.setUint16(8, entrySelector);
  view.setUint16(10, numTables * 16 - searchRange);
  let at = TABLE_HEAD + numTables * 16;
  outTables.forEach((t, i) => {
    const rec = TABLE_HEAD + i * 16;
    for (let c = 0; c < 4; c++) out[rec + c] = t.tag.charCodeAt(c);
    out.set(t.data, at);
    view.setUint32(rec + 4, checksum(t.data));
    view.setUint32(rec + 8, at);
    view.setUint32(rec + 12, t.data.length);
    at += pad4(t.data.length);
  });
  const headRecord = outTables.findIndex((t) => t.tag === "head");
  const headAt = view.getUint32(TABLE_HEAD + headRecord * 16 + 8);
  view.setUint32(headAt + 8, (0xb1b0afba - checksum(out)) >>> 0);
  return { bytes: out, glyphs: wanted.size, sourceGlyphs: numGlyphs };
}

/** Convenience: subset by character string (surrogate pairs are one code point each). */
export function subsetTrueTypeText(source: Uint8Array, text: string): SubsetResult {
  const points = [...text].map((ch) => ch.codePointAt(0)!).filter((cp) => cp !== 0x0a);
  if (!points.length) throw new TrueTypeSubsetError("The subset needs at least one glyph-bearing character.");
  return subsetTrueTypeFont(source, points);
}

/** Unused but exported for tests: read one byte of a subset table (sanity checks). */
export function tableTags(bytes: Uint8Array): string[] {
  const dir = readDirectory(bytes);
  return [...dir.keys()].sort();
}
