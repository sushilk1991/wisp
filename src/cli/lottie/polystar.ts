import { formatPath, lerpPath } from "../../core/path.ts";
import type { PathSeg } from "../../core/types.ts";
import { at, invalid } from "./source.ts";
import { lerp, numeric, positionCurves, sample, type Curve, type Timeline } from "./timeline.ts";
import { adaptive } from "./sampling.ts";
import type { Geometry, Item } from "./geometry.ts";

const tolerance = 0.15;
const keyLimit = 768;

function difference(value: PathSeg[], lo: PathSeg[], hi: PathSeg[], u: number): number {
  let max = 0;
  for (let i = 0; i < value.length; i++) {
    const shape = value[i];
    for (let j = 1; j < shape.length; j += 2) {
      const coordinate = (path: PathSeg[], k: number) => path[i][k] as number;
      max = Math.max(max, Math.hypot(coordinate(value, j) - lerp(coordinate(lo, j), coordinate(hi, j), u),
        coordinate(value, j + 1) - lerp(coordinate(lo, j + 1), coordinate(hi, j + 1), u)));
    }
  }
  return max;
}

export function polystar(item: Item, clock: Timeline): Geometry | undefined {
  const { data, site } = item, { ctx } = clock;
  const read = (key: string, fallback = 0): Curve<number> => data[key] === undefined ? { rest: fallback, keys: [] } : numeric(data[key], at(site, key), ctx);
  if (data.sy !== 1 && data.sy !== 2) invalid(at(site, "sy"), "unknown polystar type");
  const star = data.sy === 1, dir = data.d === 3 ? -1 : 1;
  const points = read("pt");
  if (points.keys.length) {
    ctx.loss(at(site, "pt"), "POLYSTAR_TOPOLOGY", "polystar with animated point count omitted");
    return undefined;
  }
  const sides = Math.floor(points.rest);
  if (sides < (star ? 2 : 3) || sides > 256) {
    ctx.loss(at(site, "pt"), "POLYSTAR_POINTS", "polystar outside the supported point count omitted");
    return undefined;
  }
  if (sides !== points.rest) ctx.loss(at(site, "pt"), "POLYSTAR_FRACTIONAL", "fractional point count floored to match lottie-web", "approximated");
  const count = sides * (star ? 2 : 1);
  const [x, y] = positionCurves(data, site, ctx);
  const rotation = read("r"), outer = read("or"), inner = read("ir"), outerRound = read("os"), innerRound = read("is");
  const animated = [x, y, rotation, outer, inner, outerRound, innerRound].filter((curve) => curve.keys.length);
  const evaluate = (frame: number): PathSeg[] => {
    const value = (curve: Curve<number>) => sample(curve, frame, lerp);
    const center = [value(x), value(y)], phase = (value(rotation) - 90) * Math.PI / 180;
    const radii = [Math.max(0, value(outer)), Math.max(0, value(inner))];
    const round = [value(outerRound) / 100, value(innerRound) / 100];
    const vertices = Array.from({ length: count }, (_, i) => {
      const kind = star ? i % 2 : 0, radius = radii[kind];
      const angle = phase + dir * i * 2 * Math.PI / count;
      const cos = Math.cos(angle), sin = Math.sin(angle);
      const handle = dir * 2 * Math.PI * radius * round[kind] / (count * (star ? 2 : 4));
      return { x: center[0] + radius * cos, y: center[1] + radius * sin, hx: -handle * sin, hy: handle * cos };
    });
    const result: PathSeg[] = [["M", vertices[0].x, vertices[0].y]];
    for (let i = 0; i < vertices.length; i++) {
      const a = vertices[i], b = vertices[(i + 1) % count];
      result.push(["C", a.x + a.hx, a.y + a.hy, b.x - b.hx, b.y - b.hy, b.x, b.y]);
    }
    result.push(["Z"]);
    return result;
  };
  const rest = evaluate(clock.ip);
  if (!animated.length) return { item, outline: rest, make(id) { ctx.reservePath(rest.length, site); return { type: "path", id, d: formatPath(rest) }; } };
  if (animated.some((curve) => curve.keys.some((key) => key.from === "hold"))) {
    ctx.loss(site, "POLYSTAR_HOLD", "polystar with held geometry changes omitted from the continuous sampler");
    return undefined;
  }
  const events = new Set(animated.flatMap((curve) => curve.keys.map((key) => key.frame)));
  const frames = [clock.ip, ...[...events].filter((t) => t > clock.ip && t < clock.op).sort((a, b) => a - b), clock.op];
  const keys: Curve<PathSeg[]>["keys"] = [{ frame: clock.ip, value: rest, from: "linear", source: {} }];
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1], b = frames[i];
    // Prevent rotational aliasing before testing any chord against the outline.
    const angle = (u: number) => sample(rotation, lerp(a, b, u), lerp);
    const angles = [angle(0), angle(0.25), angle(0.5), angle(0.75), angle(1)];
    const divisions = Math.max(1, Math.ceil((Math.max(...angles) - Math.min(...angles)) / 40));
    if (keys.length + divisions > keyLimit) {
      ctx.loss(site, "POLYSTAR_BUDGET", "polystar omitted because its rotating outline exceeds the sampling budget");
      return undefined;
    }
    for (let step = 0; step < divisions; step++) {
      const knots = adaptive(lerp(a, b, step / divisions), lerp(a, b, (step + 1) / divisions), evaluate,
        difference, tolerance, keyLimit - keys.length, ctx, site);
      if (!knots) {
        ctx.loss(site, "POLYSTAR_BUDGET", "polystar omitted because its outline exceeds the key or error budget");
        return undefined;
      }
      for (const knot of knots.slice(1)) keys.push({ ...knot, from: "linear", source: {} });
    }
  }
  ctx.loss(site, "POLYSTAR_SAMPLED", `polystar outline sampled to ${keys.length} keys at ${tolerance} source-pixel control-point probe tolerance`, "approximated");
  return { item, make(id) {
    ctx.reservePath(rest.length * keys.length, site, rest.length);
    return { id, type: "path", d: clock.add(id, "d", { rest, keys }, site, lerpPath, formatPath) };
  } };
}
