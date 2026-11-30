/** Deterministic seeded PRNG and smooth 1D value noise (SPEC §1.4, §4, §6). */

export class SeededRng {
  private state: number;

  constructor(seed = 1) {
    this.state = (seed | 0) >>> 0;
    if (this.state === 0) this.state = 0x6d2b79f5;
  }

  /** Uniform float in [0, 1). */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Uniform float in [min, max). */
  range(min: number, max: number): number {
    return min + (max - min) * this.next();
  }
}

/** Deterministic 32-bit FNV-1a hash of a string. */
export function hashString(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

function hashIntToSignedUnit(n: number, seed: number): number {
  let h = (Math.imul(n | 0, 374761393) + Math.imul(seed | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) | 0;
  h = h ^ (h >>> 16);
  // Map unsigned 32-bit to [-1, 1]
  return ((h >>> 0) / 2147483647.5) - 1;
}

/**
 * Smooth 1D value noise in [-1, 1], deterministic for (x, seed).
 * Uses cubic smoothstep (3t² - 2t³) between hashed integer lattice points (SPEC §4, §6).
 */
export function valueNoise1D(x: number, seed = 0): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  const v0 = hashIntToSignedUnit(i, seed);
  const v1 = hashIntToSignedUnit(i + 1, seed);
  return v0 + (v1 - v0) * u;
}
