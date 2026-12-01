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
export const MAX_STRING_INPUTS = 64;
export const MAX_STRING_LENGTH = 4_096;
export const DEFAULT_STRING_MAX_LENGTH = 256;
export const MAX_COMPONENT_INSTANCES = 1_000;
export const MAX_COMPONENT_DEPTH = 4;
/** Bones one skin may list (SPEC §17, §22.2). */
export const MAX_SKIN_BONES = 32;
/** Constraints per scope (SPEC §17, §22.3). */
export const MAX_CONSTRAINTS = 256;

/**
 * SPEC §20 string input sanitization:
 * keep `\n` (U+000A), strip other control characters (U+0000..U+001F, U+007F..U+009F),
 * and cut at `maxLength` Unicode code points on a code-point boundary.
 */
export function sanitizeStringInput(raw: string, maxLength = DEFAULT_STRING_MAX_LENGTH): string {
  const limit = Math.max(1, Math.min(MAX_STRING_LENGTH, Math.floor(maxLength)));
  let out = "";
  let count = 0;
  for (const ch of raw) {
    const cp = ch.codePointAt(0)!;
    if (cp !== 0x0a && (cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f))) continue;
    out += ch;
    count++;
    if (count >= limit) break;
  }
  return out;
}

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
