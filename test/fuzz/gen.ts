/**
 * Seeded generator of random VALID Wisp documents and drive scripts.
 * Covers every feature in SPEC 0.1.4 – 0.1.7 controlled by `SpecFeatures`.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SeededRng } from "../../src/core/prng.ts";
import type {
  Action,
  Binding,
  BoneNode,
  Clip,
  Color,
  ComponentDef,
  Constraint,
  Ease,
  EmitterNode,
  GroupNode,
  InputDef,
  InstanceNode,
  Keyframe,
  Layer,
  Listener,
  Node,
  Osc,
  Paint,
  PathNode,
  PointerEventName,
  Pose,
  RectNode,
  EllipseNode,
  ShapeNode,
  SpringSpec,
  State,
  Stroke,
  TextNode,
  Transition,
  WispDoc,
} from "../../src/core/types.ts";

let cachedFuzzFontB64: string | undefined;
function getFuzzFontB64(): string {
  cachedFuzzFontB64 ??= readFileSync(
    fileURLToPath(new URL("../fixtures/fonts/WispTestSans-Regular.ttf", import.meta.url)),
  ).toString("base64");
  return cachedFuzzFontB64;
}
import type { DriveScript, DriveStep } from "./compare.ts";
import type { SpecFeatures } from "./features.ts";

export interface GeneratedCase {
  seed: number;
  doc: WispDoc;
  script: DriveScript;
}

interface NodeMeta {
  id: string;
  type: Node["type"];
  /** Approximate center in artboard space for targeted pointer events. */
  approxX: number;
  approxY: number;
  numericProps: string[];
  colorProps: string[];
  boolProps: string[];
  pathTemplate?: "openCurve" | "closedQuad";
}

const EASES: Ease[] = [
  "linear",
  "inSine",
  "outSine",
  "inOutSine",
  "inQuad",
  "outQuad",
  "inOutQuad",
  "inCubic",
  "outCubic",
  "inOutCubic",
  "inBack",
  "outBack",
  "inOutBack",
  "outElastic",
  "outBounce",
  "hold",
  [0.25, -0.3, 0.75, 1.35],
  [0.42, 0, 0.58, 1],
];

const CAPS: NonNullable<Stroke["cap"]>[] = ["butt", "round", "square"];
const JOINS: NonNullable<Stroke["join"]>[] = ["miter", "round", "bevel"];
const BLEND_MODES = ["source-over", "multiply", "screen", "overlay"];
const POINTER_EVENTS: PointerEventName[] = [
  "pointerdown",
  "pointerup",
  "click",
  "pointerenter",
  "pointerleave",
  "pointermove",
];

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function pick<T>(rng: SeededRng, arr: readonly T[]): T {
  return arr[Math.floor(rng.next() * arr.length)]!;
}

function int(rng: SeededRng, min: number, max: number): number {
  return min + Math.floor(rng.next() * (max - min + 1));
}

function chance(rng: SeededRng, p: number): boolean {
  return rng.next() < p;
}

function randomHexColor(rng: SeededRng): string {
  const r = int(rng, 0, 255).toString(16).padStart(2, "0");
  const g = int(rng, 0, 255).toString(16).padStart(2, "0");
  const b = int(rng, 0, 255).toString(16).padStart(2, "0");
  if (chance(rng, 0.25)) {
    const a = int(rng, 40, 255).toString(16).padStart(2, "0");
    return `#${r}${g}${b}${a}`;
  }
  return `#${r}${g}${b}`;
}

function randomColor(rng: SeededRng, paletteKeys: string[]): Color {
  if (paletteKeys.length > 0 && chance(rng, 0.4)) {
    return `$${pick(rng, paletteKeys)}`;
  }
  const roll = rng.next();
  if (roll < 0.6) return randomHexColor(rng);
  if (roll < 0.85) {
    return `rgba(${int(rng, 0, 255)}, ${int(rng, 0, 255)}, ${int(rng, 0, 255)}, ${round2(rng.range(0.2, 1))})`;
  }
  return `rgb(${int(rng, 0, 255)}, ${int(rng, 0, 255)}, ${int(rng, 0, 255)})`;
}

function randomArcPathD(rng: SeededRng, cx: number, cy: number): string {
  const x0 = round2(cx + rng.range(-35, -10));
  const y0 = round2(cy + rng.range(-25, 25));
  const dx = round2(rng.range(25, 70));
  const dy = round2(rng.range(-30, 30));
  const x1 = round2(x0 + dx);
  const y1 = round2(y0 + dy);
  const roll = rng.next();
  // Cover: zero radius, out-of-range radii that require scaling, rotated ellipse, relative 'a'
  const rx = roll < 0.1 ? 0 : roll < 0.3 ? round2(rng.range(4, 12)) : round2(rng.range(18, 55));
  const ry = roll < 0.3 ? round2(rng.range(4, 12)) : round2(rng.range(14, 48));
  const rot = chance(rng, 0.5) ? round2(rng.range(-60, 60)) : 0;
  const largeArc = chance(rng, 0.5) ? 1 : 0;
  const sweep = chance(rng, 0.5) ? 1 : 0;
  if (chance(rng, 0.45)) {
    const dx2 = round2(rng.range(-35, 20));
    const dy2 = round2(rng.range(15, 45));
    const rx2 = round2(rng.range(12, 42));
    const ry2 = round2(rng.range(12, 42));
    const rot2 = round2(rng.range(-45, 45));
    const la2 = chance(rng, 0.5) ? 1 : 0;
    const sw2 = chance(rng, 0.5) ? 1 : 0;
    return `M ${x0} ${y0} a ${rx} ${ry} ${rot} ${largeArc} ${sweep} ${dx} ${dy} ${rx2} ${ry2} ${rot2} ${la2} ${sw2} ${dx2} ${dy2}`;
  }
  const close = chance(rng, 0.35) ? " Z" : "";
  return `M ${x0} ${y0} A ${rx} ${ry} ${rot} ${largeArc} ${sweep} ${x1} ${y1}${close}`;
}

function randomPathD(rng: SeededRng, template: "openCurve" | "closedQuad", cx: number, cy: number): string {
  const jitter = () => round2(rng.range(-18, 18));
  if (template === "closedQuad") {
    const x0 = round2(cx - 25 + jitter());
    const y0 = round2(cy - 20 + jitter());
    const x1 = round2(cx + 25 + jitter());
    const y1 = round2(cy - 20 + jitter());
    const x2 = round2(cx + 25 + jitter());
    const y2 = round2(cy + 20 + jitter());
    const x3 = round2(cx - 25 + jitter());
    const y3 = round2(cy + 20 + jitter());
    return `M ${x0} ${y0} L ${x1} ${y1} L ${x2} ${y2} L ${x3} ${y3} Z`;
  }
  const x0 = round2(cx - 30 + jitter());
  const y0 = round2(cy + jitter());
  const c1x = round2(cx - 10 + jitter());
  const c1y = round2(cy - 30 + jitter());
  const c2x = round2(cx + 10 + jitter());
  const c2y = round2(cy + 30 + jitter());
  const x1 = round2(cx + 30 + jitter());
  const y1 = round2(cy + jitter());
  return `M ${x0} ${y0} C ${c1x} ${c1y} ${c2x} ${c2y} ${x1} ${y1}`;
}

function randomPaint(rng: SeededRng, paletteKeys: string[], cx: number, cy: number): Paint {
  const roll = rng.next();
  if (roll < 0.65) return randomColor(rng, paletteKeys);
  if (roll < 0.85) {
    return {
      type: "linear",
      x1: round2(cx - 30),
      y1: round2(cy - 30),
      x2: round2(cx + 30),
      y2: round2(cy + 30),
      stops: [
        { offset: 0, color: randomColor(rng, paletteKeys) },
        { offset: 1, color: randomColor(rng, paletteKeys) },
      ],
    };
  }
  return {
    type: "radial",
    cx: round2(cx),
    cy: round2(cy),
    r: round2(rng.range(15, 55)),
    stops: [
      { offset: 0, color: randomColor(rng, paletteKeys) },
      { offset: 1, color: randomColor(rng, paletteKeys) },
    ],
  };
}

function randomStroke(rng: SeededRng, paletteKeys: string[], features: SpecFeatures): Stroke {
  const stroke: Stroke = {
    color: randomColor(rng, paletteKeys),
    width: round2(rng.range(1, 8)),
    cap: pick(rng, CAPS),
    join: pick(rng, JOINS),
  };
  if (chance(rng, 0.35)) {
    stroke.dash = [round2(rng.range(2, 10)), round2(rng.range(2, 8))];
    if (features.strokeTrim && chance(rng, 0.6)) {
      stroke.dashOffset = round2(rng.range(-20, 20));
    }
  }
  if (features.strokeTrim && chance(rng, 0.45)) {
    if (chance(rng, 0.25)) {
      // Exercise §3.3 rev 0.2.4 empty-span threshold (1e-9) with spans across 1e-15..1e-8
      const ts = chance(rng, 0.5) ? 0 : round2(rng.range(0, 0.4));
      const span = Math.pow(10, rng.range(-15, -8));
      stroke.trimStart = ts;
      stroke.trimEnd = ts + span;
    } else {
      const ts = round2(rng.range(0, 0.4));
      const te = round2(rng.range(ts + 0.1, 1));
      stroke.trimStart = ts;
      stroke.trimEnd = te;
    }
    if (chance(rng, 0.5)) stroke.trimOffset = round2(rng.range(-0.5, 0.5));
  }
  return stroke;
}

function addBaseTransform(rng: SeededRng, node: Partial<Node>, cx: number, cy: number): void {
  if (chance(rng, 0.5)) node.x = round2(rng.range(-25, 25));
  if (chance(rng, 0.5)) node.y = round2(rng.range(-25, 25));
  if (chance(rng, 0.45)) node.rotation = round2(rng.range(-45, 45));
  if (chance(rng, 0.35)) node.scaleX = round2(rng.range(0.5, 1.5));
  if (chance(rng, 0.35)) node.scaleY = round2(rng.range(0.5, 1.5));
  if (chance(rng, 0.35)) node.origin = [round2(cx), round2(cy)];
  if (chance(rng, 0.3)) node.opacity = round2(rng.range(0.3, 1));
  if (chance(rng, 0.1)) node.visible = false;
}

export function generateCase(seed: number, features: SpecFeatures): GeneratedCase {
  const rng = new SeededRng(seed);
  const canRest = features.restAndStrings021 && chance(rng, 0.45);
  const width = pick(rng, [200, 300, 400]);
  const height = pick(rng, [200, 300, 400]);

  // 1. Palette
  const paletteCount = int(rng, 2, 4);
  const palette: Record<string, Color> = {};
  const paletteKeys: string[] = [];
  for (let i = 0; i < paletteCount; i++) {
    const k = `c${i}`;
    palette[k] = randomHexColor(rng);
    paletteKeys.push(k);
  }

  // 2. Nodes (groups, rects, ellipses, paths, emitters)
  let nextNodeNum = 0;
  const allMetas: NodeMeta[] = [];
  const shapeIds: string[] = [];
  const hittableIds: string[] = [];
  const emitterIds: string[] = [];

  const makeShape = (id: string, approxX: number, approxY: number): ShapeNode => {
    const kind = pick(rng, ["rect", "ellipse", "path"] as const);
    const hasFill = chance(rng, 0.8);
    const hasStroke = !hasFill || chance(rng, 0.65);
    const fill = hasFill ? randomPaint(rng, paletteKeys, approxX, approxY) : undefined;
    const stroke = hasStroke ? randomStroke(rng, paletteKeys, features) : undefined;
    const numericProps = ["x", "y", "rotation", "scaleX", "scaleY", "opacity"];
    const colorProps: string[] = [];
    if (typeof fill === "string") {
      colorProps.push("fill");
    } else if (features.errata018 && fill && typeof fill === "object") {
      if (fill.type === "linear") {
        numericProps.push("fill.x1", "fill.y1", "fill.x2", "fill.y2");
      } else {
        numericProps.push("fill.cx", "fill.cy", "fill.r", "fill.fx", "fill.fy");
      }
      for (let si = 0; si < fill.stops.length; si++) {
        numericProps.push(`fill.stops.${si}.offset`);
        colorProps.push(`fill.stops.${si}.color`);
      }
    }
    if (stroke) {
      numericProps.push("stroke.width");
      colorProps.push("stroke.color");
      if (features.strokeTrim) {
        numericProps.push("stroke.dashOffset", "stroke.trimStart", "stroke.trimEnd", "stroke.trimOffset");
      }
    }
    const boolProps = ["visible"];

    let node: ShapeNode;
    let pathTemplate: NodeMeta["pathTemplate"];
    if (kind === "rect") {
      const rw = round2(rng.range(24, 90));
      const rh = round2(rng.range(24, 90));
      const r: RectNode = {
        id,
        type: "rect",
        cx: round2(approxX),
        cy: round2(approxY),
        width: rw,
        height: rh,
      };
      if (chance(rng, 0.5)) r.radius = round2(rng.range(0, 14));
      numericProps.push("cx", "cy", "width", "height", "radius");
      node = r;
    } else if (kind === "ellipse") {
      const e: EllipseNode = {
        id,
        type: "ellipse",
        cx: round2(approxX),
        cy: round2(approxY),
        rx: round2(rng.range(12, 45)),
        ry: round2(rng.range(12, 45)),
      };
      numericProps.push("cx", "cy", "rx", "ry");
      node = e;
    } else {
      const useArc = chance(rng, 0.28);
      if (!useArc) {
        pathTemplate = chance(rng, 0.5) ? "closedQuad" : "openCurve";
      }
      const p: PathNode = {
        id,
        type: "path",
        d: useArc ? randomArcPathD(rng, approxX, approxY) : randomPathD(rng, pathTemplate!, approxX, approxY),
      };
      if (chance(rng, 0.25)) p.fillRule = "evenodd";
      node = p;
    }

    if (fill !== undefined) node.fill = fill;
    if (stroke !== undefined) node.stroke = stroke;
    if (chance(rng, 0.2)) {
      node.shadow = {
        color: randomColor(rng, paletteKeys),
        blur: round2(rng.range(1, 8)),
        x: round2(rng.range(-4, 4)),
        y: round2(rng.range(-4, 4)),
      };
    }
    if (chance(rng, 0.2)) node.blend = pick(rng, BLEND_MODES);
    addBaseTransform(rng, node, approxX, approxY);

    shapeIds.push(id);
    hittableIds.push(id);
    allMetas.push({ id, type: kind, approxX, approxY, numericProps, colorProps, boolProps, pathTemplate });
    return node;
  };

  const makeEmitter = (id: string, approxX: number, approxY: number): EmitterNode => {
    const particle: Omit<EllipseNode, "id"> = {
      type: "ellipse",
      cx: 0,
      cy: 0,
      rx: round2(rng.range(2, 6)),
      ry: round2(rng.range(2, 6)),
      fill: randomColor(rng, paletteKeys),
    };
    const em: EmitterNode = {
      id,
      type: "emitter",
      x: round2(approxX),
      y: round2(approxY),
      particle,
      rate: round2(rng.range(4, 24)),
      max: int(rng, 6, 28),
      life: chance(rng, 0.5) ? round2(rng.range(0.25, 1.2)) : [round2(rng.range(0.2, 0.5)), round2(rng.range(0.6, 1.2))],
      speed: chance(rng, 0.5) ? round2(rng.range(10, 60)) : [round2(rng.range(5, 25)), round2(rng.range(30, 80))],
      angle: chance(rng, 0.5) ? round2(rng.range(-180, 180)) : [round2(rng.range(-120, 0)), round2(rng.range(10, 120))],
      spawnX: chance(rng, 0.4) ? [-8, 8] : 0,
      spawnY: chance(rng, 0.4) ? [-8, 8] : 0,
      gravity: [round2(rng.range(-30, 30)), round2(rng.range(-40, 60))],
      drag: round2(rng.range(0, 1.5)),
      spin: chance(rng, 0.4) ? [-90, 90] : 0,
      scaleOverLife: [round2(rng.range(0.5, 1.2)), round2(rng.range(0.1, 1.0))],
      opacityOverLife: [round2(rng.range(0.7, 1)), round2(rng.range(0, 0.4))],
    };
    if (features.emitterColors && chance(rng, 0.6)) {
      em.colors = [randomColor(rng, paletteKeys), randomColor(rng, paletteKeys), randomColor(rng, paletteKeys)];
    }
    emitterIds.push(id);
    allMetas.push({
      id,
      type: "emitter",
      approxX,
      approxY,
      numericProps: ["x", "y", "rotation", "scaleX", "scaleY", "opacity", "rate"],
      colorProps: [],
      boolProps: ["visible"],
    });
    return em;
  };

  const makeNode = (depth: number): Node => {
    const id = `n${nextNodeNum++}`;
    const approxX = round2(rng.range(width * 0.2, width * 0.8));
    const approxY = round2(rng.range(height * 0.2, height * 0.8));

    if (depth < 2 && chance(rng, depth === 0 ? 0.42 : 0.25)) {
      const childCount = int(rng, 1, 3);
      const children: Node[] = [];
      for (let i = 0; i < childCount; i++) {
        children.push(makeNode(depth + 1));
      }
      const g: GroupNode = { id, type: "group", children };
      addBaseTransform(rng, g, approxX, approxY);
      hittableIds.push(id);
      allMetas.push({
        id,
        type: "group",
        approxX,
        approxY,
        numericProps: ["x", "y", "rotation", "scaleX", "scaleY", "opacity"],
        colorProps: [],
        boolProps: ["visible"],
      });
      return g;
    }

    if (!canRest && emitterIds.length < 1 && chance(rng, 0.22)) {
      return makeEmitter(id, approxX, approxY);
    }
    return makeShape(id, approxX, approxY);
  };

  const rootCount = int(rng, 2, 4);
  const nodes: Node[] = [];
  for (let i = 0; i < rootCount; i++) {
    nodes.push(makeNode(0));
  }
  // Ensure at least one shape node exists for hit testing & clips
  if (shapeIds.length === 0) {
    nodes.push(makeShape(`n${nextNodeNum++}`, width / 2, height / 2));
  }

  // 0.3.0: a rig — a chain of bones (written out or as a run), a path skinned to it, and constraints (SPEC §22)
  const constraints: Constraint[] = [];
  if (features.bones030 && chance(rng, 0.75)) {
    const count = int(rng, 2, 4);
    const len = round2(rng.range(18, 36));
    const pts: [number, number][] = [[round2(rng.range(width * 0.25, width * 0.5)), round2(rng.range(height * 0.3, height * 0.7))]];
    let heading = rng.range(-40, 40);
    for (let i = 0; i < count; i++) {
      heading += rng.range(-25, 25);
      const from = pts[i]!;
      pts.push([round2(from[0] + len * Math.cos((heading * Math.PI) / 180)), round2(from[1] + len * Math.sin((heading * Math.PI) / 180))]);
    }
    const useRun = chance(rng, 0.4);
    const runId = `rg${nextNodeNum++}`;
    const boneIds = pts.slice(1).map((_, i) => (useRun ? `${runId}${i + 1}` : `n${nextNodeNum++}`));
    const tipPoint = pts[count]!;
    const rider: Node[] = chance(rng, 0.5)
      ? [{ id: `n${nextNodeNum++}`, type: "ellipse", cx: tipPoint[0], cy: tipPoint[1], rx: 5, ry: 4, fill: randomColor(rng, paletteKeys) }]
      : [];
    let boneTree: Node;
    if (useRun) {
      boneTree = { id: runId, type: "bones", points: pts, ...(rider.length ? { children: rider } : {}) } as Node;
    } else {
      let below: Node[] = rider;
      for (let i = count - 1; i >= 0; i--) {
        const bone: BoneNode = {
          id: boneIds[i]!,
          type: "bone",
          // A child bone may leave `from` out: it is then its parent's `to`.
          ...(i === 0 || chance(rng, 0.5) ? { from: pts[i]! } : {}),
          to: pts[i + 1]!,
          ...(below.length ? { children: below } : {}),
          ...(chance(rng, 0.3) ? { rotation: round2(rng.range(-50, 50)) } : {}),
        };
        below = [bone];
      }
      boneTree = below[0]!;
    }
    for (let i = 0; i < count; i++) {
      allMetas.push({
        id: boneIds[i]!,
        type: "bone",
        approxX: pts[i]![0],
        approxY: pts[i]![1],
        numericProps: ["x", "y", "rotation", "opacity"],
        colorProps: [],
        boolProps: ["visible"],
      });
    }

    // The skin: the limb's centre line with a thick stroke, or an outline around it.
    const half = round2(rng.range(3, 9));
    const fmt = (p: readonly [number, number]): string => `${round2(p[0])} ${round2(p[1])}`;
    const skinPath: PathNode = { id: `n${nextNodeNum++}`, type: "path", d: "" };
    if (chance(rng, 0.5)) {
      skinPath.d = `M ${pts.map(fmt).join(" L ")}`;
      skinPath.fill = null;
      skinPath.stroke = { color: randomColor(rng, paletteKeys), width: half * 2, cap: "round", join: "round" };
    } else {
      const side = (sign: number): [number, number][] =>
        pts.map((p, i) => {
          const a = pts[Math.max(0, i - 1)]!, b = pts[Math.min(count, i + 1)]!;
          const dx = b[0] - a[0], dy = b[1] - a[1];
          const l = Math.sqrt(dx * dx + dy * dy) || 1;
          return [p[0] - (dy / l) * half * sign, p[1] + (dx / l) * half * sign];
        });
      skinPath.d = `M ${side(1).map(fmt).join(" L ")} L ${side(-1).reverse().map(fmt).join(" L ")} Z`;
      skinPath.fill = randomColor(rng, paletteKeys);
    }
    const listed = useRun && chance(rng, 0.5) ? [runId] : boneIds.slice(0, int(rng, 1, count));
    skinPath.skin = {
      bones: listed,
      ...(chance(rng, 0.4) ? { falloff: round2(rng.range(2, len)) } : {}),
      ...(chance(rng, 0.3) ? { detail: round2(rng.range(2, 12)) } : {}),
    };

    // Together in a transformed group, or the path outside the bones' group, or both at the root.
    const layout = rng.next();
    if (layout < 0.4) {
      const g: GroupNode = { id: `n${nextNodeNum++}`, type: "group", children: [skinPath, boneTree] };
      addBaseTransform(rng, g, pts[0]![0], pts[0]![1]);
      delete g.visible;
      nodes.push(g);
    } else if (layout < 0.6) {
      const g: GroupNode = { id: `n${nextNodeNum++}`, type: "group", children: [boneTree] };
      addBaseTransform(rng, g, pts[0]![0], pts[0]![1]);
      delete g.visible;
      nodes.push(skinPath, g);
    } else {
      nodes.push(skinPath, boneTree);
    }

    const spring = (): SpringSpec =>
      chance(rng, 0.5)
        ? { smooth: round2(rng.range(0.04, 0.2)) }
        : { stiffness: round2(rng.range(80, 240)), damping: round2(rng.range(10, 26)) };
    if (chance(rng, 0.65)) {
      const target = shapeIds.length > 0 && chance(rng, 0.35) ? pick(rng, shapeIds) : { x: "pointer.x", y: "pointer.y" };
      constraints.push({
        type: "ik",
        bones: boneIds.slice(0, chance(rng, 0.8) ? 2 : 1),
        target,
        ...(chance(rng, 0.6) ? { bend: pick(rng, [1, -1] as const) } : {}),
        ...(chance(rng, 0.5) ? { spring: spring() } : {}),
        ...(chance(rng, 0.3) ? { soften: round2(rng.range(1, 14)) } : {}),
        ...(chance(rng, 0.5) ? { mix: chance(rng, 0.5) ? round2(rng.range(0, 1)) : "pointer.down ? 1 : 0.25" } : {}),
      });
    }
    if (chance(rng, 0.5)) {
      constraints.push({
        type: "follow",
        bones: useRun && chance(rng, 0.5) ? [runId] : boneIds,
        spring: spring(),
        ...(chance(rng, 0.4) ? { gain: round2(rng.range(0.3, 1.6)) } : {}),
        ...(chance(rng, 0.3) ? { mix: round2(rng.range(0, 1)) } : {}),
      });
    }
    // A wave never rests, so restable cases go without one.
    if (!canRest && chance(rng, 0.5)) {
      constraints.push({
        type: "wave",
        bones: boneIds,
        amp: chance(rng, 0.5) ? round2(rng.range(2, 14)) : [round2(rng.range(0, 4)), round2(rng.range(4, 16))],
        freq: round2(rng.range(0.3, 2.2)),
        ...(chance(rng, 0.5) ? { spread: round2(rng.range(0, 0.5)) } : {}),
        ...(chance(rng, 0.3) ? { phase: round2(rng.range(0, 1)) } : {}),
      });
    }
  }

  // Optionally attach a clip shape to one group (or shape in 0.2.5+) using a sibling/external shape id
  const collectIds = (n: Node, out: Set<string>): void => {
    out.add(n.id);
    if (n.type === "group") {
      for (const c of n.children) collectIds(c, out);
    }
  };
  const findNodeById = (list: Node[], id: string): Node | undefined => {
    for (const node of list) {
      if (node.id === id) return node;
      if (node.type === "group") {
        const hit = findNodeById(node.children, id);
        if (hit) return hit;
      }
    }
    return undefined;
  };
  let clipMaskId: string | undefined;
  for (const n of nodes) {
    if (n.type === "group" && chance(rng, features.fitClip025 ? 0.65 : 0.35)) {
      const inside = new Set<string>();
      collectIds(n, inside);
      const outsideShapes = shapeIds.filter((sid) => !inside.has(sid));
      if (outsideShapes.length > 0) {
        clipMaskId = pick(rng, outsideShapes);
        n.clip = clipMaskId;
        break;
      }
    }
  }
  if (!clipMaskId && features.fitClip025 && shapeIds.length >= 2 && chance(rng, 0.55)) {
    const targetShape = nodes.find((n) => n.type === "rect" || n.type === "ellipse" || n.type === "path");
    if (targetShape) {
      const otherShapes = shapeIds.filter((sid) => sid !== targetShape.id);
      if (otherShapes.length > 0) {
        clipMaskId = pick(rng, otherShapes);
        targetShape.clip = clipMaskId;
      }
    }
  }
  if (clipMaskId && features.fitClip025) {
    const maskNode = findNodeById(nodes, clipMaskId);
    if (maskNode) {
      const mode = rng.next();
      if (mode < 0.35) maskNode.opacity = 0;
      else if (mode < 0.7) maskNode.visible = false;
    }
  }

  // Helper to generate sensible target values for a property
  const randomNumericPropValue = (prop: string): number => {
    switch (prop) {
      case "opacity":
        return round2(rng.range(0.1, 1));
      case "scaleX":
      case "scaleY":
        return round2(rng.range(0.4, 1.8));
      case "rotation":
        return round2(rng.range(-120, 120));
      case "width":
      case "height":
      case "rx":
      case "ry":
        return round2(rng.range(10, 80));
      case "radius":
        return round2(rng.range(0, 18));
      case "stroke.width":
        return round2(rng.range(0.5, 10));
      case "stroke.trimStart":
        return round2(rng.range(0, 0.45));
      case "stroke.trimEnd":
        return round2(rng.range(0.55, 1));
      case "stroke.trimOffset":
        return round2(rng.range(-1, 1));
      case "stroke.dashOffset":
        return round2(rng.range(-30, 30));
      case "rate":
        return round2(rng.range(0, 25));
      case "fill.r":
        return round2(rng.range(8, 60));
      default:
        if (prop.endsWith(".offset")) return round2(rng.range(0, 1));
        return round2(rng.range(-40, 40));
    }
  };

  // 3. Poses (separate numeric-only poses for add-mode layers + full poses for override layers)
  const poseNames: string[] = [];
  const numericOnlyPoseNames: string[] = [];
  const poses: Record<string, Pose> = {};
  const poseCount = int(rng, 2, 4);
  for (let i = 0; i < poseCount; i++) {
    const pName = `p${i}`;
    const numericOnly = i < 2;
    const pose: Pose = {};
    const entryCount = int(rng, 1, 3);
    for (let j = 0; j < entryCount; j++) {
      const m = pick(rng, allMetas);
      if (!numericOnly && m.pathTemplate && chance(rng, 0.25)) {
        pose[`${m.id}.d`] = randomPathD(rng, m.pathTemplate, m.approxX, m.approxY);
      } else if (!numericOnly && m.colorProps.length > 0 && chance(rng, 0.25)) {
        pose[`${m.id}.${pick(rng, m.colorProps)}`] = randomColor(rng, paletteKeys);
      } else if (!numericOnly && chance(rng, 0.15)) {
        pose[`${m.id}.visible`] = chance(rng, 0.7);
      } else {
        const prop = pick(rng, m.numericProps);
        pose[`${m.id}.${prop}`] = numericOnly ? round2(rng.range(-15, 15)) : randomNumericPropValue(prop);
      }
    }
    poses[pName] = pose;
    poseNames.push(pName);
    if (numericOnly) numericOnlyPoseNames.push(pName);
  }

  // 4. Clips (track keyframes, pose keys, osc, events)
  const clips: Record<string, Clip> = {};
  const clipNames: string[] = [];
  const numericOnlyClipNames: string[] = [];
  const onceClipNames: string[] = [];
  const clipCount = int(rng, 3, 5);

  for (let i = 0; i < clipCount; i++) {
    const cName = `c${i}`;
    const numericOnly = i < 2;
    const duration = canRest ? round2(rng.range(0.15, 0.5)) : round2(rng.range(0.3, 1.4));
    const loop: NonNullable<Clip["loop"]> =
      canRest || i === 0 ? "once" : pick(rng, ["once", "loop", "pingpong"] as const);
    const tracks: Record<string, Keyframe[]> = {};
    const trackCount = int(rng, 1, 3);

    for (let j = 0; j < trackCount; j++) {
      const m = pick(rng, allMetas);
      const kfCount = int(rng, 2, 4);
      const times: number[] = [0];
      for (let k = 1; k < kfCount - 1; k++) {
        times.push(round2((duration * k) / (kfCount - 1)));
      }
      times.push(duration);

      if (!numericOnly && m.pathTemplate && chance(rng, 0.22)) {
        tracks[`${m.id}.d`] = times.map((t) => ({
          t,
          v: randomPathD(rng, m.pathTemplate!, m.approxX, m.approxY),
          ease: pick(rng, EASES),
        }));
      } else if (!numericOnly && m.colorProps.length > 0 && chance(rng, 0.22)) {
        const cp = pick(rng, m.colorProps);
        tracks[`${m.id}.${cp}`] = times.map((t) => ({
          t,
          v: randomColor(rng, paletteKeys),
          ease: pick(rng, EASES),
        }));
      } else if (!numericOnly && chance(rng, 0.12)) {
        tracks[`${m.id}.visible`] = times.map((t) => ({
          t,
          v: chance(rng, 0.75),
        }));
      } else {
        const prop = pick(rng, m.numericProps);
        tracks[`${m.id}.${prop}`] = times.map((t) => ({
          t,
          v: numericOnly ? round2(rng.range(-15, 15)) : randomNumericPropValue(prop),
          ease: pick(rng, EASES),
        }));
      }
    }

    const clip: Clip = { duration, loop, tracks };

    // Optional pose keys on clip
    if (chance(rng, 0.45)) {
      const pool = numericOnly ? numericOnlyPoseNames : poseNames;
      clip.poses = [
        { t: 0, pose: pick(rng, pool), ease: pick(rng, EASES) },
        { t: round2(duration * 0.6), pose: pick(rng, pool), ease: pick(rng, EASES) },
      ];
    }

    // Optional oscillators
    if (!canRest && chance(rng, 0.5)) {
      const m = pick(rng, allMetas);
      const prop = pick(rng, m.numericProps.filter((p) => p !== "opacity" && p !== "rate" && !p.startsWith("stroke.trim")));
      if (prop) {
        const osc: Osc = {
          wave: pick(rng, ["sine", "triangle", "saw", "noise"] as const),
          amp: round2(rng.range(1, 12)),
          freq: round2(rng.range(0.5, 4)),
          phase: round2(rng.range(0, 1)),
          ...(chance(rng, 0.4) ? { bias: round2(rng.range(-4, 4)) } : {}),
        };
        clip.osc = { [`${m.id}.${prop}`]: osc };
        if (chance(rng, 0.5)) {
          clip.oscEnvelope = { in: round2(duration * 0.15), out: round2(duration * 0.15) };
        }
      }
    }

    // Optional clip events
    if (chance(rng, 0.6)) {
      const evCount = int(rng, 1, 2);
      const evTimes = Array.from({ length: evCount }, (_, idx) =>
        round2(duration * (0.2 + idx * 0.35 + rng.range(0, 0.15))),
      )
        .filter((t) => t > 0 && t < duration)
        .sort((a, b) => a - b);
      if (evTimes.length > 0) {
        clip.events = evTimes.map((t, idx) => ({
          t,
          name: `${cName}_ev${idx}`,
          ...(chance(rng, 0.4) ? { data: idx + 1 } : {}),
        }));
      }
    }

    clips[cName] = clip;
    clipNames.push(cName);
    if (numericOnly) numericOnlyClipNames.push(cName);
    if (loop === "once") onceClipNames.push(cName);
  }

  // 5. Machine inputs
  const inputs: Record<string, InputDef> = {};
  const triggerInputs: string[] = [];
  const boolInputs: string[] = [];
  const numInputs: string[] = [];
  const stringInputs: string[] = [];

  const nTrig = int(rng, 1, 2);
  for (let i = 0; i < nTrig; i++) {
    const name = `tr${i}`;
    inputs[name] = { type: "trigger" };
    triggerInputs.push(name);
  }
  const nBool = int(rng, 1, 2);
  for (let i = 0; i < nBool; i++) {
    const name = `b${i}`;
    inputs[name] = { type: "bool", default: chance(rng, 0.4) };
    boolInputs.push(name);
  }
  const nNum = int(rng, 1, 2);
  for (let i = 0; i < nNum; i++) {
    const name = `v${i}`;
    const hasBounds = chance(rng, 0.6);
    const smoothOpt = features.errata018 && chance(rng, 0.4) ? { smooth: round2(rng.range(0.05, 0.25)) } : {};
    inputs[name] = hasBounds
      ? { type: "number", default: round2(rng.range(0, 1)), min: 0, max: 1, ...smoothOpt }
      : { type: "number", default: round2(rng.range(-2, 2)), ...smoothOpt };
    numInputs.push(name);
  }
  const FUZZ_STRINGS = [
    "",
    "Hi",
    "Wisp 0.2.1",
    "Line 1\nLine 2",
    "a + 1 * b",
    "\x00Tab\tCR\r\nOK\x7f\u0085!",
    "A😀B🚀C🎉D",
    "AV To Café 1234567890",
    "Saved!",
  ];
  if (features.restAndStrings021) {
    const nStr = int(rng, 1, 2);
    for (let i = 0; i < nStr; i++) {
      const name = `str${i}`;
      inputs[name] = {
        type: "string",
        default: pick(rng, FUZZ_STRINGS),
        maxLength: int(rng, 4, 24),
      };
      stringInputs.push(name);
    }
  }

  const randomConditionExpr = (allowTrigger: boolean): string => {
    const choices: string[] = [];
    if (allowTrigger && triggerInputs.length > 0) choices.push(pick(rng, triggerInputs));
    if (boolInputs.length > 0) {
      const b = pick(rng, boolInputs);
      choices.push(b, `!${b}`);
    }
    if (numInputs.length > 0) {
      const v = pick(rng, numInputs);
      choices.push(`${v} > 0.5`, `${v} <= 0.3`);
    }
    if (features.pointerPresent) choices.push("pointer.inside", "pointer.present", "pointer.down");
    else choices.push("pointer.inside", "pointer.down");
    return pick(rng, choices);
  };

  const randomActions = (tag: string, maxCount = 2): Action[] => {
    const count = int(rng, 1, maxCount);
    const out: Action[] = [];
    for (let i = 0; i < count; i++) {
      const r = rng.next();
      if (r < 0.3) {
        out.push({ emit: `${tag}_e${i}` });
      } else if (r < 0.55 && boolInputs.length > 0) {
        out.push({ toggle: pick(rng, boolInputs) });
      } else if (r < 0.72 && numInputs.length > 0) {
        const vn = pick(rng, numInputs);
        out.push({ set: { [vn]: round2(rng.range(0, 1)) } });
      } else if (r < 0.86 && stringInputs.length > 0) {
        out.push({ set: { [pick(rng, stringInputs)]: pick(rng, FUZZ_STRINGS) } });
      } else if (triggerInputs.length > 0) {
        out.push({ fire: pick(rng, triggerInputs) });
      } else {
        out.push({ emit: `${tag}_e${i}` });
      }
    }
    return out;
  };

  // 6. Layers (override + add)
  const layers: Layer[] = [];
  const layerNames: string[] = [];
  const layerStates = new Map<string, string[]>();
  const layerCount = int(rng, 1, 2);

  for (let li = 0; li < layerCount; li++) {
    const lName = `L${li}`;
    const mode: "override" | "add" = li === 1 && chance(rng, 0.55) ? "add" : "override";
    const stateCount = int(rng, 2, 4);
    const sNames = Array.from({ length: stateCount }, (_, idx) => `s${idx}`);
    const states: Record<string, State> = {};
    const clipPool = mode === "add" ? numericOnlyClipNames : clipNames;
    const posePool = mode === "add" ? numericOnlyPoseNames : poseNames;
    const statesWithOnceClip: string[] = [];

    for (let si = 0; si < stateCount; si++) {
      const sName = sNames[si]!;
      const st: State = {};
      const roll = rng.next();
      if (si === 0 && onceClipNames.length > 0 && mode === "override" && chance(rng, 0.5)) {
        st.clip = pick(rng, onceClipNames);
      } else if (roll < 0.2) {
        // rest state
      } else if (roll < 0.45 && posePool.length > 0) {
        st.pose = pick(rng, posePool);
      } else if (roll < 0.8 && clipPool.length > 0) {
        st.clip = pick(rng, clipPool);
        if (chance(rng, 0.35)) {
          st.speed = chance(rng, 0.5) ? round2(rng.range(0.5, 2)) : `0.5 + ${pick(rng, numInputs)}`;
        }
      } else if (clipPool.length >= 2 && numInputs.length > 0) {
        const cA = clipPool[0]!;
        const cB = clipPool[1]!;
        st.blend = {
          input: pick(rng, numInputs),
          clips: [
            { clip: cA, at: 0 },
            { clip: cB, at: 1 },
          ],
        };
      } else if (clipPool.length > 0) {
        st.clip = pick(rng, clipPool);
      }

      if (st.clip && clips[st.clip]?.loop === "once") {
        statesWithOnceClip.push(sName);
      }

      if (chance(rng, 0.3)) st.onEnter = randomActions(`${lName}_${sName}_in`, 1);
      if (chance(rng, 0.25)) st.onExit = randomActions(`${lName}_${sName}_out`, 1);
      states[sName] = st;
    }

    const transitions: Transition[] = [];
    const trCount = int(rng, 2, 5);
    for (let ti = 0; ti < trCount; ti++) {
      const to = pick(rng, sNames);
      const others = sNames.filter((s) => s !== to);
      const useWildcard = chance(rng, 0.25);
      const from: string | string[] = useWildcard
        ? "*"
        : chance(rng, 0.3) && others.length >= 2
          ? [others[0]!, others[1]!]
          : pick(rng, others);

      const tr: Transition = {
        from,
        to,
        duration: chance(rng, 0.2) ? 0 : round2(rng.range(0.08, 0.4)),
        ease: pick(rng, EASES),
      };

      const fromList = from === "*" ? others : Array.isArray(from) ? from : [from];
      const canUseOnDone = fromList.some((s) => statesWithOnceClip.includes(s));

      const condRoll = rng.next();
      if (canUseOnDone && condRoll < 0.28) {
        tr.onDone = true;
      } else if (condRoll < 0.58) {
        tr.when = randomConditionExpr(true);
      } else if (condRoll < 0.84) {
        tr.after = chance(rng, 0.5)
          ? round2(rng.range(0.1, 0.5))
          : [round2(rng.range(0.08, 0.25)), round2(rng.range(0.28, 0.6))];
      } else {
        tr.when = randomConditionExpr(false);
        tr.after = round2(rng.range(0.08, 0.35));
      }
      transitions.push(tr);
    }

    layers.push({ name: lName, mode, initial: sNames[0]!, states, transitions });
    layerNames.push(lName);
    layerStates.set(lName, sNames);
  }

  // 7. Listeners
  const listeners: Listener[] = [];
  const listenerCount = int(rng, 1, 4);
  for (let i = 0; i < listenerCount; i++) {
    const ls: Listener = {
      on: pick(rng, POINTER_EVENTS),
      do: randomActions(`ls${i}`, 2),
    };
    if (chance(rng, 0.75) && hittableIds.length > 0) {
      ls.target = pick(rng, hittableIds);
    }
    if (chance(rng, 0.3)) {
      ls.when = randomConditionExpr(false);
    }
    if (chance(rng, 0.35)) {
      ls.pass = true;
    }
    listeners.push(ls);
  }

  // 8. Bindings (springs, prop(), lag, gain, aimX/aimY, mix, stateTime, noise, pointer)
  const bindings: Binding[] = [];
  const bindingCount = int(rng, 1, 4);
  const allNumericTargets: { id: string; prop: string }[] = [];
  for (const m of allMetas) {
    for (const p of m.numericProps) {
      allNumericTargets.push({ id: m.id, prop: p });
    }
  }

  const randomNumericExpr = (targetId: string, targetProp: string): string => {
    const isLayer = pick(rng, layerNames);
    const isState = pick(rng, layerStates.get(isLayer)!);
    const mixLayer = pick(rng, layerNames);
    const mixState = pick(rng, layerStates.get(mixLayer)!);
    const atoms: string[] = [
      ...(canRest
        ? []
        : [
            `sin(time * ${round2(rng.range(1, 5))}) * ${round2(rng.range(2, 15))}`,
            `noise(time * ${round2(rng.range(0.5, 3))}) * 10`,
          ]),
      `clamp(pointer.x / ${width}, 0, 1) * 20`,
      `clamp(pointer.vx / 200, -1, 1) * 8`,
      `lerp(-10, 10, ${pick(rng, numInputs)})`,
      `is("${isLayer}", "${isState}") ? 8 : -4`,
      `mix("${mixLayer}", "${mixState}") * 20`,
      `${pick(rng, boolInputs)} ? 12 : -6`,
      `smoothstep(0, 1, ${pick(rng, numInputs)}) * 15`,
    ];
    if (shapeIds.length > 0) {
      const sid = pick(rng, shapeIds);
      atoms.push(`lookX("${sid}", 12, 120)`, `lookY("${sid}", 12, 120)`);
    }
    if (features.pointerPresent) {
      atoms.push(`pointer.present ? (pointer.inside ? 10 : 3) : 0`);
    }
    if (features.propAndLag) {
      // Pick another node's numeric prop to read via prop()
      const other = allNumericTargets.find((t) => !(t.id === targetId && t.prop === targetProp));
      if (other) {
        atoms.push(`prop("${other.id}.${other.prop}") * 0.25`);
      }
    }
    if (features.aim && shapeIds.length > 0) {
      const sid = pick(rng, shapeIds);
      atoms.push(`aimX("${sid}", pointer.x, pointer.y, 12, 120)`, `aimY("${sid}", pointer.x, pointer.y, 12, 120)`);
    }
    return pick(rng, atoms);
  };

  for (let i = 0; i < bindingCount; i++) {
    const t = pick(rng, allNumericTargets);
    const mode = pick(rng, ["add", "set", "mul"] as const);
    // Avoid negative values on strictly non-negative props when using "set"
    const isNonNeg =
      t.prop === "opacity" ||
      t.prop === "width" ||
      t.prop === "height" ||
      t.prop === "rx" ||
      t.prop === "ry" ||
      t.prop === "radius" ||
      t.prop === "stroke.width" ||
      t.prop === "rate" ||
      t.prop === "stroke.trimStart" ||
      t.prop === "stroke.trimEnd";

    const expr =
      mode === "mul"
        ? `0.75 + 0.5 * clamp(${pick(rng, numInputs)}, 0, 1)`
        : isNonNeg
          ? `abs(${randomNumericExpr(t.id, t.prop)}) * 0.05 + 0.2`
          : randomNumericExpr(t.id, t.prop);

    const b: Binding = {
      target: `${t.id}.${t.prop}`,
      expr,
      mode,
    };
    if (chance(rng, 0.35)) {
      b.weight = `clamp(${pick(rng, numInputs)}, 0, 1)`;
    }
    if (chance(rng, 0.4)) {
      b.clamp = isNonNeg ? [0, 1] : [-50, 50];
    }
    if (chance(rng, 0.55)) {
      const spring: SpringSpec = chance(rng, 0.5)
        ? { smooth: round2(rng.range(0.05, 0.35)) }
        : {
            stiffness: round2(rng.range(40, 260)),
            damping: round2(rng.range(6, 28)),
            ...(chance(rng, 0.4) ? { mass: round2(rng.range(0.5, 2.5)) } : {}),
          };
      b.spring = spring;
      if (features.propAndLag && mode === "add" && chance(rng, 0.45)) {
        b.output = "lag";
      }
    }
    if (features.propAndLag && chance(rng, 0.4)) {
      b.gain = round2(rng.range(-1.5, 2));
    }
    bindings.push(b);
  }

  const doc: WispDoc = {
    wisp: "0.1",
    name: `fuzz-${seed}`,
    palette,
    ...(features.text02 ? { fonts: { ui: { data: getFuzzFontB64() } } } : {}),
    artboard: {
      width,
      height,
      ...(chance(rng, 0.6) ? { background: randomColor(rng, paletteKeys) } : {}),
    },
    nodes,
    poses,
    clips,
    machine: {
      inputs,
      layers,
      listeners,
    },
    bindings,
    ...(constraints.length > 0 ? { constraints } : {}),
  };

  if (features.text02 && (features.restAndStrings021 || chance(rng, 0.7))) {
    const vn = numInputs[0] ?? "0";
    const sn = stringInputs[0];
    const templates = [
      `AV ${"${" + vn + ":1}"}°`,
      `Hi\n${"${" + vn + "}"}`,
      `To Café`,
      ...(sn ? [`${"${" + sn + "}"}`, `Hi ${"${" + sn + "}"} (${"${" + vn + ":1}"}) $${"${" + sn + "}"}`] : []),
    ];
    const tNode: TextNode = {
      id: `n${nextNodeNum++}`,
      type: "text",
      text: sn && chance(rng, 0.75) ? pick(rng, templates.slice(3)) : pick(rng, templates),
      font: "ui",
      size: round2(rng.range(16, 42)),
      at: [round2(width * 0.5), round2(height * 0.5)],
      align: pick(rng, ["left", "center", "right"] as const),
      letterSpacing: round2(rng.range(-1, 3)),
      lineHeight: round2(rng.range(1.0, 1.5)),
      fill: randomColor(rng, paletteKeys),
    };
    if (features.fitClip025 && chance(rng, 0.75)) {
      const bucket = rng.next();
      if (bucket < 0.25) tNode.maxWidth = round2(rng.range(0.5, 8));
      else if (bucket < 0.65) tNode.maxWidth = round2(rng.range(15, 65));
      else tNode.maxWidth = round2(rng.range(70, 220));
    }
    doc.nodes.push(tNode);
  }

  // 8b. Components (SPEC §21, 0.2.2+)
  if (features.components022 && chance(rng, 0.85)) {
    const vn = numInputs[0]!;
    const bn = boolInputs[0]!;
    const sn = stringInputs[0];
    const offColor = randomColor(rng, paletteKeys);
    const onColor = randomColor(rng, paletteKeys);

    const chipNodes: Node[] = [
      {
        id: "bg",
        type: "rect",
        cx: 0,
        cy: 0,
        width: 44,
        height: 44,
        radius: 6,
        fill: offColor,
      },
      {
        id: "dot",
        type: "ellipse",
        cx: 0,
        cy: 0,
        rx: 6,
        ry: 6,
        fill: onColor,
      },
    ];
    if (features.text02 && chance(rng, 0.7)) {
      chipNodes.push({
        id: "lbl",
        type: "text",
        text: "${label}",
        font: "ui",
        size: 14,
        ...(features.fitClip025 && chance(rng, 0.6) ? { maxWidth: round2(rng.range(12, 48)) } : {}),
        at: [0, 4],
        align: "center",
        fill: "#ffffff",
      });
    }

    const chipBindings: Binding[] = [
      {
        target: "dot.x",
        expr: chance(rng, 0.5) ? `lookX("dot", 8, 90)` : `clamp(level, -1, 2) * 8`,
        mode: "set",
        spring: { smooth: 0.1 },
      },
    ];
    if (!canRest && chance(rng, 0.4)) {
      chipBindings.push({
        target: "dot.y",
        expr: "sin(time * 2) * 3",
        mode: "add",
      });
    }

    const chipComp: ComponentDef = {
      nodes: chipNodes,
      clips: {
        lit: {
          duration: 0.18,
          loop: "once",
          tracks: {
            "bg.fill": onColor,
            "dot.scale": 1.3,
          },
        },
        pop: {
          duration: 0.16,
          loop: "once",
          tracks: {
            "bg.scale": [
              { t: 0, v: 1 },
              { t: 0.08, v: 1.22 },
              { t: 0.16, v: 1 },
            ],
          },
          events: [{ t: 0.08, name: "popMid" }],
        },
      },
      machine: {
        inputs: {
          on: { type: "bool", default: false },
          level: { type: "number", default: 0, min: -2, max: 5, ...(chance(rng, 0.4) ? { smooth: 0.1 } : {}) },
          pop: { type: "trigger" },
          label: { type: "string", default: "ok", maxLength: 24 },
        },
        layers: [
          {
            name: "main",
            initial: "off",
            states: { off: {}, on: { clip: "lit" } },
            transitions: [
              { from: "off", to: "on", when: "on", duration: 0.08 },
              { from: "on", to: "off", when: "!on", duration: 0.08 },
            ],
          },
          {
            name: "fx",
            initial: "rest",
            states: {
              rest: {},
              popping: { clip: "pop", onEnter: [{ emit: "popped" }] },
            },
            transitions: [
              { from: "rest", to: "popping", when: "pop", duration: 0 },
              { from: "popping", to: "rest", onDone: true, duration: 0 },
            ],
          },
        ],
        listeners: [
          {
            on: "click",
            target: "bg",
            pass: chance(rng, 0.5),
            do: [{ emit: "chipClick" }],
          },
        ],
      },
      bindings: chipBindings,
    };

    const components: Record<string, ComponentDef> = { chip: chipComp };

    const useNested = chance(rng, 0.65);
    if (useNested) {
      components.holder = {
        nodes: [
          {
            id: "frame",
            type: "rect",
            cx: 0,
            cy: 0,
            width: 58,
            height: 58,
            fill: offColor,
            opacity: 0.4,
          },
          {
            id: "inner",
            type: "instance",
            of: "chip",
            x: 8,
            y: -4,
            rotation: round2(rng.range(-25, 25)),
            inputs: {
              on: "active",
              level: "lvl * 0.8",
              pop: "lvl >= 0.7",
              label: "${tag}",
            },
          },
        ],
        machine: {
          inputs: {
            active: { type: "bool", default: false },
            lvl: { type: "number", default: 0 },
            tag: { type: "string", default: "N", maxLength: 16 },
          },
          layers: [{ name: "h", initial: "idle", states: { idle: {} } }],
          listeners: [
            {
              on: "event",
              from: "inner",
              name: "chipClick",
              do: [{ emit: "nestedClick" }],
            },
          ],
        },
      };
    }

    doc.components = components;

    const c0x = round2(width * 0.25);
    const c0y = round2(height * 0.5);
    const c1x = round2(width * 0.5);
    const c1y = round2(height * 0.5);
    const c2x = round2(width * 0.75);
    const c2y = round2(height * 0.5);

    const inst0: InstanceNode = {
      id: "c0",
      type: "instance",
      of: "chip",
      x: c0x,
      y: c0y,
      rotation: round2(rng.range(-30, 30)),
      scaleX: round2(rng.range(0.8, 1.25)),
      scaleY: round2(rng.range(0.8, 1.25)),
      inputs: {
        on: `${bn} || ${vn} >= 0.4`,
        level: `${vn} * 2`,
        pop: `${vn} >= 0.7`,
        label: sn ? `${"${" + sn + "}"}` : `v${"${" + vn + ":1}"}`,
      },
    };
    const inst1: InstanceNode = {
      id: "c1",
      type: "instance",
      of: "chip",
      x: c1x,
      y: c1y,
      inputs: {
        level: round2(rng.range(0, 1)),
      },
    };
    doc.nodes.push(inst0, inst1);
    allMetas.push(
      { id: "c0", type: "instance", approxX: c0x, approxY: c0y, numericProps: ["x", "y", "rotation", "opacity"], colorProps: [], boolProps: ["visible"] },
      { id: "c1", type: "instance", approxX: c1x, approxY: c1y, numericProps: ["x", "y", "rotation", "opacity"], colorProps: [], boolProps: ["visible"] },
    );

    if (useNested) {
      const inst2: InstanceNode = {
        id: "c2",
        type: "instance",
        of: "holder",
        x: c2x,
        y: c2y,
        inputs: {
          active: bn,
          lvl: vn,
          tag: sn ? `T:${"${" + sn + "}"}` : `T:${"${" + vn + ":0}"}`,
        },
      };
      doc.nodes.push(inst2);
      allMetas.push({
        id: "c2",
        type: "instance",
        approxX: c2x + 8,
        approxY: c2y - 4,
        numericProps: ["x", "y", "rotation", "opacity"],
        colorProps: [],
        boolProps: ["visible"],
      });
    }

    // Event round-trip & parent-targeting-instance listeners
    doc.machine!.listeners = [
      ...(doc.machine!.listeners ?? []),
      {
        on: "event",
        from: "c0",
        name: "chipClick",
        do: [{ toggle: "c1.on" }, { fire: "c1.pop" }, { set: { [vn]: `clamp(${vn} + 0.35, 0, 1)` } }],
      },
      {
        on: "event",
        name: "popped",
        do: [{ emit: "heardPop" }],
      },
      {
        on: "click",
        target: "c0",
        do: [{ emit: "parentSawC0" }],
      },
      ...(useNested
        ? [
            {
              on: "event" as const,
              from: "c2",
              name: "nestedClick",
              do: [{ toggle: bn }, { set: { "c1.label": "nested" } }],
            },
          ]
        : []),
    ];
  }

  // 9. Drive script
  const stepCount = int(rng, 18, 45);
  const steps: DriveStep[] = [];
  const dts = features.review017
    ? [0, 1 / 120, 1 / 60, 1 / 60, 1 / 60, 0.05, 0.12, 0.25, 0.4, 1e-20]
    : [0, 1 / 120, 1 / 60, 1 / 60, 1 / 60, 0.05, 0.12, 0.25, 0.4];

  const randomPoint = (): [number, number] => {
    if (chance(rng, 0.65) && allMetas.length > 0) {
      const m = pick(rng, allMetas);
      return [round2(m.approxX + rng.range(-12, 12)), round2(m.approxY + rng.range(-12, 12))];
    }
    if (chance(rng, 0.2)) {
      // Outside artboard
      return [round2(rng.range(-40, width + 40)), round2(rng.range(-40, height + 40))];
    }
    return [round2(rng.range(0, width)), round2(rng.range(0, height))];
  };

  for (let i = 0; i < stepCount; i++) {
    const r = rng.next();
    if (r < 0.42) {
      steps.push({ kind: "advance", dt: pick(rng, dts) });
    } else if (r < 0.56) {
      const [x, y] = randomPoint();
      steps.push({ kind: "pointerMove", x, y });
    } else if (r < 0.65) {
      const [x, y] = randomPoint();
      steps.push({ kind: "pointerDown", x, y });
    } else if (r < 0.74) {
      const [x, y] = randomPoint();
      steps.push({ kind: "pointerUp", x, y });
    } else if (r < 0.79) {
      steps.push({ kind: features.pointerCancel && r >= 0.76 ? "pointerCancel" : "pointerLeave" });
    } else if (r < 0.87 && triggerInputs.length > 0) {
      steps.push({ kind: "fire", trigger: pick(rng, triggerInputs) });
    } else if (r < 0.95) {
      if (stringInputs.length > 0 && chance(rng, 0.35)) {
        steps.push({ kind: "setInput", name: pick(rng, stringInputs), value: pick(rng, FUZZ_STRINGS) });
      } else if (chance(rng, 0.5) && boolInputs.length > 0) {
        steps.push({ kind: "setInput", name: pick(rng, boolInputs), value: chance(rng, 0.5) });
      } else {
        steps.push({ kind: "setInput", name: pick(rng, numInputs), value: round2(rng.range(-0.5, 1.5)) });
      }
    } else {
      const l = pick(rng, layerNames);
      const s = pick(rng, layerStates.get(l)!);
      steps.push({ kind: "forceState", layer: l, state: s });
    }
  }
  // Always end with an advance so queued events/inputs are exercised;
  // for restable 0.2.1 cases, add a quiet tail so the document reaches rest and exercises the guarantee.
  if (canRest) {
    for (let q = 0; q < 120; q++) {
      steps.push({ kind: "advance", dt: 1 / 60 });
    }
  } else {
    steps.push({ kind: "advance", dt: 1 / 60 });
  }

  return {
    seed,
    doc,
    script: { seed: (seed * 31 + 7) >>> 0, steps },
  };
}
