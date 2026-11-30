import type { Mat } from "./types.ts";

const DEG2RAD = Math.PI / 180;

export function identity(): Mat {
  return [1, 0, 0, 1, 0, 0];
}

export function mul(m1: Mat, m2: Mat): Mat {
  const a1 = m1[0], b1 = m1[1], c1 = m1[2], d1 = m1[3], e1 = m1[4], f1 = m1[5];
  const a2 = m2[0], b2 = m2[1], c2 = m2[2], d2 = m2[3], e2 = m2[4], f2 = m2[5];
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1,
  ];
}

export function translate(x: number, y: number): Mat {
  return [1, 0, 0, 1, x, y];
}

/** Positive rotation is clockwise on screen (y points down). */
export function rotate(deg: number): Mat {
  const rad = deg * DEG2RAD;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [c, s, -s, c, 0, 0];
}

export function scale(sx: number, sy: number): Mat {
  return [sx, 0, 0, sy, 0, 0];
}

export function skewX(deg: number): Mat {
  const k = Math.tan(deg * DEG2RAD);
  return [1, 0, k, 1, 0, 0];
}

export function applyPoint(m: Mat, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

export function invert(m: Mat): Mat | null {
  const a = m[0], b = m[1], c = m[2], d = m[3], e = m[4], f = m[5];
  const det = a * d - b * c;
  if (Math.abs(det) < 1e-12) return null;
  const invDet = 1 / det;
  return [
    d * invDet,
    -b * invDet,
    -c * invDet,
    a * invDet,
    (c * f - d * e) * invDet,
    (b * e - a * f) * invDet,
  ];
}

/**
 * Node local matrix per SPEC §2:
 * T(x, y) · T(ox, oy) · R(rotation) · SkewX(skewX) · S(scaleX, scaleY) · T(-ox, -oy)
 */
export function nodeLocalMatrix(
  x: number,
  y: number,
  ox: number,
  oy: number,
  rotationDeg: number,
  skewXDeg: number,
  scaleX: number,
  scaleY: number,
): Mat {
  if (rotationDeg === 0 && skewXDeg === 0 && scaleX === 1 && scaleY === 1) {
    return [1, 0, 0, 1, x, y];
  }
  const rad = rotationDeg * DEG2RAD;
  const cos = rotationDeg === 0 ? 1 : Math.cos(rad);
  const sin = rotationDeg === 0 ? 0 : Math.sin(rad);
  const tan = skewXDeg === 0 ? 0 : Math.tan(skewXDeg * DEG2RAD);

  const a = cos * scaleX;
  const b = sin * scaleX;
  const c = (cos * tan - sin) * scaleY;
  const d = (sin * tan + cos) * scaleY;
  const e = x + ox - (a * ox + c * oy);
  const f = y + oy - (b * ox + d * oy);
  return [a, b, c, d, e, f];
}
