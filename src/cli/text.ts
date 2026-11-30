/**
 * `wisp text`: text as vector shapes.
 *
 * There is no text node in Wisp 0.1 (a runtime text engine is a 0.2
 * item), so this bakes a string into static geometry at authoring time:
 * a group node with one path per glyph, laid out with the font's real
 * advances and kerning, baseline at y — ready to paste into `nodes`.
 * The result is ordinary shapes: animate them like any shape (per-glyph
 * stagger via scale keys on `name_0…` is the classic recipe).
 * The font file's license is the author's responsibility.
 */
import opentype from "opentype.js";
import type { GroupNode, Node, PathNode } from "../core/types.ts";

export interface TextOptions {
  size: number;
  id?: string;
  fill?: string;
  align?: "left" | "center" | "right";
  x?: number;
  y?: number;
  letterSpacing?: number;
  singlePath?: boolean;
}
export interface TextResult {
  node: Node;
  glyphs: number;
  width: number;
  ascent: number;
  descent: number;
  warnings: string[];
}

const sanitize = (id: string) => {
  const clean = id.replace(/[^A-Za-z0-9_]/g, "_");
  return /^[0-9]/.test(clean) ? `_${clean}` : clean || "text";
};

export function textToNode(text: string, fontData: ArrayBuffer | Uint8Array, opts: TextOptions): TextResult {
  const font = opentype.parse(fontData instanceof Uint8Array ? fontData.buffer.slice(fontData.byteOffset, fontData.byteOffset + fontData.byteLength) as ArrayBuffer : fontData);
  const size = opts.size;
  const scale = size / font.unitsPerEm;
  const baseId = sanitize(opts.id ?? "text");
  const fill = opts.fill ?? "#000000";
  const letterSpacing = opts.letterSpacing ?? 0;
  const warnings: string[] = [];

  const glyphs = font.stringToGlyphs(text);
  const chars = [...text];
  let pen = 0;
  const placed: { d: string; index: number }[] = [];
  glyphs.forEach((glyph, i) => {
    if (i > 0) pen += font.getKerningValue(glyphs[i - 1]!, glyph) * scale;
    const d = glyph.getPath(pen, 0, size).toPathData(2);
    const ch = chars[i] ?? "";
    if (glyph.index === 0 && ch.trim() !== "") warnings.push(`no glyph for ${JSON.stringify(ch)} in this font (rendered as .notdef)`);
    if (d.trim()) placed.push({ d, index: i });
    pen += (glyph.advanceWidth ?? 0) * scale;
    if (i < glyphs.length - 1) pen += letterSpacing;
  });
  const width = Math.round(pen * 100) / 100;
  const alignShift = opts.align === "center" ? -width / 2 : opts.align === "right" ? -width : 0;
  const gx = Math.round(((opts.x ?? 0) + alignShift) * 100) / 100;
  const gy = opts.y ?? 0;
  const paint = fill === "none" ? null : fill;

  if (opts.singlePath) {
    const node: PathNode = {
      type: "path", id: baseId, x: gx, y: gy,
      d: placed.map((p) => p.d).join(" "),
      fill: paint,
    };
    return { node, glyphs: placed.length, width, ascent: font.ascender * scale, descent: font.descender * scale, warnings };
  }
  const node: GroupNode = {
    type: "group", id: baseId, x: gx, y: gy,
    children: placed.map((p): PathNode => ({ type: "path", id: `${baseId}_${p.index}`, d: p.d, fill: paint })),
  };
  return { node, glyphs: placed.length, width, ascent: font.ascender * scale, descent: font.descender * scale, warnings };
}
