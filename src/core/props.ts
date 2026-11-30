import type { Node, ShapeNode, Value } from "./types.ts";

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
};

export type GradientPropRef =
  | { kind: "linearCoord"; field: "x1" | "y1" | "x2" | "y2" }
  | { kind: "radialCoord"; field: "cx" | "cy" | "r" | "fx" | "fy" }
  | { kind: "stopColor"; index: number }
  | { kind: "stopOffset"; index: number };

const GRADIENT_STOP_RE = /^fill\.stops\.(0|[1-9]\d*)\.(color|offset)$/;

/** Parse a dotted gradient sub-property path (`fill.x1`, `fill.stops.0.color`, etc.). */
export function parseGradientProp(prop: string): GradientPropRef | null {
  switch (prop) {
    case "fill.x1":
      return { kind: "linearCoord", field: "x1" };
    case "fill.y1":
      return { kind: "linearCoord", field: "y1" };
    case "fill.x2":
      return { kind: "linearCoord", field: "x2" };
    case "fill.y2":
      return { kind: "linearCoord", field: "y2" };
    case "fill.cx":
      return { kind: "radialCoord", field: "cx" };
    case "fill.cy":
      return { kind: "radialCoord", field: "cy" };
    case "fill.r":
      return { kind: "radialCoord", field: "r" };
    case "fill.fx":
      return { kind: "radialCoord", field: "fx" };
    case "fill.fy":
      return { kind: "radialCoord", field: "fy" };
  }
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

export function animatablePropsForNode(node: Node): string[] {
  const extra = Object.prototype.hasOwnProperty.call(NODE_EXTRA_PROPS, node.type)
    ? NODE_EXTRA_PROPS[node.type]
    : undefined;
  const gradProps = gradientPropsForNode(node);
  const extraKeys = extra ? Object.keys(extra) : [];
  if (gradProps.length === 0) {
    return [...Object.keys(BASE_PROPS), ...extraKeys];
  }
  // When fill is a gradient, `fill` itself is not solid-animatable; list gradient sub-paths instead
  return [...Object.keys(BASE_PROPS), ...extraKeys.filter((k) => k !== "fill"), ...gradProps];
}

export function getPropKind(node: Node, prop: string): PropKind | undefined {
  if (Object.prototype.hasOwnProperty.call(BASE_PROPS, prop)) {
    return BASE_PROPS[prop];
  }
  if (!Object.prototype.hasOwnProperty.call(NODE_EXTRA_PROPS, node.type)) {
    return undefined;
  }
  const extra = NODE_EXTRA_PROPS[node.type];
  if (Object.prototype.hasOwnProperty.call(extra, prop)) {
    return extra[prop];
  }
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

/** Read the rest value of a concrete animatable property from a node. */
export function getRestPropValue(node: Node, prop: string): Value | undefined {
  switch (prop) {
    case "x":
      return node.x ?? 0;
    case "y":
      return node.y ?? 0;
    case "rotation":
      return node.rotation ?? 0;
    case "scaleX":
      return node.scaleX ?? 1;
    case "scaleY":
      return node.scaleY ?? 1;
    case "scale":
      return node.scaleX ?? 1;
    case "skewX":
      return node.skewX ?? 0;
    case "opacity":
      return node.opacity ?? 1;
    case "visible":
      return node.visible ?? true;
  }

  if (node.type === "emitter") {
    if (prop === "rate") return node.rate ?? 0;
    return undefined;
  }

  if (node.type === "group" || node.type === "instance") return undefined;

  const shape = node as ShapeNode;
  switch (prop) {
    case "fill":
      return typeof shape.fill === "string" ? shape.fill : "#00000000";
    case "stroke.color":
      return shape.stroke?.color ?? "#00000000";
    case "stroke.width":
      return shape.stroke?.width ?? 0;
    case "stroke.trimStart":
      return shape.stroke?.trimStart ?? 0;
    case "stroke.trimEnd":
      return shape.stroke?.trimEnd ?? 1;
    case "stroke.trimOffset":
      return shape.stroke?.trimOffset ?? 0;
    case "stroke.dashOffset":
      return shape.stroke?.dashOffset ?? 0;
  }

  if (node.type === "path" && prop === "d") return node.d;
  if (node.type === "ellipse") {
    if (prop === "cx") return node.cx ?? 0;
    if (prop === "cy") return node.cy ?? 0;
    if (prop === "rx") return node.rx;
    if (prop === "ry") return node.ry;
  }
  if (node.type === "rect") {
    if (prop === "cx") return node.cx ?? 0;
    if (prop === "cy") return node.cy ?? 0;
    if (prop === "width") return node.width;
    if (prop === "height") return node.height;
    if (prop === "radius") return node.radius ?? 0;
  }
  if (node.type === "text") {
    if (prop === "size") return node.size;
    if (prop === "letterSpacing") return node.letterSpacing ?? 0;
  }

  const gp = parseGradientProp(prop);
  if (gp) {
    const g = getNodeGradient(node);
    if (!g) return undefined;
    if (gp.kind === "linearCoord" && g.type === "linear") {
      return g[gp.field] as number;
    }
    if (gp.kind === "radialCoord" && g.type === "radial") {
      if (gp.field === "fx") return (g.fx as number | undefined) ?? (g.cx as number);
      if (gp.field === "fy") return (g.fy as number | undefined) ?? (g.cy as number);
      return g[gp.field] as number;
    }
    if (gp.kind === "stopColor" && gp.index < g.stops.length) {
      return g.stops[gp.index]!.color;
    }
    if (gp.kind === "stopOffset" && gp.index < g.stops.length) {
      return g.stops[gp.index]!.offset;
    }
  }
  return undefined;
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
      if (node.type === "group") {
        walk(node.children, node.id);
      }
    }
  };
  walk(nodes, null);
  return { map, order, parentMap };
}
