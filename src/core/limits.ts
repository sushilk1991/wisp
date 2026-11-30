/**
 * SPEC §17 engine limits and safe dictionary helpers (no DOM / no Node APIs).
 */

export const MAX_DOC_BYTES = 8 * 1024 * 1024; // 8 MiB of JSON
export const MAX_NODES = 20_000;
export const MAX_TREE_DEPTH = 64;
export const MAX_PATH_SEGS_PER_SHAPE = 20_000;
export const MAX_TOTAL_PATH_SEGS = 400_000;
export const MAX_KEYFRAMES_PER_TRACK = 10_000;
export const MAX_EXPR_LENGTH = 4_000;
export const MAX_EXPR_DEPTH = 64;
export const MAX_LAYERS = 64;
export const MAX_STATES_PER_LAYER = 256;
export const MAX_TRANSITIONS_PER_LAYER = 2_048;
export const MAX_EMITTER_MAX = 2_000;
export const MAX_NUMBER_MAGNITUDE = 1e9;

/** Create a null-prototype dictionary immune to `__proto__` / `constructor` collisions. */
export function nullDict<T = unknown>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}

/** Safe own-property check that works on both plain and null-prototype objects. */
export function hasOwn(obj: object | null | undefined, key: string): boolean {
  return obj != null && Object.prototype.hasOwnProperty.call(obj, key);
}

/** Pure-JS UTF-8 byte length (avoids Node Buffer / DOM TextEncoder dependency). */
export function utf8ByteLength(str: string): number {
  let bytes = 0;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c <= 0x7f) {
      bytes += 1;
    } else if (c <= 0x7ff) {
      bytes += 2;
    } else if (c >= 0xd800 && c <= 0xdbff) {
      // Surrogate pair => 4 bytes in UTF-8
      bytes += 4;
      i++;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}
