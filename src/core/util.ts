/** Shared internal utilities for the Wisp engine (no DOM, no Node APIs). */

export const ID_REGEX = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = new Int32Array(n + 1);
  let curr = new Int32Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      const del = prev[j] + 1;
      const ins = curr[j - 1] + 1;
      const sub = prev[j - 1] + cost;
      curr[j] = del < ins ? (del < sub ? del : sub) : ins < sub ? ins : sub;
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n];
}

export function closestMatches(
  query: string,
  candidates: Iterable<string>,
  maxResults = 3,
): string[] {
  const qLower = query.toLowerCase();
  const scored: { name: string; dist: number }[] = [];
  const maxDist = Math.max(2, Math.floor(query.length * 0.6));
  for (const cand of candidates) {
    const cLower = cand.toLowerCase();
    const dist = levenshtein(qLower, cLower);
    const prefixBonus = cLower.startsWith(qLower) || qLower.startsWith(cLower) ? -0.5 : 0;
    if (dist <= maxDist || prefixBonus < 0) {
      scored.push({ name: cand, dist: dist + prefixBonus });
    }
  }
  scored.sort((a, b) => a.dist - b.dist || a.name.localeCompare(b.name));
  return scored.slice(0, maxResults).map((s) => s.name);
}

export function closestMatch(query: string, candidates: Iterable<string>): string | undefined {
  return closestMatches(query, candidates, 1)[0];
}

/** Escape a single segment for RFC 6901 JSON Pointer. */
export function escapePointer(segment: string | number): string {
  return String(segment).replace(/~/g, "~0").replace(/\//g, "~1");
}

export function joinPointer(base: string, ...segments: (string | number)[]): string {
  let p = base;
  for (const s of segments) {
    p += "/" + escapePointer(s);
  }
  return p;
}

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
