/**
 * SVG → Wisp document import (SPEC §10, brief S2).
 *
 * Mapping: id → node id (sanitized + unique), <g> → group,
 * path/circle/ellipse/rect/line/polyline/polygon → shapes,
 * data-pivot="x,y" → origin, display/visibility → visible:false,
 * presentation attributes + style, defs gradients (userSpaceOnUse direct,
 * objectBoundingBox resolved against the shape's bounds, translate/scale
 * gradientTransform applied), simple transforms → node properties.
 * Anything unsupported is reported in `warnings` (with the element id),
 * never silently dropped.
 */
import { XMLParser } from "fast-xml-parser";
import type { EllipseNode, GradientStop, GroupNode, LinearGradient, Node, Paint, PathNode, RadialGradient, RectNode, Stroke, WispDoc } from "../core/types.ts";

export interface ImportWarning {
  /** Sanitized node id or raw SVG id of the element when known. */
  elementId?: string;
  tag: string;
  message: string;
}
export interface ImportResult {
  doc: WispDoc;
  warnings: ImportWarning[];
}

type XNode = Record<string, unknown>;
const ATTRS = ":@";

interface Style {
  fill?: string; stroke?: string; strokeWidth?: string; strokeLinecap?: string; strokeLinejoin?: string;
  opacity?: string; fillOpacity?: string; strokeOpacity?: string; fillRule?: string;
  display?: string; visibility?: string;
}

interface GradDef {
  kind: "linear" | "radial";
  units: string;
  x1: number; y1: number; x2: number; y2: number;
  cx: number; cy: number; r: number; fx?: number; fy?: number;
  stops: GradientStop[];
  transform?: { tx: number; ty: number; sx: number; sy: number } | "unsupported";
  href?: string;
}

const NUM = (v: unknown, d = 0): number => {
  if (v === undefined || v === null || v === "") return d;
  const s = String(v).trim();
  const n = s.endsWith("%") ? parseFloat(s) / 100 : parseFloat(s);
  return Number.isFinite(n) ? n : d;
};

function attrsOf(node: XNode): Record<string, string> {
  const a = (node[ATTRS] ?? {}) as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(a)) out[k.replace(/^@_/, "")] = String(v);
  return out;
}
function tagOf(node: XNode): string {
  return Object.keys(node).find((k) => k !== ATTRS && k !== "#text") ?? "#text";
}
function childrenOf(node: XNode, tag: string): XNode[] {
  const v = node[tag];
  return Array.isArray(v) ? (v as XNode[]) : [];
}

// ── colors ──────────────────────────────────────────────────────────────
const NAMED: Record<string, string> = {
  black: "#000000", white: "#ffffff", red: "#ff0000", green: "#008000", blue: "#0000ff",
  yellow: "#ffff00", orange: "#ffa500", purple: "#800080", pink: "#ffc0cb", gray: "#808080",
  grey: "#808080", brown: "#a52a2a", cyan: "#00ffff", magenta: "#ff00ff", transparent: "#00000000",
};
/** Normalize a color and fold an extra alpha multiplier into it (#rrggbbaa). Returns null if unparseable. */
function foldAlpha(color: string, alphaMul: number): string | null {
  let c = color.trim().toLowerCase();
  if (NAMED[c]) c = NAMED[c]!;
  let r = 0, g = 0, b = 0, a = 1;
  const hex = c.match(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/);
  if (hex) {
    let h = hex[1]!;
    if (h.length === 3) h = h.split("").map((ch) => ch + ch).join("");
    r = parseInt(h.slice(0, 2), 16); g = parseInt(h.slice(2, 4), 16); b = parseInt(h.slice(4, 6), 16);
    if (h.length === 8) a = parseInt(h.slice(6, 8), 16) / 255;
  } else {
    const m = c.match(/^rgba?\(([^)]+)\)$/);
    if (!m) return null;
    const parts = m[1]!.split(",").map((p) => parseFloat(p));
    [r, g, b] = [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
    a = parts[3] ?? 1;
  }
  a = Math.max(0, Math.min(1, a * alphaMul));
  const byte = (n: number) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, "0");
  if (a >= 0.999 && alphaMul >= 0.999 && /^#[0-9a-f]{6}$/.test(c)) return c;
  return `#${byte(r)}${byte(g)}${byte(b)}${a >= 0.999 ? "" : byte(a * 255)}`;
}

// ── shapes' approximate bounds (for objectBoundingBox gradients) ───────
interface BBox { x: number; y: number; w: number; h: number }
function pathBounds(d: string): BBox {
  const nums = (d.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? []).map(Number);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i + 1 < nums.length; i += 2) {
    minX = Math.min(minX, nums[i]!); maxX = Math.max(maxX, nums[i]!);
    minY = Math.min(minY, nums[i + 1]!); maxY = Math.max(maxY, nums[i + 1]!);
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, w: 0, h: 0 };
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

export class SvgImporter {
  warnings: ImportWarning[] = [];
  private grads = new Map<string, GradDef>();
  private usedIds = new Map<string, number>();
  private anon = 0;

  warn(tag: string, elementId: string | undefined, message: string) {
    this.warnings.push(elementId ? { elementId, tag, message } : { tag, message });
  }

  uniqueId(raw: string | undefined, tag: string, parentId: string): string {
    let base = (raw ?? "").replace(/[^A-Za-z0-9_]/g, "_");
    if (!base) base = `${parentId ? parentId + "_" : ""}${tag}${++this.anon}`;
    if (/^[0-9]/.test(base)) base = `_${base}`;
    const n = (this.usedIds.get(base) ?? 0) + 1;
    this.usedIds.set(base, n);
    return n === 1 ? base : `${base}_${n}`;
  }

  import(svgText: string, name = "imported"): ImportResult {
    const parser = new XMLParser({ preserveOrder: true, ignoreAttributes: false, parseTagValue: false, trimValues: true });
    const roots = parser.parse(svgText) as XNode[];
    const svg = roots.find((r) => tagOf(r) === "svg");
    if (!svg) throw new Error("not an SVG document: no <svg> root element");
    const a = attrsOf(svg);
    let width = NUM(a["width"], 0), height = NUM(a["height"], 0);
    if (a["viewBox"]) {
      const vb = a["viewBox"].trim().split(/[\s,]+/).map(Number);
      if (vb.length === 4) { width = vb[2]!; height = vb[3]!; if (vb[0] || vb[1]) this.warn("svg", a["id"], `viewBox min (${vb[0]},${vb[1]}) is not 0,0; coordinates kept as-is`); }
    }
    if (!width || !height) { width = width || 300; height = height || 150; this.warn("svg", a["id"], "no viewBox/width/height; defaulted artboard size"); }
    // First pass: collect defs anywhere.
    this.collectDefs(svg);
    const nodes = this.convertChildren(childrenOf(svg, "svg"), {}, "");
    const doc: WispDoc = {
      wisp: "0.1",
      name,
      artboard: { width, height, background: null },
      nodes,
    };
    return { doc, warnings: this.warnings };
  }

  private collectDefs(node: XNode) {
    const tag = tagOf(node);
    if (tag === "linearGradient" || tag === "radialGradient") {
      const a = attrsOf(node);
      const id = a["id"];
      if (!id) { this.warn(tag, undefined, "gradient without id ignored"); return; }
      const stops: GradientStop[] = [];
      for (const child of childrenOf(node, tag)) {
        if (tagOf(child) !== "stop") continue;
        const sa = attrsOf(child);
        const style = parseStyleAttr(sa["style"]);
        const colorRaw = (style as Record<string, string>)["stop-color"] ?? sa["stop-color"] ?? "#000000";
        const op = NUM((style as Record<string, string>)["stop-opacity"] ?? sa["stop-opacity"], 1);
        const color = foldAlpha(colorRaw, op);
        if (!color) { this.warn("stop", id, `unparseable stop-color "${colorRaw}"; stop kept as black`); }
        stops.push({ offset: NUM(sa["offset"], 0), color: color ?? "#000000" });
      }
      const def: GradDef = {
        kind: tag === "linearGradient" ? "linear" : "radial",
        units: a["gradientUnits"] ?? "objectBoundingBox",
        x1: NUM(a["x1"], 0), y1: NUM(a["y1"], 0), x2: NUM(a["x2"], 1), y2: NUM(a["y2"], 0),
        cx: NUM(a["cx"], 0.5), cy: NUM(a["cy"], 0.5), r: NUM(a["r"], 0.5),
        stops,
      };
      if (a["fx"] !== undefined) def.fx = NUM(a["fx"]);
      if (a["fy"] !== undefined) def.fy = NUM(a["fy"]);
      if (a["gradientTransform"]) def.transform = parseSimpleST(a["gradientTransform"]) ?? "unsupported";
      const href = a["href"] ?? a["xlink:href"];
      if (href) def.href = href.replace(/^#/, "");
      if (a["spreadMethod"] && a["spreadMethod"] !== "pad") this.warn(tag, id, `spreadMethod="${a["spreadMethod"]}" unsupported; treated as pad`);
      this.grads.set(id, def);
      return;
    }
    for (const child of childrenOf(node, tag)) this.collectDefs(child);
  }

  private resolveGrad(id: string, bbox: BBox, shapeId: string): Paint | null {
    let def = this.grads.get(id);
    if (!def) { this.warn("gradient", shapeId, `fill references unknown gradient #${id}`); return null; }
    if (def.href && this.grads.has(def.href)) {
      const base = this.grads.get(def.href)!;
      def = { ...base, ...def, stops: def.stops.length ? def.stops : base.stops };
    }
    let { x1, y1, x2, y2, cx, cy, r, fx, fy } = def;
    if (def.units !== "userSpaceOnUse") {
      const diag = Math.sqrt((bbox.w * bbox.w + bbox.h * bbox.h) / 2);
      x1 = bbox.x + x1 * bbox.w; x2 = bbox.x + x2 * bbox.w;
      y1 = bbox.y + y1 * bbox.h; y2 = bbox.y + y2 * bbox.h;
      cx = bbox.x + cx * bbox.w; cy = bbox.y + cy * bbox.h;
      fx = fx === undefined ? undefined : bbox.x + fx * bbox.w;
      fy = fy === undefined ? undefined : bbox.y + fy * bbox.h;
      r = r * diag;
    }
    if (def.transform === "unsupported") {
      this.warn("gradient", shapeId, `gradientTransform on #${id} is not translate/scale; ignored`);
    } else if (def.transform) {
      const t = def.transform;
      const px = (x: number) => x * t.sx + t.tx, py = (y: number) => y * t.sy + t.ty;
      x1 = px(x1); x2 = px(x2); cx = px(cx); if (fx !== undefined) fx = px(fx);
      y1 = py(y1); y2 = py(y2); cy = py(cy); if (fy !== undefined) fy = py(fy);
      r = r * Math.abs(t.sx);
      if (Math.abs(t.sx) !== Math.abs(t.sy)) this.warn("gradient", shapeId, `non-uniform gradientTransform scale on #${id}; radius uses sx`);
    }
    const stops = def.stops.length ? def.stops : [{ offset: 0, color: "#000000" }, { offset: 1, color: "#000000" }];
    if (def.kind === "linear") {
      const g: LinearGradient = { type: "linear", x1, y1, x2, y2, stops };
      return g;
    }
    const g: RadialGradient = { type: "radial", cx, cy, r, stops };
    if (fx !== undefined) g.fx = fx;
    if (fy !== undefined) g.fy = fy;
    return g;
  }

  private paint(raw: string | undefined, alpha: number, bbox: BBox, shapeId: string, tag: string): Paint | null | undefined {
    if (raw === undefined) return undefined;
    const v = raw.trim();
    if (v === "" ) return undefined;
    if (v === "none") return null;
    const url = v.match(/^url\(#([^)]+)\)(.*)$/);
    if (url) {
      const g = this.resolveGrad(url[1]!, bbox, shapeId);
      if (!g) return null;
      if (alpha < 0.999 && typeof g !== "string") {
        const fold = (s: GradientStop[]) => s.map((st) => ({ offset: st.offset, color: foldAlpha(st.color, alpha) ?? st.color }));
        return { ...g, stops: fold((g as LinearGradient).stops) } as Paint;
      }
      return g;
    }
    const c = foldAlpha(v, alpha);
    if (!c) { this.warn(tag, shapeId, `unparseable color "${v}"; treated as no paint`); return null; }
    return c;
  }

  private convertChildren(children: XNode[], inherited: Style, parentId: string): Node[] {
    const out: Node[] = [];
    for (const child of children) {
      const n = this.convert(child, inherited, parentId);
      if (n) out.push(n);
    }
    return out;
  }

  private convert(node: XNode, inherited: Style, parentId: string): Node | null {
    const tag = tagOf(node);
    if (tag === "#text") return null;
    const a = attrsOf(node);
    const rawId = a["id"];

    if (tag === "defs") {
      // Gradients already collected; anything else in defs is unsupported.
      const walk = (n: XNode) => {
        const t = tagOf(n);
        if (t === "linearGradient" || t === "radialGradient" || t === "#text") return;
        this.warn(t, attrsOf(n)["id"], `<${t}> in <defs> is unsupported and was dropped`);
        for (const c of childrenOf(n, t)) walk(c);
      };
      for (const child of childrenOf(node, "defs")) walk(child);
      return null;
    }
    if (["title", "desc", "metadata", "style", "script"].includes(tag)) {
      this.warn(tag, rawId, `<${tag}> has no Wisp equivalent; dropped`);
      return null;
    }
    if (!["g", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon"].includes(tag)) {
      this.warn(tag, rawId, `<${tag}> is unsupported and was dropped`);
      return null;
    }

    const id = this.uniqueId(rawId, tag, parentId);
    const style: Style = { ...inherited, ...styleFromAttrs(a), ...styleAttrToStyle(a["style"]) };

    if (a["filter"]) this.warn(tag, id, `filter="${a["filter"]}" unsupported; element kept without filter`);
    if (a["mask"]) this.warn(tag, id, `mask unsupported; element kept without mask`);
    if (a["clip-path"]) this.warn(tag, id, `clip-path unsupported; element kept unclipped`);

    const base: Record<string, unknown> = { id };
    // origin from data-pivot
    let origin: [number, number] | undefined;
    if (a["data-pivot"]) {
      const [px, py] = a["data-pivot"].split(",").map((s) => parseFloat(s));
      if (Number.isFinite(px) && Number.isFinite(py)) origin = [px!, py!];
      else this.warn(tag, id, `malformed data-pivot="${a["data-pivot"]}"; ignored`);
    }
    // transform → node properties
    if (a["transform"]) {
      const t = parseTransform(a["transform"]);
      if (!t) {
        this.warn(tag, id, `transform="${a["transform"]}" uses matrix/skew or an unsupported combination; ignored`);
      } else {
        if (t.x) base["x"] = t.x;
        if (t.y) base["y"] = t.y;
        if (t.rotation) base["rotation"] = t.rotation;
        if (t.scaleX !== undefined && t.scaleX !== 1) base["scaleX"] = t.scaleX;
        if (t.scaleY !== undefined && t.scaleY !== 1) base["scaleY"] = t.scaleY;
        if (t.origin) {
          if (origin && (origin[0] !== t.origin[0] || origin[1] !== t.origin[1])) {
            this.warn(tag, id, "both data-pivot and rotate() center present; rotate center wins");
          }
          origin = t.origin;
        }
        if (t.approx) this.warn(tag, id, `transform="${a["transform"]}" approximated as translate/rotate/scale properties`);
      }
    }
    if (origin) base["origin"] = origin;
    const opacity = NUM(style.opacity, 1);
    if (style.opacity !== undefined && opacity !== 1) base["opacity"] = opacity;
    if (style.display === "none" || a["display"] === "none" || style.visibility === "hidden" || style.visibility === "collapse" || a["visibility"] === "hidden") {
      base["visible"] = false;
    }

    if (tag === "g") {
      // display/visibility/opacity are NOT inherited into Wisp node props:
      // visible:false on the group already hides descendants (SPEC §2), so
      // propagating it would make `group.visible = true` show nothing; and
      // opacity multiplies down the Wisp tree, so inheriting it would
      // square it. Only the element carrying the attribute gets the prop.
      const childStyle: Style = { ...style };
      delete childStyle.display;
      delete childStyle.visibility;
      delete childStyle.opacity;
      const group: GroupNode = { ...(base as object), type: "group", children: this.convertChildren(childrenOf(node, "g"), childStyle, id) } as GroupNode;
      return group;
    }

    // Shapes ----------------------------------------------------------------
    let bbox: BBox = { x: 0, y: 0, w: 0, h: 0 };
    let shape: PathNode | EllipseNode | RectNode;
    if (tag === "circle" || tag === "ellipse") {
      const cx = NUM(a["cx"]), cy = NUM(a["cy"]);
      const rx = tag === "circle" ? NUM(a["r"]) : NUM(a["rx"]);
      const ry = tag === "circle" ? NUM(a["r"]) : NUM(a["ry"]);
      bbox = { x: cx - rx, y: cy - ry, w: rx * 2, h: ry * 2 };
      shape = { ...(base as object), type: "ellipse", cx, cy, rx, ry } as EllipseNode;
    } else if (tag === "rect") {
      const x = NUM(a["x"]), y = NUM(a["y"]), w = NUM(a["width"]), h = NUM(a["height"]);
      bbox = { x, y, w, h };
      shape = { ...(base as object), type: "rect", cx: x + w / 2, cy: y + h / 2, width: w, height: h } as RectNode;
      const radius = NUM(a["rx"], NUM(a["ry"], 0));
      if (radius) shape.radius = radius;
      if (a["rx"] && a["ry"] && NUM(a["rx"]) !== NUM(a["ry"])) this.warn(tag, id, "rect rx≠ry; Wisp rects have one radius, used rx");
    } else {
      let d = "";
      if (tag === "path") d = a["d"] ?? "";
      else if (tag === "line") d = `M${NUM(a["x1"])} ${NUM(a["y1"])}L${NUM(a["x2"])} ${NUM(a["y2"])}`;
      else {
        const pts = (a["points"] ?? "").trim().split(/[\s,]+/).filter(Boolean).map(Number);
        const pairs: string[] = [];
        for (let i = 0; i + 1 < pts.length; i += 2) pairs.push(`${pts[i]} ${pts[i + 1]}`);
        d = pairs.length ? `M${pairs.join("L")}${tag === "polygon" ? "Z" : ""}` : "";
      }
      if (!d) { this.warn(tag, id, `<${tag}> has no geometry; dropped`); return null; }
      bbox = pathBounds(d);
      shape = { ...(base as object), type: "path", d } as PathNode;
    }

    const fillAlpha = NUM(style.fillOpacity, 1);
    const fill = this.paint(style.fill, fillAlpha, bbox, id, tag);
    if (fill !== undefined) shape.fill = fill;
    else shape.fill = "#000000"; // SVG default fill
    const strokeAlpha = NUM(style.strokeOpacity, 1);
    const strokePaint = this.paint(style.stroke, strokeAlpha, bbox, id, tag);
    if (typeof strokePaint === "string") {
      const st: Stroke = { color: strokePaint, width: NUM(style.strokeWidth, 1) };
      const cap = style.strokeLinecap; if (cap === "butt" || cap === "round" || cap === "square") st.cap = cap;
      const join = style.strokeLinejoin; if (join === "miter" || join === "round" || join === "bevel") st.join = join;
      shape.stroke = st;
    } else if (strokePaint) {
      this.warn(tag, id, "gradient stroke unsupported by Wisp Stroke (color only); stroke dropped");
    }
    if (style.fillRule === "evenodd") shape.fillRule = "evenodd";
    if (a["stroke-dasharray"] && a["stroke-dasharray"] !== "none" && shape.stroke) {
      shape.stroke.dash = a["stroke-dasharray"].split(/[\s,]+/).map(Number).filter(Number.isFinite);
    }
    return shape;
  }
}

function parseStyleAttr(style: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!style) return out;
  for (const decl of style.split(";")) {
    const i = decl.indexOf(":");
    if (i > 0) out[decl.slice(0, i).trim()] = decl.slice(i + 1).trim();
  }
  return out;
}

function styleFromAttrs(a: Record<string, string>): Style {
  const s: Style = {};
  if (a["fill"] !== undefined) s.fill = a["fill"];
  if (a["stroke"] !== undefined) s.stroke = a["stroke"];
  if (a["stroke-width"] !== undefined) s.strokeWidth = a["stroke-width"];
  if (a["stroke-linecap"] !== undefined) s.strokeLinecap = a["stroke-linecap"];
  if (a["stroke-linejoin"] !== undefined) s.strokeLinejoin = a["stroke-linejoin"];
  if (a["opacity"] !== undefined) s.opacity = a["opacity"];
  if (a["fill-opacity"] !== undefined) s.fillOpacity = a["fill-opacity"];
  if (a["stroke-opacity"] !== undefined) s.strokeOpacity = a["stroke-opacity"];
  if (a["fill-rule"] !== undefined) s.fillRule = a["fill-rule"];
  if (a["display"] !== undefined) s.display = a["display"];
  if (a["visibility"] !== undefined) s.visibility = a["visibility"];
  return s;
}

/** Merge style="" keys (kebab) into our Style shape. */
function styleAttrToStyle(style: string | undefined): Style {
  const raw = parseStyleAttr(style);
  const s: Style = {};
  if (raw["fill"] !== undefined) s.fill = raw["fill"];
  if (raw["stroke"] !== undefined) s.stroke = raw["stroke"];
  if (raw["stroke-width"] !== undefined) s.strokeWidth = raw["stroke-width"];
  if (raw["stroke-linecap"] !== undefined) s.strokeLinecap = raw["stroke-linecap"];
  if (raw["stroke-linejoin"] !== undefined) s.strokeLinejoin = raw["stroke-linejoin"];
  if (raw["opacity"] !== undefined) s.opacity = raw["opacity"];
  if (raw["fill-opacity"] !== undefined) s.fillOpacity = raw["fill-opacity"];
  if (raw["stroke-opacity"] !== undefined) s.strokeOpacity = raw["stroke-opacity"];
  if (raw["fill-rule"] !== undefined) s.fillRule = raw["fill-rule"];
  if (raw["display"] !== undefined) s.display = raw["display"];
  if (raw["visibility"] !== undefined) s.visibility = raw["visibility"];
  return s;
}

/** Parse a gradientTransform restricted to translate/scale. */
function parseSimpleST(v: string): { tx: number; ty: number; sx: number; sy: number } | null {
  let tx = 0, ty = 0, sx = 1, sy = 1, rest = v;
  const re = /(translate|scale)\s*\(([^)]*)\)/g;
  let m: RegExpExecArray | null, consumed = "";
  while ((m = re.exec(v))) {
    consumed += m[0];
    const nums = m[2]!.trim().split(/[\s,]+/).map(Number);
    if (m[1] === "translate") { tx += (nums[0] ?? 0) * sx; ty += (nums[1] ?? 0) * sy; }
    else { sx *= nums[0] ?? 1; sy *= nums[1] ?? nums[0] ?? 1; }
  }
  rest = v.replace(/(translate|scale)\s*\(([^)]*)\)/g, "").trim();
  return rest ? null : { tx, ty, sx, sy };
}

interface SimpleTransform { x: number; y: number; rotation?: number; scaleX?: number; scaleY?: number; origin?: [number, number]; approx?: boolean }
/**
 * SVG transform → Wisp node properties. Exact for a single translate,
 * rotate (about a center → origin), scale, and for translate followed by
 * one rotate/scale about the translated frame origin-adjusted center in
 * the common authoring forms. matrix()/skew → null (caller warns).
 */
function parseTransform(v: string): SimpleTransform | null {
  const out: SimpleTransform = { x: 0, y: 0 };
  const re = /(translate|rotate|scale|matrix|skewX|skewY)\s*\(([^)]*)\)/g;
  let m: RegExpExecArray | null;
  let seen = 0, rotated = false;
  while ((m = re.exec(v))) {
    seen++;
    const nums = m[2]!.trim().split(/[\s,]+/).filter(Boolean).map(Number);
    switch (m[1]) {
      case "matrix": case "skewX": case "skewY": return null;
      case "translate":
        if (rotated || out.scaleX !== undefined) out.approx = true;
        out.x += nums[0] ?? 0; out.y += nums[1] ?? 0;
        break;
      case "rotate": {
        if (out.rotation !== undefined) return null;
        out.rotation = nums[0] ?? 0; rotated = true;
        if (nums.length >= 3) out.origin = [nums[1]!, nums[2]!];
        break;
      }
      case "scale": {
        if (out.scaleX !== undefined) return null;
        out.scaleX = nums[0] ?? 1; out.scaleY = nums[1] ?? nums[0] ?? 1;
        if (out.origin) out.approx = true;
        break;
      }
    }
  }
  const rest = v.replace(/(translate|rotate|scale|matrix|skewX|skewY)\s*\(([^)]*)\)/g, "").trim();
  if (rest || seen === 0) return null;
  if (seen > 1 && out.rotation !== undefined && out.scaleX !== undefined) out.approx = true;
  return out;
}

export function importSvg(svgText: string, name = "imported"): ImportResult {
  return new SvgImporter().import(svgText, name);
}
