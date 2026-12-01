import type { GroupNode } from "../../core/types.ts";
import { at, clamp, firstValue, object, pair, scalar, type ImportContext, type Obj, type Site } from "./source.ts";

export function transform(data: Obj, site: Site, ctx: ImportContext, inheritOnly = false): Partial<GroupNode> {
  const vector = (key: string, fallback: [number, number]) => data[key] === undefined ? fallback : pair(firstValue(data[key], at(site, key), ctx), at(site, key));
  const number = (key: string, fallback: number) => data[key] === undefined ? fallback : scalar(firstValue(data[key], at(site, key), ctx), at(site, key));
  const [ax, ay] = vector("a", [0, 0]);
  const split = data.p === undefined ? false : object(data.p, at(site, "p")).s === true;
  if (split) ctx.loss(at(site, "p"), "SPLIT_POSITION", "split position is outside the static importer");
  const [px, py] = split ? [0, 0] : vector("p", [0, 0]);
  const [sx, sy] = vector("s", [100, 100]);
  if (number("sk", 0) !== 0) ctx.loss(at(site, "sk"), "SKEW", "skew is outside the static importer");
  // T(p - a) T(a) R S T(-a) equals T(p) R S T(-a).
  return { origin: [ax, ay], x: px - ax, y: py - ay, rotation: number("r", 0), scaleX: sx / 100, scaleY: sy / 100,
    ...(inheritOnly ? {} : { opacity: clamp(number("o", 100) / 100, 0, 1) }) };
}
