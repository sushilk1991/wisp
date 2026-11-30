import type { Ease } from "./types.ts";
import { closestMatches } from "./util.ts";

export type EaseFn = (t: number) => number;

const PI = Math.PI;
const C1 = 1.70158;
const C2 = C1 * 1.525;
const C3 = C1 + 1;
const C4 = (2 * PI) / 3;
const C5 = (2 * PI) / 4.5;

function outBounce(t: number): number {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (t < 1 / d1) {
    return n1 * t * t;
  } else if (t < 2 / d1) {
    const u = t - 1.5 / d1;
    return n1 * u * u + 0.75;
  } else if (t < 2.5 / d1) {
    const u = t - 2.25 / d1;
    return n1 * u * u + 0.9375;
  } else {
    const u = t - 2.625 / d1;
    return n1 * u * u + 0.984375;
  }
}

export const NAMED_EASINGS: Record<string, EaseFn> = {
  linear: (t) => t,
  hold: (t) => (t >= 1 ? 1 : 0),

  inSine: (t) => 1 - Math.cos((t * PI) / 2),
  outSine: (t) => Math.sin((t * PI) / 2),
  inOutSine: (t) => -(Math.cos(PI * t) - 1) / 2,

  inQuad: (t) => t * t,
  outQuad: (t) => 1 - (1 - t) * (1 - t),
  inOutQuad: (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),

  inCubic: (t) => t * t * t,
  outCubic: (t) => 1 - Math.pow(1 - t, 3),
  inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),

  inQuart: (t) => t * t * t * t,
  outQuart: (t) => 1 - Math.pow(1 - t, 4),
  inOutQuart: (t) => (t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2),

  inExpo: (t) => (t <= 0 ? 0 : Math.pow(2, 10 * t - 10)),
  outExpo: (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t)),
  inOutExpo: (t) =>
    t <= 0
      ? 0
      : t >= 1
        ? 1
        : t < 0.5
          ? Math.pow(2, 20 * t - 10) / 2
          : (2 - Math.pow(2, -20 * t + 10)) / 2,

  inBack: (t) => C3 * t * t * t - C1 * t * t,
  outBack: (t) => 1 + C3 * Math.pow(t - 1, 3) + C1 * Math.pow(t - 1, 2),
  inOutBack: (t) =>
    t < 0.5
      ? (Math.pow(2 * t, 2) * ((C2 + 1) * 2 * t - C2)) / 2
      : (Math.pow(2 * t - 2, 2) * ((C2 + 1) * (t * 2 - 2) + C2) + 2) / 2,

  inElastic: (t) =>
    t <= 0 ? 0 : t >= 1 ? 1 : -Math.pow(2, 10 * t - 10) * Math.sin((t * 10 - 10.75) * C4),
  outElastic: (t) =>
    t <= 0 ? 0 : t >= 1 ? 1 : Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * C4) + 1,
  inOutElastic: (t) =>
    t <= 0
      ? 0
      : t >= 1
        ? 1
        : t < 0.5
          ? -(Math.pow(2, 20 * t - 10) * Math.sin((20 * t - 11.125) * C5)) / 2
          : (Math.pow(2, -20 * t + 10) * Math.sin((20 * t - 11.125) * C5)) / 2 + 1,

  inBounce: (t) => 1 - outBounce(1 - t),
  outBounce,
  inOutBounce: (t) =>
    t < 0.5 ? (1 - outBounce(1 - 2 * t)) / 2 : (1 + outBounce(2 * t - 1)) / 2,
};

export const NAMED_EASING_LIST = /* @__PURE__ */ Object.keys(NAMED_EASINGS);

/**
 * Create a cubic-bezier easing function for control points [x1, y1, x2, y2].
 * x1 and x2 must be in [0, 1].
 */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): EaseFn {
  if (x1 === y1 && x2 === y2) return (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t);

  const ax = 3 * x1 - 3 * x2 + 1;
  const bx = 3 * x2 - 6 * x1;
  const cx = 3 * x1;

  const ay = 3 * y1 - 3 * y2 + 1;
  const by = 3 * y2 - 6 * y1;
  const cy = 3 * y1;

  const sampleX = (u: number) => ((ax * u + bx) * u + cx) * u;
  const sampleY = (u: number) => ((ay * u + by) * u + cy) * u;
  const sampleDerivX = (u: number) => (3 * ax * u + 2 * bx) * u + cx;

  return (t: number) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;

    // Newton-Raphson first
    let u = t;
    for (let i = 0; i < 8; i++) {
      const err = sampleX(u) - t;
      if (Math.abs(err) < 1e-7) return sampleY(u);
      const dx = sampleDerivX(u);
      if (Math.abs(dx) < 1e-6) break;
      const next = u - err / dx;
      if (next < 0 || next > 1) break;
      u = next;
    }

    // Bisection fallback (monotone since x1, x2 in [0, 1])
    let lo = 0;
    let hi = 1;
    u = t;
    for (let i = 0; i < 24; i++) {
      const x = sampleX(u);
      if (Math.abs(x - t) < 1e-7) break;
      if (x < t) lo = u;
      else hi = u;
      u = (lo + hi) * 0.5;
    }
    return sampleY(u);
  };
}

export type EaseValidationResult =
  | { ok: true; fn: EaseFn }
  | { ok: false; message: string; hint: string };

export function parseEase(ease: unknown): EaseValidationResult {
  if (typeof ease === "string") {
    const fn = NAMED_EASINGS[ease];
    if (fn) {
      return {
        ok: true,
        fn: (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : fn(t)),
      };
    }
    const close = closestMatches(ease, NAMED_EASING_LIST, 3);
    const hint =
      close.length > 0
        ? `Did you mean ${close.map((c) => `"${c}"`).join(", ")}? Valid names: linear, hold, or (in|out|inOut)(Sine|Quad|Cubic|Quart|Expo|Back|Elastic|Bounce), or [x1,y1,x2,y2].`
        : `Use "linear", "hold", (in|out|inOut)(Sine|Quad|Cubic|Quart|Expo|Back|Elastic|Bounce), or [x1,y1,x2,y2].`;
    return { ok: false, message: `Unknown easing "${ease}".`, hint };
  }

  if (Array.isArray(ease)) {
    if (
      ease.length !== 4 ||
      !ease.every((v) => typeof v === "number" && Number.isFinite(v))
    ) {
      return {
        ok: false,
        message: "Cubic-bezier easing must be an array of 4 finite numbers [x1, y1, x2, y2].",
        hint: "Provide 4 numbers such as [0.42, 0, 0.58, 1] with x1 and x2 in 0..1.",
      };
    }
    const [x1, y1, x2, y2] = ease as [number, number, number, number];
    if (x1 < 0 || x1 > 1 || x2 < 0 || x2 > 1) {
      return {
        ok: false,
        message: `Cubic-bezier x1 (${x1}) and x2 (${x2}) must be between 0 and 1.`,
        hint: "Keep x1 and x2 in [0, 1]; y1 and y2 may overshoot.",
      };
    }
    return { ok: true, fn: cubicBezier(x1, y1, x2, y2) };
  }

  return {
    ok: false,
    message: `Invalid easing value of type ${typeof ease}.`,
    hint: 'Use a named easing like "inOutSine" or a cubic-bezier array [x1, y1, x2, y2].',
  };
}

/** Fast runtime ease parser/resolver without authoring hints or suggestion tables. */
export function resolveEaseOrNull(ease: unknown): EaseFn | null {
  if (typeof ease === "string") {
    const fn = NAMED_EASINGS[ease];
    return fn ? (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : fn(t)) : null;
  }
  if (
    Array.isArray(ease) &&
    ease.length === 4 &&
    ease.every((v) => typeof v === "number" && Number.isFinite(v)) &&
    ease[0] >= 0 &&
    ease[0] <= 1 &&
    ease[2] >= 0 &&
    ease[2] <= 1
  ) {
    return cubicBezier(ease[0], ease[1], ease[2], ease[3]);
  }
  return null;
}

export function resolveEase(ease?: Ease): EaseFn {
  if (ease === undefined) {
    const fn = NAMED_EASINGS.inOutSine;
    return (t) => (t <= 0 ? 0 : t >= 1 ? 1 : fn(t));
  }
  return resolveEaseOrNull(ease) ?? NAMED_EASINGS.inOutSine;
}
