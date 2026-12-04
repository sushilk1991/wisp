import { arePathsMorphCompatible, ellipseToPath, formatPath, lerpPath, rectToPath } from "../../core/path.ts";
import { MAX_PATH_SEGS_PER_SHAPE } from "../../core/limits.ts";
import type { EllipseNode, PathNode, PathSeg, RectNode } from "../../core/types.ts";
import { array, at, invalid, object, pair, type Obj, type Site } from "./source.ts";
import { lerp, numeric, positionCurves, readCurve, sample, type Timeline } from "./timeline.ts";

export type Item = { data: Obj; site: Site };
export type Shape = PathNode | EllipseNode | RectNode;
export type Geometry = { item: Item; outline?: PathSeg[]; make(id: string, ordered: boolean): Shape };

export function rawShape(value: unknown, site: Site): PathSeg[] {
  const data = object(Array.isArray(value) && value.length === 1 ? value[0] : value, site);
  const points = (key: string) => array(data[key], at(site, key), MAX_PATH_SEGS_PER_SHAPE - 2)
    .map((point, index) => pair(point, at(at(site, key), index)));
  const vertices = points("v"), incoming = points("i"), outgoing = points("o");
  if (!vertices.length || incoming.length !== vertices.length || outgoing.length !== vertices.length) invalid(site, "Bezier vertices and tangents must be nonempty and have equal counts");
  const closed = data.c === true || data.c === 1;
  const path: PathSeg[] = [["M", ...vertices[0]]];
  for (let index = 1; index < vertices.length + Number(closed); index++) {
    const j = index % vertices.length, i = index - 1;
    const a = vertices[i], b = vertices[j], u = outgoing[i], v = incoming[j];
    // Keep degree and segment count stable, even when a tangent is zero in one key.
    path.push(["C", a[0] + u[0], a[1] + u[1], b[0] + v[0], b[1] + v[1], b[0], b[1]]);
  }
  if (closed) path.push(["Z"]);
  return path;
}

/** Rotate a closed primitive's starting point and optionally reverse its winding. */
function orderPath(path: PathSeg[], firstEdge: number, reverse: boolean): PathSeg[] {
  const move = path[0] as ["M", number, number];
  const edges = path.slice(1, -1) as Extract<PathSeg, ["C" | "L", ...number[]]>[];
  const vertices = [[move[1], move[2]], ...edges.map((edge) => edge[0] === "C" ? [edge[5], edge[6]] : [edge[1], edge[2]])];
  if (vertices.at(-1)![0] !== move[1] || vertices.at(-1)![1] !== move[2]) edges.push(["L", move[1], move[2]]);
  const start = vertices[firstEdge];
  const result: PathSeg[] = [["M", start[0], start[1]]];
  for (let j = 0; j < edges.length; j++) {
    const i = (firstEdge + edges.length + (reverse ? -j - 1 : j)) % edges.length;
    const e = edges[i];
    if (!reverse) result.push(e);
    else if (e[0] === "C") result.push(["C", e[3], e[4], e[1], e[2], vertices[i][0], vertices[i][1]]);
    else result.push(["L", vertices[i][0], vertices[i][1]]);
  }
  result.push(["Z"]);
  return result;
}

export function geometry(item: Item, clock: Timeline): Geometry | undefined {
  const { data, site } = item;
  const { ctx } = clock;
  if (data.ty === "sh") {
    const curve = readCurve(data.ks, at(site, "ks"), ctx, rawShape);
    if (curve.keys.some((key) => !arePathsMorphCompatible(curve.rest, key.value))) {
      ctx.loss(site, "PATH_TOPOLOGY", "path omitted because its keyed topology changes");
      return undefined;
    }
    // Count key geometry too: validation would otherwise have to visit all of it after expansion.
    const length = curve.rest.length;
    const count = (curve.keys.length || 1) * length;
    return { item, outline: curve.keys.length ? undefined : curve.rest, make(id) {
      ctx.reservePath(count, site, length);
      return { id, type: "path", d: clock.add(id, "d", curve, site, lerpPath, formatPath) };
    } };
  }
  if (data.p === undefined) invalid(at(site, "p"), "missing shape position");
  const [x, y] = positionCurves(data, site, ctx);
  const read = (key: string, dimension?: number) => numeric(data[key], at(site, key), ctx, dimension);
  const sx = read("s", 0), sy = read("s", 1), r = data.r === undefined ? { rest: 0, keys: [] } : read("r");
  if ([sx, sy, r].some((curve) => curve.rest < 0 || curve.keys.some((key) => key.value < 0))) invalid(site, "shape dimensions must be nonnegative");
  const value = (curve: typeof x) => sample(curve, clock.ip, lerp);
  const staticSize = !sx.keys.length && !sy.keys.length && !r.keys.length;
  const ellipse = data.ty === "el";
  const outlineAt = (cx: number, cy: number) => ellipse
    ? orderPath(ellipseToPath(cx, cy, sx.rest / 2, sy.rest / 2), 3, data.d === 3)
    : orderPath(rectToPath(cx, cy, sx.rest, sy.rest, r.rest), r.rest && sx.rest && sy.rest ? 2 : 1, data.d === 3);
  const outline = staticSize && !x.keys.length && !y.keys.length ? outlineAt(value(x), value(y)) : undefined;
  return { item, outline, make(id, ordered) {
    const add = (field: string, curve: typeof x, scale = 1) => clock.add(id, field, curve, site, lerp, (v) => v * scale);
    if (ordered && staticSize) {
      const path = outline ?? outlineAt(0, 0);
      ctx.reservePath(path.length, site);
      return { id, type: "path", d: formatPath(path), ...(!outline ? { x: add("x", x), y: add("y", y) } : {}) };
    }
    if (ordered) ctx.loss(site, "PRIMITIVE_WINDING", "animated primitive size keeps Wisp's contour start and direction", "approximated");
    const cx = add("cx", x), cy = add("cy", y);
    return ellipse ? { type: "ellipse", id, cx, cy, rx: add("rx", sx, 0.5), ry: add("ry", sy, 0.5) }
      : { type: "rect", id, cx, cy, width: add("width", sx), height: add("height", sy), radius: add("radius", r) };
  } };
}
