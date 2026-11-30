import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { createInstance, parse } from "../../src/core/index.ts";
import { decodeBase64, layoutTextToSegs, parseTrueTypeBytes } from "../../src/core/font.ts";
import { buildCmapSubset, subsetTrueTypeText, tableTags } from "../../src/cli/truetype-subset.ts";
import { run } from "../../src/cli/main.ts";

const fontPath = fileURLToPath(new URL("../fixtures/fonts/WispTestSans-Regular.ttf", import.meta.url));
const fullFont = new Uint8Array(readFileSync(fontPath));

async function cli(argv: string[]) {
  const lines: string[] = [];
  const status = await run(argv, (line) => lines.push(line));
  return { status, text: lines.join("\n") };
}

const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");

/** A one-text-node document that embeds `bytes` under the name `ui`. */
function textDoc(bytes: Uint8Array, text: string) {
  return {
    wisp: "0.1",
    name: "parity",
    artboard: { width: 400, height: 120, background: "#ffffff" },
    fonts: { ui: { data: base64(bytes) } },
    nodes: [{
      type: "text", id: "label", text, font: "ui", size: 40,
      at: [10, 70], align: "left", fill: "#000000",
    }],
  };
}

function displayListFor(bytes: Uint8Array, text: string) {
  const parsed = parse(textDoc(bytes, text));
  if (!parsed.doc) throw new Error(`doc does not parse: ${JSON.stringify(parsed.diagnostics)}`);
  return createInstance(parsed.doc, { seed: 1 }).displayList();
}

it("built-in subsetter keeps every kept character identical to the full font (composites included)", () => {
  const text = "AV To Ä é ° 42";
  const subset = subsetTrueTypeText(fullFont, text);
  expect(subset.bytes.length).toBeLessThan(fullFont.length);
  expect(tableTags(subset.bytes)).toEqual(["cmap", "glyf", "head", "hhea", "hmtx", "kern", "loca", "maxp"]);

  const full = parseTrueTypeBytes(fullFont);
  const part = parseTrueTypeBytes(subset.bytes);
  expect(full.ok, full.ok ? "" : full.message).toBe(true);
  expect(part.ok, part.ok ? "" : part.message).toBe(true);
  if (!full.ok || !part.ok) return;

  // Every requested code point maps to the same glyph, and that glyph decodes
  // to the same normalized path segments — Ä and é are composites, so this
  // covers component keeping (and their recursion) too.
  for (const ch of [...text].filter((c) => c !== " ")) {
    const cp = ch.codePointAt(0)!;
    const gidFull = full.font.glyphIndex(cp);
    const gidSub = part.font.glyphIndex(cp);
    expect(gidSub, `code point U+${cp.toString(16)}`).toBe(gidFull);
    expect(gidSub).toBeGreaterThan(0);
    expect(part.font.glyphOutline(gidSub), `outline for ${ch}`).toEqual(full.font.glyphOutline(gidFull));
    expect(part.font.advanceWidth(gidSub)).toBe(full.font.advanceWidth(gidFull));
  }

  // Kerning survives the filter (the fixture has AV = -136 and To = -210).
  const gidA = part.font.glyphIndex(0x41);
  const gidV = part.font.glyphIndex(0x56);
  expect(part.font.kerning(gidA, gidV)).toBe(-136);
  expect(part.font.kerning(gidA, gidV)).toBe(full.font.kerning(full.font.glyphIndex(0x41), full.font.glyphIndex(0x56)));

  // The whole line, laid out by the engine, is identical — the display lists match.
  expect(displayListFor(subset.bytes, text)).toEqual(displayListFor(fullFont, text));
  const lineOptions = { size: 40, atX: 0, atY: 0, align: "left" as const, letterSpacing: 0.75, lineHeight: 1.2 };
  expect(layoutTextToSegs(part.font, text, lineOptions)).toEqual(layoutTextToSegs(full.font, text, lineOptions));
});

it("built-in subsetter emits cmap format 12 for code points outside the BMP", () => {
  // Rewrite the fixture's cmap to a format 12 table so a supplementary code point
  // has a glyph: U+1F600 and U+1F601 point at the glyphs of "A" and "B".
  const parsed = parseTrueTypeBytes(fullFont);
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) return;
  const gidA = parsed.font.glyphIndex(0x41);
  const gidB = parsed.font.glyphIndex(0x42);
  const cmap12 = buildCmapSubset([[0x1f600, gidA], [0x1f601, gidB]]);

  const numTables = (fullFont[4]! << 8) | fullFont[5]!;
  const records: { tag: string; data: Uint8Array }[] = [];
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16;
    const tag = String.fromCharCode(...fullFont.subarray(rec, rec + 4));
    const offset = ((fullFont[rec + 8]! << 24) | (fullFont[rec + 9]! << 16) | (fullFont[rec + 10]! << 8) | fullFont[rec + 11]!) >>> 0;
    const length = ((fullFont[rec + 12]! << 24) | (fullFont[rec + 13]! << 16) | (fullFont[rec + 14]! << 8) | fullFont[rec + 15]!) >>> 0;
    records.push({ tag, data: fullFont.subarray(offset, offset + length) });
  }
  const replaced = records.filter((r) => r.tag !== "cmap");
  replaced.push({ tag: "cmap", data: cmap12 });
  replaced.sort((a, b) => (a.tag < b.tag ? -1 : 1));
  const headerSize = 12 + replaced.length * 16;
  const total = headerSize + replaced.reduce((n, r) => n + ((r.data.length + 3) & ~3), 0);
  const source = new Uint8Array(total);
  const view = new DataView(source.buffer);
  view.setUint32(0, 0x00010000);
  view.setUint16(4, replaced.length);
  let at = headerSize;
  replaced.forEach((r, i) => {
    const rec = 12 + i * 16;
    for (let c = 0; c < 4; c++) source[rec + c] = r.tag.charCodeAt(c);
    source.set(r.data, at);
    view.setUint32(rec + 8, at);
    view.setUint32(rec + 12, r.data.length);
    at += (r.data.length + 3) & ~3;
  });

  const sourceParsed = parseTrueTypeBytes(source);
  expect(sourceParsed.ok, sourceParsed.ok ? "" : sourceParsed.message).toBe(true);
  if (!sourceParsed.ok) return;
  expect(sourceParsed.font.glyphIndex(0x1f600)).toBe(gidA);

  const subset = subsetTrueTypeText(source, "😀😁");
  const part = parseTrueTypeBytes(subset.bytes);
  expect(part.ok, part.ok ? "" : part.message).toBe(true);
  if (!part.ok) return;
  expect(part.font.glyphIndex(0x1f600)).toBe(gidA);
  expect(part.font.glyphIndex(0x1f601)).toBe(gidB);

  // The subset's cmap really is format 12 (encoding records point at it).
  const cmapRecord = (() => {
    const n = (subset.bytes[4]! << 8) | subset.bytes[5]!;
    for (let i = 0; i < n; i++) {
      const rec = 12 + i * 16;
      if (String.fromCharCode(...subset.bytes.subarray(rec, rec + 4)) === "cmap") {
        const off = ((subset.bytes[rec + 8]! << 24) | (subset.bytes[rec + 9]! << 16) | (subset.bytes[rec + 10]! << 8) | subset.bytes[rec + 11]!) >>> 0;
        return off;
      }
    }
    return -1;
  })();
  expect(cmapRecord).toBeGreaterThan(0);
  const subtableOffset = ((subset.bytes[cmapRecord + 8]! << 24) | (subset.bytes[cmapRecord + 9]! << 16) | (subset.bytes[cmapRecord + 10]! << 8) | subset.bytes[cmapRecord + 11]!) >>> 0;
  expect((subset.bytes[cmapRecord + subtableOffset]! << 8) | subset.bytes[cmapRecord + subtableOffset + 1]!).toBe(12);

  const text = "😀😁";
  expect(displayListFor(subset.bytes, text)).toEqual(displayListFor(source, text));
});

it("font embed works without pyftsubset and reports the sizes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "wisp-font-builtin-"));
  const originalPath = process.env.PATH;
  try {
    const docPath = join(dir, "doc.wisp.json");
    writeFileSync(docPath, JSON.stringify(textDoc(fullFont, "AV Ä é")));
    // No FontTools anywhere: the default subsetter must not need it.
    process.env.PATH = join(dir, "empty-bin");
    const result = await cli(["font", "embed", docPath, "--name", "ui", "--file", fontPath, "--chars", "AVÄé", "--json"]);
    expect(result.status, result.text).toBe(0);
    const j = JSON.parse(result.text);
    expect(j.subsetter).toBe("builtin");
    expect(j.bytes).toBeLessThan(j.fullBytes);
    expect(j.glyphs).toBeGreaterThan(0);
    expect(j.glyphs).toBeLessThan(j.sourceGlyphs);
    const embedded = JSON.parse(readFileSync(docPath, "utf8")).fonts.ui.data as string;
    const decoded = decodeBase64(embedded);
    expect(decoded.ok).toBe(true);
    if (decoded.ok) {
      expect(decoded.bytes.length).toBe(j.bytes);
      const part = parseTrueTypeBytes(decoded.bytes);
      expect(part.ok, part.ok ? "" : part.message).toBe(true);
    }
    // The human line reports the embedded size too.
    const human = await cli(["font", "embed", docPath, "--name", "ui", "--file", fontPath, "--chars", "AVÄé"]);
    expect(human.status, human.text).toBe(0);
    expect(human.text).toContain("bytes");
    expect(human.text).toContain("builtin");
  } finally {
    process.env.PATH = originalPath;
    rmSync(dir, { recursive: true, force: true });
  }
});

it("font embed --subsetter fonttools is opt-in and its absence is actionable", async () => {
  const dir = mkdtempSync(join(tmpdir(), "wisp-font-optin-"));
  const originalPath = process.env.PATH;
  try {
    const docPath = join(dir, "doc.wisp.json");
    writeFileSync(docPath, JSON.stringify(textDoc(fullFont, "AV")));
    process.env.PATH = join(dir, "empty-bin");
    const missing = await cli(["font", "embed", docPath, "--name", "ui", "--file", fontPath, "--chars", "AV", "--subsetter", "fonttools", "--json"]);
    expect(missing.status).toBe(1);
    const d = JSON.parse(missing.text).diagnostics[0];
    expect(d.code).toBe("FONT_TOOL");
    expect(d.hint).toContain("built-in subsetter");
    const bad = await cli(["font", "embed", docPath, "--name", "ui", "--file", fontPath, "--chars", "AV", "--subsetter", "nonsense", "--json"]);
    expect(bad.status).toBe(2);
    // Nothing was written while the subsetter failed.
    expect(JSON.parse(readFileSync(docPath, "utf8")).fonts.ui.data).toBe(base64(fullFont));
  } finally {
    process.env.PATH = originalPath;
    rmSync(dir, { recursive: true, force: true });
  }
});
