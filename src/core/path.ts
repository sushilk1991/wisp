import type { Bounds, Mat, PathSeg } from "./types.ts";

export interface PathParseError {
  ok: false;
  offset: number;
  reason?: number;
  a?: string | number;
  b?: number;
  c?: number;
  message: string;
  hint: string;
}

export type PathParseResult = { ok: true; segs: PathSeg[] } | PathParseError;

export interface FlattenedSubpath {
  /** Flat [x0, y0, x1, y1, ...] coordinates. */
  points: number[];
  closed: boolean;
}

const KAPPA = (4 * (Math.SQRT2 - 1)) / 3;
const DEG2RAD = Math.PI / 180;

// ─────────────────────────── SVG Path Parser ───────────────────────────

const CMD_CHARS = "MmLlHhVvCcSsQqTtAaZz";

function isWhitespaceOrComma(ch: number): boolean {
  return ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 12 || ch === 44;
}

function isNumberStart(s: string, i: number): boolean {
  if (i >= s.length) return false;
  const ch = s.charCodeAt(i);
  return (ch >= 48 && ch <= 57) || ch === 43 || ch === 45 || ch === 46;
}

interface Scanner {
  src: string;
  pos: number;
}

function skipSeparators(sc: Scanner): void {
  const s = sc.src;
  const len = s.length;
  while (sc.pos < len && isWhitespaceOrComma(s.charCodeAt(sc.pos))) {
    sc.pos++;
  }
}

function skipWhitespace(sc: Scanner): void {
  const s = sc.src;
  const len = s.length;
  while (sc.pos < len) {
    const ch = s.charCodeAt(sc.pos);
    if (ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 12) sc.pos++;
    else break;
  }
}

function readNumber(sc: Scanner): { ok: true; value: number } | { ok: false; offset: number } {
  skipSeparators(sc);
  const s = sc.src;
  const len = s.length;
  const start = sc.pos;
  if (start >= len) return { ok: false, offset: start };

  let i = start;
  const ch0 = s.charCodeAt(i);
  if (ch0 === 43 || ch0 === 45) i++; // + or -

  let hasDigits = false;
  while (i < len && s.charCodeAt(i) >= 48 && s.charCodeAt(i) <= 57) {
    hasDigits = true;
    i++;
  }
  if (i < len && s.charCodeAt(i) === 46) {
    i++;
    while (i < len && s.charCodeAt(i) >= 48 && s.charCodeAt(i) <= 57) {
      hasDigits = true;
      i++;
    }
  }
  if (!hasDigits) return { ok: false, offset: start };

  if (i < len && (s.charCodeAt(i) === 101 || s.charCodeAt(i) === 69)) {
    const expPos = i;
    i++;
    if (i < len && (s.charCodeAt(i) === 43 || s.charCodeAt(i) === 45)) i++;
    let hasExpDigits = false;
    while (i < len && s.charCodeAt(i) >= 48 && s.charCodeAt(i) <= 57) {
      hasExpDigits = true;
      i++;
    }
    if (!hasExpDigits) {
      return { ok: false, offset: expPos };
    }
  }

  const num = Number(s.slice(start, i));
  if (!Number.isFinite(num)) return { ok: false, offset: start };
  sc.pos = i;
  return { ok: true, value: num };
}

function readFlag(sc: Scanner): { ok: true; value: 0 | 1 } | { ok: false; offset: number } {
  skipSeparators(sc);
  const start = sc.pos;
  if (start >= sc.src.length) return { ok: false, offset: start };
  const ch = sc.src.charCodeAt(start);
  if (ch === 48) {
    sc.pos++;
    return { ok: true, value: 0 };
  }
  if (ch === 49) {
    sc.pos++;
    return { ok: true, value: 1 };
  }
  return { ok: false, offset: start };
}

/**
 * Convert an SVG elliptical arc to one or more absolute cubic Bezier segments.
 * Implements W3C SVG 1.1 Implementation Notes F.6.5 & F.6.6.
 */
function arcToCubics(
  x1: number,
  y1: number,
  rxIn: number,
  ryIn: number,
  phiDeg: number,
  largeArc: 0 | 1,
  sweep: 0 | 1,
  x2: number,
  y2: number,
  out: PathSeg[],
): void {
  if (x1 === x2 && y1 === y2) return;
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx === 0 || ry === 0) {
    out.push(["L", x2, y2]);
    return;
  }

  const phi = phiDeg * DEG2RAD;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);

  const dx2 = (x1 - x2) * 0.5;
  const dy2 = (y1 - y2) * 0.5;
  const x1p = cosPhi * dx2 + sinPhi * dy2;
  const y1p = -sinPhi * dx2 + cosPhi * dy2;

  // Ensure radii are large enough
  let rxSq = rx * rx;
  let rySq = ry * ry;
  const x1pSq = x1p * x1p;
  const y1pSq = y1p * y1p;

  const lambda = x1pSq / rxSq + y1pSq / rySq;
  const scaled = lambda > 1;
  if (scaled) {
    const scale = Math.sqrt(lambda);
    rx *= scale;
    ry *= scale;
    rxSq = rx * rx;
    rySq = ry * ry;
  }

  let cxp: number;
  let cyp: number;
  let cx: number;
  let cy: number;
  if (scaled) {
    // SPEC §3: when radii are scaled up (F.6.6, lambda > 1) the arc is exactly
    // half an ellipse centered at the endpoint midpoint with sweep = ±π.
    cxp = 0;
    cyp = 0;
    cx = (x1 + x2) * 0.5;
    cy = (y1 + y2) * 0.5;
  } else {
    const num = Math.max(0, rxSq * rySq - rxSq * y1pSq - rySq * x1pSq);
    const den = rxSq * y1pSq + rySq * x1pSq;
    const coef = (largeArc === sweep ? -1 : 1) * Math.sqrt(den === 0 ? 0 : num / den);

    cxp = coef * ((rx * y1p) / ry);
    cyp = coef * (-(ry * x1p) / rx);

    cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) * 0.5;
    cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) * 0.5;
  }

  const vecAngle = (ux: number, uy: number, vx: number, vy: number): number => {
    const sign = ux * vy - uy * vx < 0 ? -1 : 1;
    const dot = ux * vx + uy * vy;
    const len = Math.sqrt((ux * ux + uy * uy) * (vx * vx + vy * vy));
    const ratio = len === 0 ? 1 : Math.max(-1, Math.min(1, dot / len));
    return sign * Math.acos(ratio);
  };

  const ux = (x1p - cxp) / rx;
  const uy = (y1p - cyp) / ry;
  const vx = (-x1p - cxp) / rx;
  const vy = (-y1p - cyp) / ry;

  const theta1 = vecAngle(1, 0, ux, uy);
  let dTheta: number;
  if (scaled) {
    dTheta = sweep === 1 ? Math.PI : -Math.PI;
  } else {
    dTheta = vecAngle(ux, uy, vx, vy);
    if (sweep === 0 && dTheta > 0) dTheta -= 2 * Math.PI;
    if (sweep === 1 && dTheta < 0) dTheta += 2 * Math.PI;
  }

  const segCount = Math.max(1, Math.ceil(Math.abs(dTheta) / (Math.PI * 0.5) - 1e-9));
  const delta = dTheta / segCount;
  const alpha = (4 / 3) * Math.tan(delta * 0.25);

  let t = theta1;
  let cosT = Math.cos(t);
  let sinT = Math.sin(t);

  for (let i = 0; i < segCount; i++) {
    const tNext = t + delta;
    const cosNext = Math.cos(tNext);
    const sinNext = Math.sin(tNext);

    const p1x = cosT - alpha * sinT;
    const p1y = sinT + alpha * cosT;
    const p2x = cosNext + alpha * sinNext;
    const p2y = sinNext - alpha * cosNext;

    const mapX = (px: number, py: number) => cx + cosPhi * rx * px - sinPhi * ry * py;
    const mapY = (px: number, py: number) => cy + sinPhi * rx * px + cosPhi * ry * py;

    const ex = i === segCount - 1 ? x2 : mapX(cosNext, sinNext);
    const ey = i === segCount - 1 ? y2 : mapY(cosNext, sinNext);

    out.push([
      "C",
      mapX(p1x, p1y),
      mapY(p1x, p1y),
      mapX(p2x, p2y),
      mapY(p2x, p2y),
      ex,
      ey,
    ]);

    t = tNext;
    cosT = cosNext;
    sinT = sinNext;
  }
}

/**
 * Parse full SVG path data (`MmLlHhVvCcSsQqTtAaZz`) into absolute `M/L/C/Z` segments.
 */
export function parsePath(d: string): PathParseResult {
  const fail = (offset: number, reason: number, a?: string | number, b?: number, c?: number): PathParseResult => ({
    ok: false,
    offset,
    reason,
    a,
    b,
    c,
    message: `E115@${offset}`,
    hint: "",
  });
  if (typeof d !== "string") return fail(0, 0);

  const sc: Scanner = { src: d, pos: 0 };
  const segs: PathSeg[] = [];
  const len = d.length;

  let curX = 0;
  let curY = 0;
  let subX = 0;
  let subY = 0;
  let lastCmd = "";
  let lastCtrlX = 0;
  let lastCtrlY = 0;

  skipWhitespace(sc);
  if (sc.pos >= len) {
    return { ok: true, segs };
  }

  const firstCh = d.charCodeAt(sc.pos);
  if (firstCh !== 77 && firstCh !== 109) {
    return fail(sc.pos, 1, d[sc.pos]);
  }

  const readNums = (count: number, cmd: string): number[] | PathParseResult => {
    const out: number[] = [];
    for (let i = 0; i < count; i++) {
      const r = readNumber(sc);
      if (!r.ok) return fail(r.offset, 2, cmd, i + 1, count);
      out.push(r.value);
    }
    return out;
  };

  while (sc.pos < len) {
    skipSeparators(sc);
    if (sc.pos >= len) break;

    const cmdPos = sc.pos;
    let cmd = d[cmdPos];
    if (!CMD_CHARS.includes(cmd)) {
      return fail(cmdPos, 3, cmd);
    }
    sc.pos++;

    if (cmd === "Z" || cmd === "z") {
      segs.push(["Z"]);
      curX = subX;
      curY = subY;
      lastCmd = cmd;
      // Reject stray numbers immediately following Z without a new command
      skipSeparators(sc);
      if (sc.pos < len && isNumberStart(d, sc.pos)) {
        return fail(sc.pos, 4, cmd);
      }
      continue;
    }

    let firstPair = true;
    do {
      const rel = cmd >= "a" && cmd <= "z";
      const upper = cmd.toUpperCase();

      switch (upper) {
        case "M": {
          const nums = readNums(2, cmd);
          if (!Array.isArray(nums)) return nums;
          const x = rel ? curX + nums[0] : nums[0];
          const y = rel ? curY + nums[1] : nums[1];
          if (firstPair) {
            segs.push(["M", x, y]);
            subX = x;
            subY = y;
            cmd = rel ? "l" : "L";
          } else {
            segs.push(["L", x, y]);
          }
          curX = x;
          curY = y;
          lastCmd = firstPair ? (rel ? "m" : "M") : cmd;
          break;
        }
        case "L": {
          const nums = readNums(2, cmd);
          if (!Array.isArray(nums)) return nums;
          const x = rel ? curX + nums[0] : nums[0];
          const y = rel ? curY + nums[1] : nums[1];
          segs.push(["L", x, y]);
          curX = x;
          curY = y;
          lastCmd = cmd;
          break;
        }
        case "H": {
          const nums = readNums(1, cmd);
          if (!Array.isArray(nums)) return nums;
          const x = rel ? curX + nums[0] : nums[0];
          segs.push(["L", x, curY]);
          curX = x;
          lastCmd = cmd;
          break;
        }
        case "V": {
          const nums = readNums(1, cmd);
          if (!Array.isArray(nums)) return nums;
          const y = rel ? curY + nums[0] : nums[0];
          segs.push(["L", curX, y]);
          curY = y;
          lastCmd = cmd;
          break;
        }
        case "C": {
          const nums = readNums(6, cmd);
          if (!Array.isArray(nums)) return nums;
          const x1 = rel ? curX + nums[0] : nums[0];
          const y1 = rel ? curY + nums[1] : nums[1];
          const x2 = rel ? curX + nums[2] : nums[2];
          const y2 = rel ? curY + nums[3] : nums[3];
          const x = rel ? curX + nums[4] : nums[4];
          const y = rel ? curY + nums[5] : nums[5];
          segs.push(["C", x1, y1, x2, y2, x, y]);
          lastCtrlX = x2;
          lastCtrlY = y2;
          curX = x;
          curY = y;
          lastCmd = cmd;
          break;
        }
        case "S": {
          const nums = readNums(4, cmd);
          if (!Array.isArray(nums)) return nums;
          const prevUpper = lastCmd.toUpperCase();
          const x1 = prevUpper === "C" || prevUpper === "S" ? 2 * curX - lastCtrlX : curX;
          const y1 = prevUpper === "C" || prevUpper === "S" ? 2 * curY - lastCtrlY : curY;
          const x2 = rel ? curX + nums[0] : nums[0];
          const y2 = rel ? curY + nums[1] : nums[1];
          const x = rel ? curX + nums[2] : nums[2];
          const y = rel ? curY + nums[3] : nums[3];
          segs.push(["C", x1, y1, x2, y2, x, y]);
          lastCtrlX = x2;
          lastCtrlY = y2;
          curX = x;
          curY = y;
          lastCmd = cmd;
          break;
        }
        case "Q":
        case "T": {
          const isT = upper === "T";
          const nums = readNums(isT ? 2 : 4, cmd);
          if (!Array.isArray(nums)) return nums;
          const prevUpper = lastCmd.toUpperCase();
          const qx = isT
            ? (prevUpper === "Q" || prevUpper === "T" ? 2 * curX - lastCtrlX : curX)
            : (rel ? curX + nums[0] : nums[0]);
          const qy = isT
            ? (prevUpper === "Q" || prevUpper === "T" ? 2 * curY - lastCtrlY : curY)
            : (rel ? curY + nums[1] : nums[1]);
          const xi = isT ? 0 : 2;
          const x = rel ? curX + nums[xi] : nums[xi];
          const y = rel ? curY + nums[xi + 1] : nums[xi + 1];
          segs.push([
            "C",
            curX + (2 / 3) * (qx - curX),
            curY + (2 / 3) * (qy - curY),
            x + (2 / 3) * (qx - x),
            y + (2 / 3) * (qy - y),
            x,
            y,
          ]);
          lastCtrlX = qx;
          lastCtrlY = qy;
          curX = x;
          curY = y;
          lastCmd = cmd;
          break;
        }
        case "A": {
          const v: number[] = [];
          for (let ai = 0; ai < 3; ai++) {
            const r = readNumber(sc);
            if (!r.ok) return fail(r.offset, 5 + ai, cmd);
            v.push(r.value);
          }
          const rLarge = readFlag(sc);
          if (!rLarge.ok) return fail(rLarge.offset, 10, cmd);
          const rSweep = readFlag(sc);
          if (!rSweep.ok) return fail(rSweep.offset, 11, cmd);
          for (let ai = 0; ai < 2; ai++) {
            const r = readNumber(sc);
            if (!r.ok) return fail(r.offset, 8 + ai, cmd);
            v.push(r.value);
          }
          const x = rel ? curX + v[3] : v[3];
          const y = rel ? curY + v[4] : v[4];
          arcToCubics(curX, curY, v[0], v[1], v[2], rLarge.value, rSweep.value, x, y, segs);
          curX = x;
          curY = y;
          lastCmd = cmd;
          break;
        }
      }

      firstPair = false;
      skipSeparators(sc);
    } while (sc.pos < len && isNumberStart(d, sc.pos));
  }

  return { ok: true, segs };
}

// ───────────────────── Morphing & Serialization ─────────────────────

export function pathStructure(segs: PathSeg[]): string {
  let out = "";
  for (let i = 0; i < segs.length; i++) out += segs[i][0];
  return out;
}

export function arePathsMorphCompatible(a: PathSeg[], b: PathSeg[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i][0] !== b[i][0]) return false;
  }
  return true;
}

export function lerpPath(a: PathSeg[], b: PathSeg[], t: number): PathSeg[] {
  if (t === 0) return a;
  if (t === 1) return b;
  const len = a.length;
  const out = new Array<PathSeg>(len);
  for (let i = 0; i < len; i++) {
    const sa = a[i];
    const sb = b[i];
    if (sa[0] === "Z") {
      out[i] = ["Z"];
    } else if (sa[0] === "C") {
      const cb = sb as ["C", number, number, number, number, number, number];
      out[i] = [
        "C",
        sa[1] + (cb[1] - sa[1]) * t,
        sa[2] + (cb[2] - sa[2]) * t,
        sa[3] + (cb[3] - sa[3]) * t,
        sa[4] + (cb[4] - sa[4]) * t,
        sa[5] + (cb[5] - sa[5]) * t,
        sa[6] + (cb[6] - sa[6]) * t,
      ];
    } else {
      const pb = sb as ["M" | "L", number, number];
      out[i] = [sa[0], sa[1] + (pb[1] - sa[1]) * t, sa[2] + (pb[2] - sa[2]) * t];
    }
  }
  return out;
}

function fmtNum(n: number): string {
  const r = Math.round(n * 1000) / 1000;
  return Object.is(r, -0) ? "0" : String(r);
}

export function formatPath(segs: PathSeg[]): string {
  const parts: string[] = [];
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (s[0] === "Z") {
      parts.push("Z");
    } else if (s[0] === "M" || s[0] === "L") {
      parts.push(`${s[0]} ${fmtNum(s[1])} ${fmtNum(s[2])}`);
    } else {
      parts.push(
        `C ${fmtNum(s[1])} ${fmtNum(s[2])} ${fmtNum(s[3])} ${fmtNum(s[4])} ${fmtNum(s[5])} ${fmtNum(s[6])}`,
      );
    }
  }
  return parts.join(" ");
}

// ───────────────────── Primitives to PathSeg[] ─────────────────────

export function ellipseToPath(cx: number, cy: number, rxIn: number, ryIn: number): PathSeg[] {
  const rx = Math.max(0, rxIn);
  const ry = Math.max(0, ryIn);
  const kx = rx * KAPPA;
  const ky = ry * KAPPA;
  return [
    ["M", cx + rx, cy],
    ["C", cx + rx, cy + ky, cx + kx, cy + ry, cx, cy + ry],
    ["C", cx - kx, cy + ry, cx - rx, cy + ky, cx - rx, cy],
    ["C", cx - rx, cy - ky, cx - kx, cy - ry, cx, cy - ry],
    ["C", cx + kx, cy - ry, cx + rx, cy - ky, cx + rx, cy],
    ["Z"],
  ];
}

export function rectToPath(
  cx: number,
  cy: number,
  widthIn: number,
  heightIn: number,
  radiusIn = 0,
): PathSeg[] {
  const w = Math.max(0, widthIn);
  const h = Math.max(0, heightIn);
  const x0 = cx - w * 0.5;
  const y0 = cy - h * 0.5;
  const x1 = cx + w * 0.5;
  const y1 = cy + h * 0.5;
  const r = Math.min(Math.max(0, radiusIn), w * 0.5, h * 0.5);

  if (r <= 0) {
    return [
      ["M", x0, y0],
      ["L", x1, y0],
      ["L", x1, y1],
      ["L", x0, y1],
      ["Z"],
    ];
  }

  const k = r * KAPPA;
  return [
    ["M", x0 + r, y0],
    ["L", x1 - r, y0],
    ["C", x1 - r + k, y0, x1, y0 + r - k, x1, y0 + r],
    ["L", x1, y1 - r],
    ["C", x1, y1 - r + k, x1 - r + k, y1, x1 - r, y1],
    ["L", x0 + r, y1],
    ["C", x0 + r - k, y1, x0, y1 - r + k, x0, y1 - r],
    ["L", x0, y0 + r],
    ["C", x0, y0 + r - k, x0 + r - k, y0, x0 + r, y0],
    ["Z"],
  ];
}

// ───────────────────── Flattening (0.5 px tolerance) ─────────────────────

function flattenCubic(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  tolSq16: number,
  out: number[],
  depth: number,
): void {
  const ux = 3 * x1 - 2 * x0 - x3;
  const uy = 3 * y1 - 2 * y0 - y3;
  const vx = 3 * x2 - 2 * x3 - x0;
  const vy = 3 * y2 - 2 * y3 - y0;
  const errSq = Math.max(ux * ux, vx * vx) + Math.max(uy * uy, vy * vy);

  if (errSq <= tolSq16 || depth >= 12) {
    out.push(x3, y3);
    return;
  }

  const x01 = (x0 + x1) * 0.5;
  const y01 = (y0 + y1) * 0.5;
  const x12 = (x1 + x2) * 0.5;
  const y12 = (y1 + y2) * 0.5;
  const x23 = (x2 + x3) * 0.5;
  const y23 = (y2 + y3) * 0.5;
  const x012 = (x01 + x12) * 0.5;
  const y012 = (y01 + y12) * 0.5;
  const x123 = (x12 + x23) * 0.5;
  const y123 = (y12 + y23) * 0.5;
  const mx = (x012 + x123) * 0.5;
  const my = (y012 + y123) * 0.5;

  flattenCubic(x0, y0, x01, y01, x012, y012, mx, my, tolSq16, out, depth + 1);
  flattenCubic(mx, my, x123, y123, x23, y23, x3, y3, tolSq16, out, depth + 1);
}

export function flattenPath(
  segs: PathSeg[],
  tolerance = 0.5,
  transform?: Mat,
): FlattenedSubpath[] {
  const subpaths: FlattenedSubpath[] = [];
  const tolSq16 = 16 * tolerance * tolerance;

  const a = transform ? transform[0] : 1;
  const b = transform ? transform[1] : 0;
  const c = transform ? transform[2] : 0;
  const d = transform ? transform[3] : 1;
  const e = transform ? transform[4] : 0;
  const f = transform ? transform[5] : 0;
  const tx = (x: number, y: number) => (transform ? a * x + c * y + e : x);
  const ty = (x: number, y: number) => (transform ? b * x + d * y + f : y);

  let cur: FlattenedSubpath | null = null;
  let cx = 0;
  let cy = 0;

  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    if (seg[0] === "M") {
      cx = tx(seg[1], seg[2]);
      cy = ty(seg[1], seg[2]);
      cur = { points: [cx, cy], closed: false };
      subpaths.push(cur);
    } else if (seg[0] === "L") {
      const x = tx(seg[1], seg[2]);
      const y = ty(seg[1], seg[2]);
      if (!cur) subpaths.push((cur = { points: [cx, cy], closed: false }));
      cur.points.push(x, y);
      cx = x;
      cy = y;
    } else if (seg[0] === "C") {
      const x3 = tx(seg[5], seg[6]);
      const y3 = ty(seg[5], seg[6]);
      if (!cur) subpaths.push((cur = { points: [cx, cy], closed: false }));
      flattenCubic(cx, cy, tx(seg[1], seg[2]), ty(seg[1], seg[2]), tx(seg[3], seg[4]), ty(seg[3], seg[4]), x3, y3, tolSq16, cur.points, 0);
      cx = x3;
      cy = y3;
    } else if (cur && cur.points.length >= 2) {
      cur.closed = true;
      cx = cur.points[0];
      cy = cur.points[1];
    }
  }

  return subpaths;
}

// ───────────────────── Exact Bounds ─────────────────────

export function evalCubic1D(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const mt = 1 - t;
  return mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3;
}

function expandCubic1D(
  p0: number,
  p1: number,
  p2: number,
  p3: number,
  minVal: number,
  maxVal: number,
): [number, number] {
  let lo = Math.min(minVal, p0, p3);
  let hi = Math.max(maxVal, p0, p3);
  const test = (t: number) => {
    if (t > 0 && t < 1) {
      const v = evalCubic1D(p0, p1, p2, p3, t);
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  };

  // Derivative: 3(a*t^2 + 2*b*t + c) = 0
  const a = -p0 + 3 * p1 - 3 * p2 + p3;
  const b = 2 * (p0 - 2 * p1 + p2);
  const c = p1 - p0;

  if (Math.abs(a) < 1e-12) {
    if (Math.abs(b) > 1e-12) test(-c / b);
  } else {
    const disc = b * b - 4 * a * c;
    if (disc >= 0) {
      const sq = Math.sqrt(disc);
      test((-b - sq) / (2 * a));
      test((-b + sq) / (2 * a));
    }
  }
  return [lo, hi];
}

export function pathBounds(segs: PathSeg[], transform?: Mat): Bounds | null {
  if (segs.length === 0) return null;

  const a = transform ? transform[0] : 1;
  const b = transform ? transform[1] : 0;
  const c = transform ? transform[2] : 0;
  const d = transform ? transform[3] : 1;
  const e = transform ? transform[4] : 0;
  const f = transform ? transform[5] : 0;
  const tx = (x: number, y: number) => (transform ? a * x + c * y + e : x);
  const ty = (x: number, y: number) => (transform ? b * x + d * y + f : y);

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let hasPoint = false;

  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;

  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    if (seg[0] === "M" || seg[0] === "L") {
      const x = tx(seg[1], seg[2]);
      const y = ty(seg[1], seg[2]);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      hasPoint = true;
      cx = x;
      cy = y;
      if (seg[0] === "M") { sx = x; sy = y; }
    } else if (seg[0] === "C") {
      const x3 = tx(seg[5], seg[6]);
      const y3 = ty(seg[5], seg[6]);
      [minX, maxX] = expandCubic1D(cx, tx(seg[1], seg[2]), tx(seg[3], seg[4]), x3, minX, maxX);
      [minY, maxY] = expandCubic1D(cy, ty(seg[1], seg[2]), ty(seg[3], seg[4]), y3, minY, maxY);
      hasPoint = true;
      cx = x3;
      cy = y3;
    } else {
      cx = sx;
      cy = sy;
    }
  }

  if (!hasPoint) return null;
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function unionBounds(a: Bounds | null, b: Bounds | null): Bounds | null {
  if (!a) return b;
  if (!b) return a;
  const x0 = Math.min(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const x1 = Math.max(a.x + a.width, b.x + b.width);
  const y1 = Math.max(a.y + a.height, b.y + b.height);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

export function expandBounds(b: Bounds, pad: number): Bounds {
  return {
    x: b.x - pad,
    y: b.y - pad,
    width: b.width + 2 * pad,
    height: b.height + 2 * pad,
  };
}

export function matrixMaxScale(m: Mat): number {
  const sx = Math.hypot(m[0], m[1]);
  const sy = Math.hypot(m[2], m[3]);
  return sx > sy ? sx : sy;
}

// ───────────────────── Point-in-Path (nonzero / evenodd) ─────────────────────

export function pointInSubpaths(
  px: number,
  py: number,
  subpaths: FlattenedSubpath[],
  fillRule: "nonzero" | "evenodd" = "nonzero",
): boolean {
  let winding = 0;

  for (let s = 0; s < subpaths.length; s++) {
    const pts = subpaths[s].points;
    const count = pts.length;
    if (count < 4) continue;

    for (let i = 0; i < count; i += 2) {
      const x1 = pts[i];
      const y1 = pts[i + 1];
      const next = i + 2 < count ? i + 2 : 0;
      const x2 = pts[next];
      const y2 = pts[next + 1];

      if (y1 <= py) {
        if (y2 > py && (x2 - x1) * (py - y1) - (px - x1) * (y2 - y1) > 0) {
          winding++;
        }
      } else {
        if (y2 <= py && (x2 - x1) * (py - y1) - (px - x1) * (y2 - y1) < 0) {
          winding--;
        }
      }
    }
  }

  return fillRule === "evenodd" ? (winding & 1) !== 0 : winding !== 0;
}

export function pointInPath(
  px: number,
  py: number,
  segs: PathSeg[],
  fillRule: "nonzero" | "evenodd" = "nonzero",
  transform?: Mat,
  tolerance = 0.5,
): boolean {
  const b = pathBounds(segs, transform);
  if (!b || px < b.x || px > b.x + b.width || py < b.y || py > b.y + b.height) {
    return false;
  }
  const subpaths = flattenPath(segs, tolerance, transform);
  return pointInSubpaths(px, py, subpaths, fillRule);
}
