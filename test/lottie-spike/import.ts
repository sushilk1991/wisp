// A deliberately narrow importer for the Phase 1 Two Hearts spike.
import type { Ease, GroupNode, Keyframe, Node, PathNode, WispDoc } from "../../src/core/types.ts";

type Vector = number[];
type Handle = { x: number | Vector; y: number | Vector };
type Key = { t: number; s: Vector; o?: Handle; i?: Handle; h?: 1; to?: Vector; ti?: Vector };
type Property<T> = { a: 0; k: T } | { a: 1; k: Key[] };
type Transform = {
  p: Property<Vector>; a: Property<Vector>; s: Property<Vector>;
  r: Property<number>; o: Property<number>; sk?: Property<number>;
};
type Bezier = { c: boolean; v: Vector[]; i: Vector[]; o: Vector[] };
type Path = { ty: "sh"; hd?: boolean; ks: Property<Bezier> };
type Fill = { ty: "fl"; hd?: boolean; c: Property<Vector>; o: Property<number>; r: number; bm?: number };
type Group = { ty: "gr"; it: (Path | Fill | (Transform & { ty: "tr" }))[]; hd?: boolean; bm?: number };
type Layer = {
  ty: 3 | 4; ind: number; parent?: number; nm: string; ks: Transform; shapes?: Group[];
  ip: number; op: number; st: number; sr: number; ddd?: number; ao?: number; bm?: number;
  hd?: boolean; tt?: number; ef?: unknown; masksProperties?: unknown;
};
export type Source = { nm: string; w: number; h: number; fr: number; ip: number; op: number; ddd: number; layers: Layer[] };

function requireSupport(condition: unknown, context: string): asserts condition {
  if (!condition) throw new Error(`Outside the Two Hearts spike subset: ${context}`);
}

function fixed<T>(p: Property<T>): T {
  requireSupport(p.a === 0, "expected a fixed property");
  return p.k;
}

function easeFrom(key: Key, dimension: number): Ease {
  if (key.h === 1) return "hold";
  requireSupport(key.i && key.o, "missing temporal bezier handles");
  const pick = (handle: number | Vector) => typeof handle === "number" ? handle : handle[dimension] ?? handle[0];
  return [pick(key.o.x), pick(key.o.y), pick(key.i.x), pick(key.i.y)];
}

function cubicPath(path: Bezier): string {
  const point = (v: Vector, delta: Vector = [0, 0]) => `${v[0] + delta[0]} ${v[1] + delta[1]}`;
  const segments = [`M${point(path.v[0])}`];
  for (let next = 1; next < path.v.length + Number(path.c); next++) {
    const to = next % path.v.length;
    const from = next - 1;
    segments.push(`C${point(path.v[from], path.o[from])} ${point(path.v[to], path.i[to])} ${point(path.v[to])}`);
  }
  if (path.c) segments.push("Z");
  return segments.join(" ");
}

/** Null/shape layer transforms are instantiated in paint order, separate from their own paint. */
export function importTwoHearts(source: Source): { doc: WispDoc; approximations: { layer: string; startFrame: number; maxControlDeviationPx: number }[] } {
  requireSupport(!source.ddd && source.ip === 0, "3D or a nonzero composition in point");
  const tracks: Record<string, Keyframe[]> = {};
  const approximations: { layer: string; startFrame: number; maxControlDeviationPx: number }[] = [];
  const layers = new Map(source.layers.map((layer) => [layer.ind, layer]));

  function animate(id: string, field: "x" | "y" | "rotation" | "scaleX" | "scaleY", prop: Property<number | Vector>, dimension: number, unit: number, offset = 0): number {
    const value = (v: number | Vector) => (typeof v === "number" ? v : v[dimension]) * unit + offset;
    if (prop.a === 0) return value(prop.k);
    tracks[`${id}.${field}`] = prop.k.map((key, i) => ({
      t: key.t / source.fr, v: value(key.s), ...(i ? { ease: easeFrom(prop.k[i - 1], dimension) } : {}),
    }));
    return value(prop.k[0].s);
  }

  function transform(id: string, xf: Transform, children: Node[]): GroupNode {
    const [ax, ay] = fixed(xf.a);
    requireSupport(!xf.sk || fixed(xf.sk) === 0, "skew");
    requireSupport(fixed(xf.o) === 100, "transform opacity");
    // T(p - a) T(a) R S T(-a) matches the source's T(p) R S T(-a).
    return {
      id, type: "group", children, origin: [ax, ay],
      x: animate(id, "x", xf.p, 0, 1, -ax), y: animate(id, "y", xf.p, 1, 1, -ay),
      rotation: animate(id, "rotation", xf.r, 0, 1),
      scaleX: animate(id, "scaleX", xf.s, 0, 0.01), scaleY: animate(id, "scaleY", xf.s, 1, 0.01),
    };
  }

  function checkSpatialPosition(layer: Layer): void {
    const position = layer.ks.p;
    if (position.a === 0) return;
    for (let i = 0; i < position.k.length - 1; i++) {
      const from = position.k[i];
      if (!from.to && !from.ti) continue;
      requireSupport(from.to && from.ti, `${layer.nm} has one missing spatial handle`);
      const to = position.k[i + 1];
      const dx = to.s[0] - from.s[0], dy = to.s[1] - from.s[1];
      const length = Math.hypot(dx, dy);
      requireSupport(length > 0, `${layer.nm} has a spatial curve on coincident endpoints`);
      const out = from.to;
      const incoming = [dx + from.ti[0], dy + from.ti[1]];
      const along = ([x, y]: Vector) => (x * dx + y * dy) / (length * length);
      const cross = ([x, y]: Vector) => Math.abs(dx * y - dy * x) / length;
      const maxControlDeviationPx = Math.max(cross(out), cross(incoming));
      requireSupport(along(out) >= -1e-9 && along(out) <= along(incoming) && along(incoming) <= 1 + 1e-9 && maxControlDeviationPx <= 0.001,
        `${layer.nm} has a curved or backtracking spatial segment`);
      approximations.push({ layer: layer.nm, startFrame: from.t, maxControlDeviationPx });
    }
  }

  function drawGroup(layerId: string, group: Group, index: number): GroupNode {
    const [path, fill, xf] = group.it;
    requireSupport(group.ty === "gr" && !group.hd && !group.bm && group.it.length === 3 && path?.ty === "sh" && fill?.ty === "fl" && xf?.ty === "tr", "expected one path and one fill per group");
    requireSupport(!path.hd && !fill.hd && !fill.bm, "hidden geometry or blend mode");
    requireSupport(xf.p.a === 0 && xf.r.a === 0 && xf.s.a === 0, "group transform animation");
    const id = `${layerId}_group${index + 1}`;
    const rgba = fixed(fill.c);
    // The pinned Lottie SVG renderer floors solid paint to 8-bit channels.
    const bytes = rgba.slice(0, 3).map((channel) => Math.floor(channel * 255));
    const shape: PathNode = {
      id: `${id}_path`, type: "path", d: cubicPath(fixed(path.ks)),
      fill: `rgba(${bytes.join(",")},${fixed(fill.o) / 100})`, fillRule: fill.r === 2 ? "evenodd" : "nonzero",
    };
    return transform(id, xf, [shape]);
  }

  for (const layer of source.layers) {
    requireSupport((layer.ty === 3 || layer.ty === 4) && !layer.ddd && !layer.ao && !layer.bm && !layer.tt && !layer.ef && !layer.masksProperties && !layer.hd &&
      layer.ip === source.ip && layer.op === source.op && layer.st === 0 && layer.sr === 1, `${layer.nm} uses unsupported layer features or timing`);
    checkSpatialPosition(layer);
  }

  const nodes = source.layers.filter((layer) => layer.ty === 4).reverse().map((layer) => {
    const id = layer.nm.replace(/[^A-Za-z0-9_]/g, "_");
    requireSupport(layer.shapes && /^[A-Za-z_]/.test(id), "missing shapes or unsupported layer name");
    let branch = transform(id, layer.ks, layer.shapes.map((group, index) => drawGroup(id, group, index)).reverse());
    const visited = new Set([layer.ind]);
    for (let index = layer.parent; index !== undefined;) {
      const parent = layers.get(index);
      requireSupport(parent && !visited.has(index), "missing or cyclic parent");
      branch = transform(`${id}_parent${index}`, parent.ks, [branch]);
      visited.add(index);
      index = parent.parent;
    }
    return branch;
  });

  return {
    doc: {
      wisp: "0.1", name: source.nm,
      description: "Two Hearts by Google Noto Emoji (CC BY 4.0), converted to Wisp. The playback clip loops automatically. There are no host inputs or pointer listeners.",
      artboard: { width: source.w, height: source.h }, nodes,
      clips: { playback: { duration: source.op / source.fr, loop: "loop", tracks } },
      machine: { inputs: {}, layers: [{ name: "main", initial: "playback", states: { playback: { clip: "playback" } } }] },
    },
    approximations,
  };
}
