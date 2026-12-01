import { cubicBezier } from "../../core/ease.ts";
import { MAX_KEYFRAMES_PER_TRACK, nullDict } from "../../core/limits.ts";
import type { Ease, GroupNode, Keyframe, Node, Value } from "../../core/types.ts";
import { sampleOrientation, samplePosition } from "./spatial.ts";
import { array, at, clamp, finite, invalid, object, pair, property, scalar, type ImportContext, type Obj, type Site } from "./source.ts";

type Cubic = [number, number, number, number];
export type SegmentEase = "linear" | "hold" | Cubic;
export type Curve<T> = { rest: T; keys: { frame: number; value: T; from: SegmentEase; source: Obj }[] };
export type Mix<T> = (a: T, b: T, u: number) => T;
export const lerp: Mix<number> = (a, b, u) => a + (b - a) * u;

export function readCurve<T>(raw: unknown, site: Site, ctx: ImportContext, read: (value: unknown, site: Site) => T, dimension = 0): Curve<T> {
  const { prop, animated } = property(raw, site, ctx);
  if (!animated) return { rest: read(prop.k, at(site, "k")), keys: [] };
  const listSite = at(site, "k");
  const rawKeys = array(prop.k, listSite, MAX_KEYFRAMES_PER_TRACK);
  if (!rawKeys.length) invalid(site, "animated property has no keys");
  const keys: Curve<T>["keys"] = [];
  for (const [i, entry] of rawKeys.entries()) {
    const keySite = at(listSite, i);
    const current = object(entry, keySite);
    const previous = keys.at(-1);
    const frame = finite(current.t, at(keySite, "t"));
    if (previous && frame < previous.frame) invalid(at(keySite, "t"), "keyframes must be in ascending time order");
    const value = current.s ?? previous?.source.e;
    const key = { frame, value: read(value, at(keySite, "s")), from: previous ? easing(previous.source, at(listSite, i - 1), dimension) : "linear" as const, source: current };
    if (previous?.frame === frame) {
      ctx.loss(keySite, "DUPLICATE_KEY", "coincident keys collapsed to the rightmost authored value", "approximated");
      key.from = previous.from;
      keys.pop();
    }
    keys.push(key);
  }
  return { rest: keys[0].value, keys };
}

function easing(key: Obj, site: Site, dimension: number): SegmentEase {
  if (key.h === 1 || key.h === true) return "hold";
  if (key.o === undefined && key.i === undefined) return "linear";
  const handle = (tag: "o" | "i", axis: "x" | "y") => {
    const handleSite = at(at(site, tag), axis);
    const input = object(key[tag], at(site, tag))[axis];
    return finite(Array.isArray(input) ? input[dimension] ?? input[0] : input, handleSite);
  };
  const point: Cubic = [handle("o", "x"), handle("o", "y"), handle("i", "x"), handle("i", "y")];
  if (point[0] < 0 || point[0] > 1 || point[2] < 0 || point[2] > 1) invalid(site, "temporal Bézier time handles must be between 0 and 1");
  return point[0] === point[1] && point[2] === point[3] ? "linear" : point;
}

export function progress(ease: SegmentEase, fraction: number): number {
  if (ease === "hold") return fraction >= 1 ? 1 : 0;
  if (ease === "linear") return fraction;
  return cubicBezier(...ease)(fraction);
}

// The Wisp clip window can start/end inside a source key interval. Restrict
// its cubic in parameter space, then normalize the new endpoints to (0,0)/(1,1).
function unitSubcurve(ease: Cubic, start: number, end: number): Cubic | undefined {
  const axis = (p: number, q: number, t: number) => 3 * (1 - t) ** 2 * t * p + 3 * (1 - t) * t ** 2 * q + t ** 3;
  const d = (p: number, q: number, t: number) => 3 * ((1 - t) ** 2 * p + 2 * (1 - t) * t * (q - p) + t ** 2 * (1 - q));
  const solve = (x: number) => {
    if (x === 0 || x === 1) return x;
    let lo = 0, hi = 1;
    for (let i = 0; i < 45; i++) {
      const t = (lo + hi) / 2;
      if (axis(ease[0], ease[2], t) < x) lo = t;
      else hi = t;
    }
    return (lo + hi) / 2;
  };
  const a = solve(start), b = solve(end);
  const step = (b - a) / 3;
  const dy = axis(ease[1], ease[3], b) - axis(ease[1], ease[3], a);
  if (Math.abs(dy) < 1e-12) return undefined;
  return [clamp(d(ease[0], ease[2], a) * step / (end - start), 0, 1), d(ease[1], ease[3], a) * step / dy,
    clamp(1 - d(ease[0], ease[2], b) * step / (end - start), 0, 1), 1 - d(ease[1], ease[3], b) * step / dy];
}

function nextKey<T>(curve: Curve<T>, frame: number): number {
  let lo = 0, hi = curve.keys.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (curve.keys[mid].frame <= frame) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function sample<T>(curve: Curve<T>, frame: number, mix: Mix<T>): T {
  const i = nextKey(curve, frame);
  if (i === 0) return curve.rest;
  const a = curve.keys[i - 1], b = curve.keys[i];
  return !b || frame === a.frame ? a.value : mix(a.value, b.value, progress(b.from, (frame - a.frame) / (b.frame - a.frame)));
}

export class Timeline {
  constructor(readonly ip: number, readonly op: number, readonly fr: number, readonly ctx: ImportContext,
    private readonly start = 0, private readonly end = (op - ip) / fr, private readonly sink = { tracks: nullDict<Keyframe[]>(), totalKeys: 0 }) {}

  get tracks(): Record<string, Keyframe[]> { return this.sink.tracks; }

  seconds(frame: number): number {
    if (frame === this.op && this.ip !== this.op) return this.end;
    return this.start + (frame - this.ip) / this.fr;
  }

  child(inPoint: number, outPoint: number, firstFrame: number, rate: number): Timeline {
    return new Timeline(firstFrame, firstFrame + (outPoint - inPoint) * rate, rate ? this.fr * rate : this.fr,
      this.ctx, this.seconds(inPoint), this.seconds(outPoint), this.sink);
  }

  put(id: string, field: string, keys: Keyframe[], site: Site): void {
    if (keys.length < 2 || keys.every((key) => key.v === keys[0].v)) return;
    this.sink.totalKeys += keys.length;
    if (keys.length > MAX_KEYFRAMES_PER_TRACK || this.sink.totalKeys > 100_000) invalid(site, "expanded animation exceeds the import keyframe budget");
    this.tracks[`${id}.${field}`] = keys;
  }

  add<T, V extends Value>(id: string, field: string, curve: Curve<T>, site: Site, mix: Mix<T>, encode: (value: T) => V): V {
    const initial = encode(sample(curve, this.ip, mix));
    if (!curve.keys.length || this.ip === this.op) return initial;
    const frames = [this.ip, ...curve.keys.filter((key) => key.frame > this.ip && key.frame < this.op).map((key) => key.frame), this.op];
    const keys: Keyframe[] = [{ t: this.seconds(this.ip), v: initial }];
    for (let j = 1; j < frames.length; j++) {
      const start = frames[j - 1], end = frames[j];
      const i = nextKey(curve, start);
      const a = curve.keys[i - 1], b = curve.keys[i];
      let ease: Ease = b && a ? b.from : "linear";
      if (a && b && Array.isArray(ease) && (a.frame !== start || b.frame !== end)) {
        const restrict = unitSubcurve(ease, (start - a.frame) / (b.frame - a.frame), (end - a.frame) / (b.frame - a.frame));
        if (!restrict) this.ctx.loss(site, "EASE_CLIP", "degenerate overshooting ease at a clip boundary approximated by a straight segment", "approximated");
        ease = restrict ?? "linear";
      }
      keys.push({ t: this.seconds(end), v: encode(sample(curve, end, mix)), ease });
    }
    this.put(id, field, keys, site);
    return initial;
  }
}

export function numeric(raw: unknown, site: Site, ctx: ImportContext, dimension?: number): Curve<number> {
  return readCurve(raw, site, ctx, dimension === undefined ? scalar : (value, loc) => pair(value, loc)[dimension], dimension);
}

function position(data: Obj, site: Site, ctx: ImportContext) {
  const location = at(site, "p");
  const prop = data.p === undefined ? undefined : object(data.p, location);
  const split = prop?.s === true || prop?.s === 1;
  const axes: [Curve<number>, Curve<number>] = split
    ? [numeric(prop.x, at(location, "x"), ctx), numeric(prop.y, at(location, "y"), ctx)]
    : prop ? [numeric(prop, location, ctx, 0), numeric(prop, location, ctx, 1)]
      : [{ rest: 0, keys: [] }, { rest: 0, keys: [] }];
  return samplePosition(axes, ctx, location, progress, (curve, frame) => sample(curve, frame, lerp), !split);
}

export function positionCurves(data: Obj, site: Site, ctx: ImportContext): [Curve<number>, Curve<number>] {
  return position(data, site, ctx).axes;
}

/** A fill and a stroke are separate paint operations, even on one contour. */
function hasMultiplePaints(nodes: Node[]): boolean {
  let count = 0;
  const pending = [...nodes];
  while (pending.length) {
    const node = pending.pop()!;
    if (node.type === "group") pending.push(...node.children);
    else if ("fill" in node || "stroke" in node) {
      count += Number("fill" in node && node.fill != null) + Number("stroke" in node && node.stroke != null);
      if (count >= 2) return true;
    }
  }
  return false;
}

export function shapeTransform(data: Obj, site: Site, clock: Timeline, id: string, children: Node[], inheritOnly = false, autoOrient?: Site): GroupNode {
  const { ctx } = clock;
  const curve = (key: string, fallback: number, dimension?: number) => data[key] === undefined
    ? { rest: fallback, keys: [] } : numeric(data[key], at(site, key), ctx, dimension);
  const field = (nodeId: string, name: string, source: Curve<number>, key: string, encode = (v: number) => v) =>
    clock.add(nodeId, name, source, at(site, key), lerp, encode);
  const ax = curve("a", 0, 0), ay = curve("a", 0, 1);
  const authoredRotation = curve("r", 0), scaleX = curve("s", 100, 0), scaleY = curve("s", 100, 1);
  const skew = curve("sk", 0), axis = curve("sa", 0);
  const motion = position(data, site, ctx);
  const [px, py] = motion.axes;
  const r = autoOrient ? sampleOrientation(motion, authoredRotation, clock.ip, clock.op, ctx, autoOrient, (c, frame) => sample(c, frame, lerp)) : authoredRotation;
  const alpha = inheritOnly ? undefined : curve("o", 100);
  if (alpha && (alpha.rest !== 100 || alpha.keys.length) && hasMultiplePaints(children)) {
    ctx.loss(at(site, "o"), "GROUP_OPACITY", "scope opacity applied to each draw because Wisp cannot isolate the composite", "approximated");
  }
  const opacity = alpha && field(id, "opacity", alpha, "o", (v) => clamp(v / 100, 0, 1));
  const group: GroupNode = { id, type: "group", children, rotation: field(id, "rotation", r, "r"), opacity };
  if (!ax.keys.length && !ay.keys.length && !axis.keys.length && !axis.rest) {
    group.origin = [ax.rest, ay.rest];
    group.x = field(id, "x", px, "p", (v) => v - ax.rest);
    group.y = field(id, "y", py, "p", (v) => v - ay.rest);
    group.scaleX = field(id, "scaleX", scaleX, "s", (v) => v / 100);
    group.scaleY = field(id, "scaleY", scaleY, "s", (v) => v / 100);
    group.skewX = field(id, "skewX", skew, "sk", (v) => -v);
    return group;
  }
  group.x = field(id, "x", px, "p");
  group.y = field(id, "y", py, "p");
  const offset = ctx.id(`${id}_anchor`, site), scale = ctx.id(`${id}_scale`, site), shear = ctx.id(`${id}_skew`, site);
  const anchor: GroupNode = { id: offset, type: "group", children, x: field(offset, "x", ax, "a", (v) => -v), y: field(offset, "y", ay, "a", (v) => -v) };
  const scaled: GroupNode = { id: scale, type: "group", children: [anchor], rotation: field(scale, "rotation", axis, "sa"),
    scaleX: field(scale, "scaleX", scaleX, "s", (v) => v / 100), scaleY: field(scale, "scaleY", scaleY, "s", (v) => v / 100) };
  if (!axis.rest && !axis.keys.length) {
    scaled.skewX = field(scale, "skewX", skew, "sk", (v) => -v);
    group.children = [scaled];
    return group;
  }
  // Lottie applies R(-axis) K(-skew) R(axis) before the ordinary rotation.
  const axisGroup = ctx.id(`${id}_skew_axis`, site);
  const sheared: GroupNode = { id: shear, type: "group", children: [scaled], skewX: field(shear, "skewX", skew, "sk", (v) => -v) };
  group.children = [{ id: axisGroup, type: "group", children: [sheared], rotation: field(axisGroup, "rotation", axis, "sa", (v) => -v) }];
  return group;
}
