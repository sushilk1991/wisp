import type { ImportContext, Site } from "./source.ts";

export type Knot<T> = { frame: number; value: T };

// Probe quarter points as well as the midpoint so a symmetric ease or curve
// that crosses its chord at the midpoint still needs to subdivide.
export function adaptive<T>(start: number, end: number, evaluate: (frame: number) => T,
  error: (value: T, lo: T, hi: T, fraction: number) => number, tolerance: number,
  limit: number, ctx: ImportContext, site: Site,
): Knot<T>[] | undefined {
  const a = { frame: start, value: evaluate(start) }, b = { frame: end, value: evaluate(end) };
  const output = [a];
  function visit(lo: Knot<T>, hi: Knot<T>, depth: number): boolean {
    if (depth > 15 || output.length >= limit) return false;
    ctx.reserveSamples(3, site);
    let worst = 0;
    let middle: Knot<T> | undefined;
    for (const u of [0.25, 0.5, 0.75]) {
      const frame = lo.frame + (hi.frame - lo.frame) * u;
      if (frame === lo.frame || frame === hi.frame) continue;
      const value = evaluate(frame);
      worst = Math.max(worst, error(value, lo.value, hi.value, u));
      if (u === 0.5) middle = { frame, value };
    }
    if (worst <= tolerance || !middle) { output.push(hi); return true; }
    return visit(lo, middle, depth + 1) && visit(middle, hi, depth + 1);
  }
  return visit(a, b, 0) ? output : undefined;
}
