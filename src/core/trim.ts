import type { PathSeg } from "./types.ts";
import { evalCubic1D } from "./path.ts";
import { clamp } from "./util.ts";

/** Number of uniform parameter steps per cubic for length measurement (SPEC §3.3). */
const CUBIC_MEASURE_STEPS = 16;

interface LinePrim {
  kind: "line";
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  len: number;
  subpath: number;
}

interface CubicPrim {
  kind: "cubic";
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  x3: number;
  y3: number;
  /** Cumulative polyline lengths at t = k / 16 for k = 0..16. */
  cum: Float64Array;
  len: number;
  subpath: number;
}

type MeasuredPrim = LinePrim | CubicPrim;

/** De Casteljau split of a cubic at parameter t into left [0, t] and right [t, 1]. */
function splitCubic(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  t: number,
): {
  left: [number, number, number, number, number, number, number, number];
  right: [number, number, number, number, number, number, number, number];
} {
  const m01x = x0 + (x1 - x0) * t;
  const m01y = y0 + (y1 - y0) * t;
  const m12x = x1 + (x2 - x1) * t;
  const m12y = y1 + (y2 - y1) * t;
  const m23x = x2 + (x3 - x2) * t;
  const m23y = y2 + (y3 - y2) * t;

  const m012x = m01x + (m12x - m01x) * t;
  const m012y = m01y + (m12y - m01y) * t;
  const m123x = m12x + (m23x - m12x) * t;
  const m123y = m12y + (m23y - m12y) * t;

  const mx = m012x + (m123x - m012x) * t;
  const my = m012y + (m123y - m012y) * t;

  return {
    left: [x0, y0, m01x, m01y, m012x, m012y, mx, my],
    right: [mx, my, m123x, m123y, m23x, m23y, x3, y3],
  };
}

/** Extract exact sub-cubic on [t0, t1] using De Casteljau subdivision. */
function sliceCubic(
  p: CubicPrim,
  t0: number,
  t1: number,
): [number, number, number, number, number, number, number, number] {
  if (t0 <= 0 && t1 >= 1) {
    return [p.x0, p.y0, p.x1, p.y1, p.x2, p.y2, p.x3, p.y3];
  }
  if (t0 <= 0) {
    return splitCubic(p.x0, p.y0, p.x1, p.y1, p.x2, p.y2, p.x3, p.y3, t1).left;
  }
  if (t1 >= 1) {
    return splitCubic(p.x0, p.y0, p.x1, p.y1, p.x2, p.y2, p.x3, p.y3, t0).right;
  }
  const left = splitCubic(p.x0, p.y0, p.x1, p.y1, p.x2, p.y2, p.x3, p.y3, t1).left;
  const u = t0 / t1;
  return splitCubic(left[0], left[1], left[2], left[3], left[4], left[5], left[6], left[7], u).right;
}

/** Map a distance `d` in [0, p.len] along the 16-step polyline linearly to parameter `t`. */
function cubicDistToParam(p: CubicPrim, d: number): number {
  if (d <= 0) return 0;
  if (d >= p.len || p.len <= 0) return 1;
  const cum = p.cum;
  for (let k = 0; k < CUBIC_MEASURE_STEPS; k++) {
    const c0 = cum[k];
    const c1 = cum[k + 1];
    if (d <= c1 || k === CUBIC_MEASURE_STEPS - 1) {
      const segLen = c1 - c0;
      const frac = segLen > 0 ? (d - c0) / segLen : 0;
      return (k + clamp(frac, 0, 1)) / CUBIC_MEASURE_STEPS;
    }
  }
  return 1;
}

function measurePath(segs: PathSeg[]): { prims: MeasuredPrim[]; totalLen: number } {
  const prims: MeasuredPrim[] = [];
  let totalLen = 0, cx = 0, cy = 0, sx = 0, sy = 0, subpath = 0;
  const addLine = (nx: number, ny: number): void => {
    const len = Math.hypot(nx - cx, ny - cy);
    if (len > 1e-12) {
      prims.push({ kind: "line", x0: cx, y0: cy, x1: nx, y1: ny, len, subpath });
      totalLen += len;
    }
    cx = nx;
    cy = ny;
  };

  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (s[0] === "M") {
      cx = sx = s[1];
      cy = sy = s[2];
      subpath++;
    } else if (s[0] === "L") {
      addLine(s[1], s[2]);
    } else if (s[0] === "C") {
      const [, x1, y1, x2, y2, x3, y3] = s;
      const cum = new Float64Array(CUBIC_MEASURE_STEPS + 1);
      let px = cx, py = cy, acc = 0;
      for (let k = 1; k <= CUBIC_MEASURE_STEPS; k++) {
        const t = k / CUBIC_MEASURE_STEPS;
        const qx = k === CUBIC_MEASURE_STEPS ? x3 : evalCubic1D(cx, x1, x2, x3, t);
        const qy = k === CUBIC_MEASURE_STEPS ? y3 : evalCubic1D(cy, y1, y2, y3, t);
        acc += Math.hypot(qx - px, qy - py);
        cum[k] = acc;
        px = qx;
        py = qy;
      }
      if (acc > 1e-12) {
        prims.push({ kind: "cubic", x0: cx, y0: cy, x1, y1, x2, y2, x3, y3, cum, len: acc, subpath });
        totalLen += acc;
      }
      cx = x3;
      cy = y3;
    } else {
      addLine(sx, sy);
    }
  }

  return { prims, totalLen };
}

function extractRange(
  prims: MeasuredPrim[],
  dStart: number,
  dEnd: number,
  out: PathSeg[],
): void {
  if (dEnd <= dStart) return;
  let cursor = 0;
  let prevSubpath = -1;

  for (let i = 0; i < prims.length; i++) {
    const p = prims[i];
    const pStart = cursor;
    const pEnd = cursor + p.len;
    cursor = pEnd;

    if (pEnd <= dStart || pStart >= dEnd) {
      if (pEnd > dStart) prevSubpath = -1;
      continue;
    }

    const a = Math.max(0, dStart - pStart);
    const b = Math.min(p.len, dEnd - pStart);
    if (b - a <= 1e-12) continue;

    const needMove = prevSubpath !== p.subpath || a > 1e-12;

    if (p.kind === "line") {
      const t0 = a / p.len;
      const t1 = b / p.len;
      const sx = p.x0 + (p.x1 - p.x0) * t0;
      const sy = p.y0 + (p.y1 - p.y0) * t0;
      const ex = p.x0 + (p.x1 - p.x0) * t1;
      const ey = p.y0 + (p.y1 - p.y0) * t1;
      if (needMove) out.push(["M", sx, sy]);
      out.push(["L", ex, ey]);
    } else {
      const t0 = cubicDistToParam(p, a);
      const t1 = cubicDistToParam(p, b);
      if (t1 - t0 <= 1e-12) continue;
      const c = sliceCubic(p, t0, t1);
      if (needMove) out.push(["M", c[0], c[1]]);
      out.push(["C", c[2], c[3], c[4], c[5], c[6], c[7]]);
    }

    prevSubpath = b >= p.len - 1e-12 ? p.subpath : -1;
  }
}

function wrap01(v: number): number {
  const m = v % 1;
  if (m < 0) return m + 1;
  return m === 0 ? 0 : m;
}

export type TrimResult =
  | { kind: "untouched" }
  | { kind: "empty" }
  | { kind: "trimmed"; segs: PathSeg[] };

/**
 * Trim a normalized path to `[trimStart + trimOffset, trimEnd + trimOffset]`
 * per SPEC §3.3 (wrapping around 1 to produce two pieces).
 */
export function trimPathSegs(
  segs: PathSeg[],
  trimStart: number,
  trimEnd: number,
  trimOffset: number,
): TrimResult {
  const span = Math.max(0, Math.min(1, trimEnd - trimStart));
  if (span <= 1e-9) return { kind: "empty" };
  if (span >= 1) return { kind: "untouched" };

  const { prims, totalLen } = measurePath(segs);
  if (totalLen <= 0) return { kind: "empty" };

  const s0 = wrap01(trimStart + trimOffset);
  const s1 = s0 + span;
  const out: PathSeg[] = [];

  if (s1 > 1 + 1e-12) {
    extractRange(prims, s0 * totalLen, totalLen, out);
    extractRange(prims, 0, (s1 - 1) * totalLen, out);
  } else {
    extractRange(prims, s0 * totalLen, Math.min(1, s1) * totalLen, out);
  }

  return out.length > 0 ? { kind: "trimmed", segs: out } : { kind: "empty" };
}
