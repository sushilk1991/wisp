import type { Node, ShapeNode, Value } from "./types.ts";
import { hasOwn } from "./limits.ts";

export type PropKind = "number" | "color" | "path" | "boolean";

export interface PropInfo {
  nodeId: string;
  prop: string;
  kind: PropKind;
  isScaleAlias: boolean;
}

const BASE_PROPS: Record<string, PropKind> = {
  x: "number",
  y: "number",
  rotation: "number",
  scaleX: "number",
  scaleY: "number",
  scale: "number",
  skewX: "number",
  opacity: "number",
  visible: "boolean",
};

/** A bone is rigid: no scale, no skew (SPEC §22.1). */
const BONE_PROPS: Record<string, PropKind> = {
  x: "number",
  y: "number",
  rotation: "number",
  opacity: "number",
  visible: "boolean",
};

const SHAPE_STYLE_PROPS: Record<string, PropKind> = {
  fill: "color",
  "stroke.color": "color",
  "stroke.width": "number",
  "stroke.trimStart": "number",
  "stroke.trimEnd": "number",
  "stroke.trimOffset": "number",
  "stroke.dashOffset": "number",
};

const NODE_EXTRA_PROPS: Record<Node["type"], Record<string, PropKind>> = {
  group: {},
  path: { ...SHAPE_STYLE_PROPS, d: "path" },
  ellipse: {
    ...SHAPE_STYLE_PROPS,
    cx: "number",
    cy: "number",
    rx: "number",
    ry: "number",
  },
  rect: {
    ...SHAPE_STYLE_PROPS,
    cx: "number",
    cy: "number",
    width: "number",
    height: "number",
    radius: "number",
  },
  emitter: {
    rate: "number",
  },
  text: {
    ...SHAPE_STYLE_PROPS,
    size: "number",
    letterSpacing: "number",
  },
  instance: {},
  bone: {},
  bones: {},
};

export type GradientPropRef =
  | { kind: "linearCoord"; field: "x1" | "y1" | "x2" | "y2" }
  | { kind: "radialCoord"; field: "cx" | "cy" | "r" | "fx" | "fy" }
  | { kind: "stopColor"; index: number }
  | { kind: "stopOffset"; index: number };

const GRADIENT_STOP_RE = /^fill\.stops\.(0|[1-9]\d*)\.(color|offset)$/;
const LINEAR_FIELDS = new Set(["x1", "y1", "x2", "y2"]);
const RADIAL_FIELDS = new Set(["cx", "cy", "r", "fx", "fy"]);

/** Parse a dotted gradient sub-property path (`fill.x1`, `fill.stops.0.color`, etc.). */
export function parseGradientProp(prop: string): GradientPropRef | null {
  if (!prop.startsWith("fill.")) return null;
  const sub = prop.slice(5);
  if (LINEAR_FIELDS.has(sub)) return { kind: "linearCoord", field: sub as "x1" | "y1" | "x2" | "y2" };
  if (RADIAL_FIELDS.has(sub)) return { kind: "radialCoord", field: sub as "cx" | "cy" | "r" | "fx" | "fy" };
  const m = GRADIENT_STOP_RE.exec(prop);
  if (!m) return null;
  const index = Number(m[1]);
  if (!Number.isSafeInteger(index) || index < 0) return null;
  return m[2] === "color" ? { kind: "stopColor", index } : { kind: "stopOffset", index };
}

function getNodeGradient(node: Node): { type: "linear" | "radial"; stops: { offset: number; color: string }[]; [k: string]: unknown } | null {
  if (node.type !== "path" && node.type !== "ellipse" && node.type !== "rect" && node.type !== "text") {
    return null;
  }
  const f = node.fill;
  if (f && typeof f === "object" && (f.type === "linear" || f.type === "radial") && Array.isArray(f.stops)) {
    return f as unknown as { type: "linear" | "radial"; stops: { offset: number; color: string }[]; [k: string]: unknown };
  }
  return null;
}

export function gradientPropsForNode(node: Node): string[] {
  const g = getNodeGradient(node);
  if (!g) return [];
  const out: string[] =
    g.type === "linear"
      ? ["fill.x1", "fill.y1", "fill.x2", "fill.y2"]
      : ["fill.cx", "fill.cy", "fill.r", "fill.fx", "fill.fy"];
  for (let i = 0; i < g.stops.length; i++) {
    out.push(`fill.stops.${i}.offset`, `fill.stops.${i}.color`);
  }
  return out;
}

/** The nodes inside a container node (a group or a bone), or undefined for any other node. */
export function childNodes(node: Node): Node[] | undefined {
  if (node.type === "group") return node.children;
  if (node.type === "bone" || node.type === "bones") return node.children ?? [];
  return undefined;
}

export function animatablePropsForNode(node: Node): string[] {
  if (node.type === "bone") return Object.keys(BONE_PROPS);
  if (node.type === "bones") return [];
  const extra = hasOwn(NODE_EXTRA_PROPS, node.type) ? NODE_EXTRA_PROPS[node.type] : undefined;
  const gradProps = gradientPropsForNode(node);
  const extraKeys = extra ? Object.keys(extra) : [];
  if (gradProps.length === 0) {
    return [...Object.keys(BASE_PROPS), ...extraKeys];
  }
  // When fill is a gradient, `fill` itself is not solid-animatable; list gradient sub-paths instead
  return [...Object.keys(BASE_PROPS), ...extraKeys.filter((k) => k !== "fill"), ...gradProps];
}

export function getPropKind(node: Node, prop: string): PropKind | undefined {
  if (node.type === "bone") return hasOwn(BONE_PROPS, prop) ? BONE_PROPS[prop] : undefined;
  if (node.type === "bones") return undefined;
  if (hasOwn(BASE_PROPS, prop)) return BASE_PROPS[prop];
  if (!hasOwn(NODE_EXTRA_PROPS, node.type)) return undefined;
  const extra = NODE_EXTRA_PROPS[node.type];
  if (hasOwn(extra, prop)) return extra[prop];
  const gp = parseGradientProp(prop);
  if (gp) {
    const g = getNodeGradient(node);
    if (!g) return undefined;
    if (gp.kind === "linearCoord") return g.type === "linear" ? "number" : undefined;
    if (gp.kind === "radialCoord") return g.type === "radial" ? "number" : undefined;
    if (gp.index >= g.stops.length) return undefined;
    return gp.kind === "stopColor" ? "color" : "number";
  }
  return undefined;
}

export function parsePropPath(path: string): { nodeId: string; prop: string } | null {
  const dot = path.indexOf(".");
  if (dot <= 0 || dot === path.length - 1) return null;
  return { nodeId: path.slice(0, dot), prop: path.slice(dot + 1) };
}

/** Check whether a shape/text node's fill is a gradient. */
export function hasGradientFill(node: Node): boolean {
  return getNodeGradient(node) !== null;
}

const NUM_DEFAULTS: Record<string, number> = {
  x: 0, y: 0, rotation: 0, skewX: 0, scaleX: 1, scaleY: 1, opacity: 1,
  rate: 0, cx: 0, cy: 0, rx: 0, ry: 0, width: 0, height: 0, radius: 0, size: 0, letterSpacing: 0,
};

/** Read the rest value of a concrete animatable property from a node. */
export function getRestPropValue(node: Node, prop: string): Value | undefined {
  if (!getPropKind(node, prop)) return undefined;
  if (prop === "scale") return (node as { scaleX?: number }).scaleX ?? 1;
  if (prop === "visible") return node.visible ?? true;
  if (prop === "d") return (node as Extract<Node, { type: "path" }>).d;
  if (prop === "fill") { const f = (node as ShapeNode).fill; return typeof f === "string" ? f : "#00000000"; }
  if (prop.startsWith("stroke.")) {
    const k = prop.slice(7);
    const st = (node as ShapeNode).stroke as Record<string, Value> | undefined;
    return st?.[k] ?? (k === "color" ? "#00000000" : k === "trimEnd" ? 1 : 0);
  }
  if (hasOwn(NUM_DEFAULTS, prop)) {
    return ((node as unknown as Record<string, Value>)[prop] as number | undefined) ?? NUM_DEFAULTS[prop];
  }
  const gp = parseGradientProp(prop);
  const g = gp ? getNodeGradient(node) : null;
  if (!gp || !g) return undefined;
  if (gp.kind === "linearCoord") return g[gp.field] as number;
  if (gp.kind === "radialCoord") {
    return (g[gp.field] as number | undefined) ?? (gp.field === "fx" ? (g.cx as number) : (g.cy as number));
  }
  return gp.kind === "stopColor" ? g.stops[gp.index]!.color : g.stops[gp.index]!.offset;
}

/** Collect all nodes in document order into a map and list. */
export function indexNodes(nodes: Node[]): {
  map: Map<string, Node>;
  order: Node[];
  parentMap: Map<string, string | null>;
} {
  const map = new Map<string, Node>();
  const order: Node[] = [];
  const parentMap = new Map<string, string | null>();

  const walk = (list: Node[], parentId: string | null): void => {
    for (const node of list) {
      map.set(node.id, node);
      order.push(node);
      parentMap.set(node.id, parentId);
      const kids = childNodes(node);
      if (kids) walk(kids, node.id);
    }
  };
  walk(nodes, null);
  return { map, order, parentMap };
}
