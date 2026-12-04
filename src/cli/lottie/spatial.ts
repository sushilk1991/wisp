import { adaptive } from "./sampling.ts";
import { at, clamp, pair, type ImportContext, type Site } from "./source.ts";
import type { Curve, SegmentEase } from "./timeline.ts";

type Point = [number, number];
const coordinateTolerance = 0.12;
const orientationTolerance = 0.75;
const motionKeyLimit = 2048;
const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
const pointAt = (a: Point, b: Point, u: number): Point => [lerp(a[0], b[0], u), lerp(a[1], b[1], u)];
const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const angleDelta = (a: number, b: number) => ((b - a + 180) % 360 + 360) % 360 - 180;

function path(a: Point, b: Point, out: Point, incoming: Point, ctx: ImportContext, site: Site): ((u: number) => Point) | undefined {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const controls: [Point, Point] = [out, [dx + incoming[0], dy + incoming[1]]];
  const det = ([x, y]: Point) => Math.abs(dx * y - dy * x);
  const project = ([x, y]: Point) => (x * dx + y * dy) / len2;
  if ((!out[0] && !out[1] && !incoming[0] && !incoming[1]) || (len2 > 0 && controls.every((p) => det(p) < 0.001)
    && project(controls[0]) >= 0 && project(controls[0]) <= project(controls[1]) + 1e-12 && project(controls[1]) <= 1 + 1e-12)) return undefined;
  // Build a length-indexed polyline at the reference quality setting.
  const positions: Point[] = [a];
  const lengths = [0];
  const count = 150;
  ctx.reserveSamples(count, site);
  for (let i = 1; i < count; i++) {
    const u = i / (count - 1), m = 1 - u;
    const coordinate = (axis: 0 | 1) => m ** 3 * a[axis] + 3 * m ** 2 * u * (a[axis] + out[axis])
      + 3 * m * u ** 2 * (b[axis] + incoming[axis]) + u ** 3 * b[axis];
    const p: Point = [coordinate(0), coordinate(1)];
    lengths.push(lengths[i - 1] + distance(p, positions[i - 1]));
    positions.push(p);
  }
  return (u) => {
    const target = clamp(u, 0, 1) * lengths[count - 1];
    if (target === 0) return a;
    let lo = 0, hi = count - 1;
    while (lo + 1 < hi) {
      const i = (lo + hi) >>> 1;
      if (lengths[i] < target) lo = i;
      else hi = i;
    }
    return pointAt(positions[lo], positions[hi], clamp((target - lengths[lo]) / (lengths[hi] - lengths[lo]), 0, 1));
  };
}

export type Motion = { axes: [Curve<number>, Curve<number>]; at(frame: number): Point; boundaries: number[] };

export function samplePosition(axes: [Curve<number>, Curve<number>], ctx: ImportContext, site: Site,
  easeAt: (ease: SegmentEase, fraction: number) => number, axisAt: (curve: Curve<number>, frame: number) => number, spatial: boolean,
): Motion {
  const [x, y] = axes;
  const boundaries = [...new Set([...x.keys, ...y.keys].map((key) => key.frame))].sort((a, b) => a - b);
  const nativeAt = (frame: number): Point => [axisAt(x, frame), axisAt(y, frame)];
  if (!spatial || x.keys.length < 2) return { axes, at: nativeAt, boundaries };
  const curves = x.keys.slice(0, -1).map((key, i) => {
    if (x.keys[i + 1].from === "hold" || (key.source.to == null && key.source.ti == null)) return undefined;
    const loc = at(at(site, "k"), i);
    const outgoing: Point = key.source.to == null ? [0, 0] : pair(key.source.to, at(loc, "to"));
    const incoming: Point = key.source.ti == null ? [0, 0] : pair(key.source.ti, at(loc, "ti"));
    return path([key.value, y.keys[i].value], [x.keys[i + 1].value, y.keys[i + 1].value], outgoing, incoming, ctx, loc);
  });
  if (!curves.some(Boolean)) return { axes, at: nativeAt, boundaries };
  const spatialAt = (frame: number): Point => {
    let lo = 0, hi = x.keys.length;
    while (lo < hi) {
      const i = (lo + hi) >>> 1;
      if (x.keys[i].frame <= frame) lo = i + 1;
      else hi = i;
    }
    const curve = curves[lo - 1];
    if (!curve) return nativeAt(frame);
    const a = x.keys[lo - 1], b = x.keys[lo];
    return curve(easeAt(b.from, (frame - a.frame) / (b.frame - a.frame)));
  };
  const sampled: [Curve<number>, Curve<number>] = [{ rest: x.rest, keys: [x.keys[0]] }, { rest: y.rest, keys: [y.keys[0]] }];
  for (const [i, curve] of curves.entries()) {
    const a = x.keys[i], b = x.keys[i + 1];
    const knots = curve ? adaptive(a.frame, b.frame, (frame) => curve(easeAt(b.from, (frame - a.frame) / (b.frame - a.frame))),
      (p, lo, hi, u) => distance(p, pointAt(lo, hi, u)), coordinateTolerance, motionKeyLimit - sampled[0].keys.length, ctx, site) : undefined;
    if (curve && !knots) {
      ctx.loss(site, "SPATIAL_BUDGET", "spatial positions kept on their chords because sampling exceeded its key or error budget", "approximated");
      return { axes, at: nativeAt, boundaries };
    }
    if (!knots) {
      sampled[0].keys.push(b);
      sampled[1].keys.push(y.keys[i + 1]);
    } else for (const knot of knots.slice(1)) {
      sampled[0].keys.push({ frame: knot.frame, value: knot.value[0], from: "linear", source: {} });
      sampled[1].keys.push({ frame: knot.frame, value: knot.value[1], from: "linear", source: {} });
    }
  }
  ctx.loss(site, "SPATIAL_SAMPLED", `spatial positions sampled to ${sampled[0].keys.length} keys per axis at ${coordinateTolerance} source-pixel probe tolerance`, "approximated");
  return { axes: sampled, at: spatialAt, boundaries };
}

export function sampleOrientation(motion: Motion, rotation: Curve<number>, ip: number, op: number, ctx: ImportContext, site: Site,
  axisAt: (curve: Curve<number>, frame: number) => number): Curve<number> {
  if (motion.boundaries.length < 2) return rotation;
  if (motion.axes.some((axis) => axis.keys.some((key) => key.from === "hold")) || rotation.keys.some((key) => key.from === "hold")) {
    ctx.loss(site, "AUTO_ORIENT", "auto-orient omitted around held motion or rotation discontinuities");
    return rotation;
  }
  const start = motion.boundaries[0], end = motion.boundaries.at(-1)!;
  const evaluate = (frame: number) => {
    const [p, q] = frame <= start ? [motion.at(start), motion.at(start + 0.01)] : frame >= end
      ? [motion.at(end - 0.05), motion.at(end)] : [motion.at(frame - 0.01), motion.at(frame)];
    return axisAt(rotation, frame) + Math.atan2(q[1] - p[1], q[0] - p[0]) * 180 / Math.PI;
  };
  const events = [...motion.boundaries.flatMap((frame) => [frame, frame + 0.01]), ...rotation.keys.map((key) => key.frame)];
  const frames = [ip, ...[...new Set(events)].filter((frame) => frame > ip && frame < op).sort((a, b) => a - b), op];
  const rest = evaluate(ip);
  const keys: Curve<number>["keys"] = [{ frame: ip, value: rest, from: "linear", source: {} }];
  for (let i = 1; i < frames.length; i++) {
    const knots = adaptive(frames[i - 1], frames[i], evaluate,
      (value, lo, hi, u) => Math.abs(angleDelta(lo + angleDelta(lo, hi) * u, value)), orientationTolerance,
      motionKeyLimit - keys.length, ctx, site);
    if (!knots) {
      ctx.loss(site, "AUTO_ORIENT", "auto-orient omitted because heading samples exceeded the key or error budget");
      return rotation;
    }
    for (const knot of knots.slice(1)) {
      const previous = keys.at(-1)!.value;
      keys.push({ frame: knot.frame, value: previous + angleDelta(previous, knot.value), from: "linear", source: {} });
    }
  }
  ctx.loss(site, "ORIENTATION_SAMPLED", `position heading plus rotation sampled to ${keys.length} keys at ${orientationTolerance} degree probe tolerance`, "approximated");
  return { rest, keys };
}
