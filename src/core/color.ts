import type { RGBA } from "./types.ts";
import { clamp, closestMatches } from "./util.ts";

export type ColorParseResult =
  | { ok: true; color: RGBA }
  | { ok: false; code: "E113" | "E114"; message: string; hint: string };

function hexDigit(ch: number): number {
  if (ch >= 48 && ch <= 57) return ch - 48;
  if (ch >= 65 && ch <= 70) return ch - 55;
  if (ch >= 97 && ch <= 102) return ch - 87;
  return -1;
}

function parseHexColor(s: string): RGBA | null {
  const len = s.length;
  if (len !== 4 && len !== 7 && len !== 9) return null;
  if (len === 4) {
    const r = hexDigit(s.charCodeAt(1));
    const g = hexDigit(s.charCodeAt(2));
    const b = hexDigit(s.charCodeAt(3));
    if (r < 0 || g < 0 || b < 0) return null;
    return [(r * 17) / 255, (g * 17) / 255, (b * 17) / 255, 1];
  }
  const vals = new Float64Array(4);
  vals[3] = 1;
  const pairs = len === 7 ? 3 : 4;
  for (let i = 0; i < pairs; i++) {
    const hi = hexDigit(s.charCodeAt(1 + i * 2));
    const lo = hexDigit(s.charCodeAt(2 + i * 2));
    if (hi < 0 || lo < 0) return null;
    vals[i] = (hi * 16 + lo) / 255;
  }
  return [vals[0], vals[1], vals[2], vals[3]];
}

const RGB_NUM = /^[+-]?(?:\d+\.?\d*|\.\d+)(%)?$/;

function parseRgbChannel(tok: string): number | null {
  const m = RGB_NUM.exec(tok.trim());
  if (!m) return null;
  const n = Number(m[1] ? tok.trim().slice(0, -1) : tok.trim());
  if (!Number.isFinite(n)) return null;
  return m[1] ? clamp(n / 100, 0, 1) : clamp(n / 255, 0, 1);
}

function parseAlphaChannel(tok: string): number | null {
  const m = RGB_NUM.exec(tok.trim());
  if (!m) return null;
  const n = Number(m[1] ? tok.trim().slice(0, -1) : tok.trim());
  if (!Number.isFinite(n)) return null;
  return m[1] ? clamp(n / 100, 0, 1) : clamp(n, 0, 1);
}

function parseRgbFunc(s: string): RGBA | null {
  const lower = s.toLowerCase();
  let isRgba = false;
  let body = "";
  if (lower.startsWith("rgb(") && s.endsWith(")")) {
    body = s.slice(4, -1).trim();
  } else if (lower.startsWith("rgba(") && s.endsWith(")")) {
    isRgba = true;
    body = s.slice(5, -1).trim();
  } else {
    return null;
  }
  if (!body) return null;

  // Support standard comma-separated rgb(r,g,b) / rgba(r,g,b,a)
  // and CSS space-separated rgb(r g b) / rgb(r g b / a)
  if (body.includes(",")) {
    const parts = body.split(",");
    if (isRgba) {
      if (parts.length !== 4) return null;
    } else {
      if (parts.length !== 3) return null;
    }
    const r = parseRgbChannel(parts[0]);
    const g = parseRgbChannel(parts[1]);
    const b = parseRgbChannel(parts[2]);
    if (r === null || g === null || b === null) return null;
    if (isRgba) {
      const a = parseAlphaChannel(parts[3]);
      if (a === null) return null;
      return [r, g, b, a];
    }
    return [r, g, b, 1];
  }

  // Space-separated syntax: rgb(r g b) or rgb(r g b / a)
  const slashParts = body.split("/");
  if (slashParts.length > 2) return null;
  const rgbTokens = slashParts[0].trim().split(/\s+/).filter(Boolean);
  if (rgbTokens.length !== 3) return null;
  const r = parseRgbChannel(rgbTokens[0]);
  const g = parseRgbChannel(rgbTokens[1]);
  const b = parseRgbChannel(rgbTokens[2]);
  if (r === null || g === null || b === null) return null;
  if (slashParts.length === 2) {
    const a = parseAlphaChannel(slashParts[1]);
    if (a === null) return null;
    return [r, g, b, a];
  }
  if (isRgba) return null;
  return [r, g, b, 1];
}

/**
 * Parse a Wisp color string (`#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()`, `rgba()`, or `$name`).
 */
export function parseColor(
  raw: string,
  palette?: Record<string, string>,
  seen?: Set<string>,
): ColorParseResult {
  if (typeof raw !== "string") {
    return {
      ok: false,
      code: "E114",
      message: "Color must be a string.",
      hint: 'Use "#rgb", "#rrggbb", "#rrggbbaa", "rgb(r,g,b)", "rgba(r,g,b,a)", or "$paletteName".',
    };
  }
  const s = raw.trim();
  if (s.length === 0) {
    return {
      ok: false,
      code: "E114",
      message: "Color string is empty.",
      hint: 'Use "#rgb", "#rrggbb", "#rrggbbaa", "rgb(r,g,b)", "rgba(r,g,b,a)", or "$paletteName".',
    };
  }

  if (s.startsWith("$")) {
    const name = s.slice(1);
    if (!palette || !Object.prototype.hasOwnProperty.call(palette, name)) {
      const names = palette ? Object.keys(palette) : [];
      const close = closestMatches(name, names, 3);
      const hint =
        close.length > 0
          ? `Did you mean ${close.map((c) => `"$${c}"`).join(", ")}? Defined palette keys: ${names.join(", ")}.`
          : names.length > 0
            ? `Define "${name}" in palette, or use one of: ${names.map((c) => `"$${c}"`).join(", ")}.`
            : `Add a top-level "palette": { "${name}": "#rrggbb" } entry or use a literal color.`;
      return {
        ok: false,
        code: "E113",
        message: `Unknown palette color "$${name}".`,
        hint,
      };
    }
    const visited = seen ?? new Set<string>();
    if (visited.has(name)) {
      return {
        ok: false,
        code: "E114",
        message: `Circular palette reference involving "$${name}".`,
        hint: `Break the cycle in "palette.${name}" so it resolves to a concrete color.`,
      };
    }
    visited.add(name);
    return parseColor(palette[name], palette, visited);
  }

  if (s.startsWith("#")) {
    const parsed = parseHexColor(s);
    if (parsed) return { ok: true, color: parsed };
    return {
      ok: false,
      code: "E114",
      message: `Invalid hex color "${raw}".`,
      hint: 'Hex colors must be 3, 6, or 8 hex digits: "#rgb", "#rrggbb", or "#rrggbbaa".',
    };
  }

  const rgb = parseRgbFunc(s);
  if (rgb) return { ok: true, color: rgb };

  return {
    ok: false,
    code: "E114",
    message: `Invalid color "${raw}".`,
    hint: 'Use "#rgb", "#rrggbb", "#rrggbbaa", "rgb(r,g,b)", "rgba(r,g,b,a)", or "$paletteName".',
  };
}

/** Linear interpolation in sRGB with straight alpha; channels clamped after interpolation (SPEC §3.1, §4). */
export function lerpColor(a: RGBA, b: RGBA, t: number): RGBA {
  return [
    clamp(a[0] + (b[0] - a[0]) * t, 0, 1),
    clamp(a[1] + (b[1] - a[1]) * t, 0, 1),
    clamp(a[2] + (b[2] - a[2]) * t, 0, 1),
    clamp(a[3] + (b[3] - a[3]) * t, 0, 1),
  ];
}

function byteHex(v: number): string {
  const n = Math.round(clamp(v, 0, 1) * 255);
  return n.toString(16).padStart(2, "0");
}

/** Format RGBA as "#rrggbb" (opaque) or "#rrggbbaa" (transparent). */
export function formatColor(c: RGBA): string {
  const hex = `#${byteHex(c[0])}${byteHex(c[1])}${byteHex(c[2])}`;
  if (c[3] >= 1 - 1 / 510) return hex;
  return `${hex}${byteHex(c[3])}`;
}
