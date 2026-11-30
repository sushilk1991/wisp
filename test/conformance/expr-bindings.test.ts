/**
 * Conformance: SPEC §6 (expressions) and §7 (bindings and stepping).
 * Finding numbers refer to the project's spec review notes (not part of this repository).
 */
import { describe, it, expect, mk, step, num, rect, events, eventNames, DT } from "./helpers.ts";

/** Evaluate `expr` as a `set` binding on `n.x` for one step. */
function ev(expr: string, extra: Record<string, unknown> = {}, steps = 1): number {
  const i = mk({ nodes: [rect()], bindings: [{ target: "n.x", expr, mode: "set" }], ...extra });
  step(i, steps);
  return num(i, "n.x");
}

const oneState = { layers: [{ name: "l", initial: "a", states: { a: {} } }] };

describe("§6 operators and precedence", () => {
  it("§6: multiplication binds tighter than addition", () => {
    expect(ev("1 + 2 * 3")).toBeCloseTo(7, 9);
    expect(ev("(1 + 2) * 3")).toBeCloseTo(9, 9);
  });

  it("§6: subtraction and division associate left to right", () => {
    expect(ev("10 - 2 - 3")).toBeCloseTo(5, 9);
    expect(ev("16 / 4 / 2")).toBeCloseTo(2, 9);
  });

  it("§6: unary minus and modulo", () => {
    expect(ev("-3 + 1")).toBeCloseTo(-2, 9);
    expect(ev("10 % 4")).toBeCloseTo(2, 9);
    expect(ev("0 - -2")).toBeCloseTo(2, 9);
  });

  it("§6: comparisons yield 1/0 and can be used in arithmetic", () => {
    expect(ev("(1 < 2) * 10")).toBeCloseTo(10, 9);
    expect(ev("(2 <= 2) * 10")).toBeCloseTo(10, 9);
    expect(ev("(3 > 4) * 10")).toBeCloseTo(0, 9);
    expect(ev("(3 != 3) * 10")).toBeCloseTo(0, 9);
    expect(ev("(3 == 3) * 10")).toBeCloseTo(10, 9);
  });

  it("§6: booleans are 1/0 in arithmetic", () => {
    expect(ev("true + true")).toBeCloseTo(2, 9);
    expect(ev("false * 5")).toBeCloseTo(0, 9);
  });

  it("§6: ! and truthiness follow non-zero", () => {
    expect(ev("!0 * 5")).toBeCloseTo(5, 9);
    expect(ev("!4 * 5")).toBeCloseTo(0, 9);
    expect(ev("-2 ? 1 : 0")).toBeCloseTo(1, 9);
  });

  it("§6: && and || are logical (tested through a ternary to avoid value ambiguity)", () => {
    expect(ev("(2 && 3) ? 1 : 0")).toBeCloseTo(1, 9);
    expect(ev("(0 && 3) ? 1 : 0")).toBeCloseTo(0, 9);
    expect(ev("(0 || 3) ? 1 : 0")).toBeCloseTo(1, 9);
    expect(ev("(0 || 0) ? 1 : 0")).toBeCloseTo(0, 9);
  });

  it("§6: the ternary picks a branch and nests", () => {
    expect(ev("1 ? 5 : 6")).toBeCloseTo(5, 9);
    expect(ev("0 ? 5 : 6")).toBeCloseTo(6, 9);
    expect(ev("0 ? 1 : 1 ? 2 : 3")).toBeCloseTo(2, 9);
  });
});

describe("§6 functions", () => {
  it("§6: min, max, clamp", () => {
    expect(ev("min(2, 3)")).toBeCloseTo(2, 9);
    expect(ev("max(2, 3)")).toBeCloseTo(3, 9);
    expect(ev("clamp(5, 0, 4)")).toBeCloseTo(4, 9);
    expect(ev("clamp(-5, 0, 4)")).toBeCloseTo(0, 9);
  });

  it("§6: abs, sign, floor, ceil, round, sqrt, pow", () => {
    expect(ev("abs(-3)")).toBeCloseTo(3, 9);
    expect(ev("sign(-3)")).toBeCloseTo(-1, 9);
    expect(ev("sign(0)")).toBeCloseTo(0, 9);
    expect(ev("floor(2.7)")).toBeCloseTo(2, 9);
    expect(ev("ceil(2.1)")).toBeCloseTo(3, 9);
    expect(ev("round(2.4)")).toBeCloseTo(2, 9);
    expect(ev("sqrt(9)")).toBeCloseTo(3, 9);
    expect(ev("pow(2, 3)")).toBeCloseTo(8, 9);
  });

  it("§6: trigonometry and angle conversion", () => {
    expect(ev("sin(0)")).toBeCloseTo(0, 9);
    expect(ev("cos(0)")).toBeCloseTo(1, 9);
    expect(ev("tan(0)")).toBeCloseTo(0, 9);
    expect(ev("atan2(0, 1)")).toBeCloseTo(0, 9);
    expect(ev("deg(3.141592653589793)")).toBeCloseTo(180, 4);
    expect(ev("rad(180)")).toBeCloseTo(Math.PI, 6);
  });

  it("§6: lerp, map (clamped), smoothstep, step, dist", () => {
    expect(ev("lerp(0, 10, 0.25)")).toBeCloseTo(2.5, 9);
    expect(ev("map(5, 0, 10, 0, 100)")).toBeCloseTo(50, 9);
    expect(ev("map(-5, 0, 10, 0, 100)")).toBeCloseTo(0, 9);
    expect(ev("map(15, 0, 10, 0, 100)")).toBeCloseTo(100, 9);
    expect(ev("smoothstep(0, 1, 0.5)")).toBeCloseTo(0.5, 6);
    expect(ev("step(1, 2)")).toBeCloseTo(1, 9);
    expect(ev("step(2, 1)")).toBeCloseTo(0, 9);
    expect(ev("dist(0, 0, 3, 4)")).toBeCloseTo(5, 9);
  });

  it("§6: noise(x) is in -1..1 and deterministic for a given seed", () => {
    const a = ev("noise(0.3)");
    const b = ev("noise(0.3)");
    expect(Math.abs(a)).toBeLessThanOrEqual(1.000001);
    expect(a).toBe(b);
  });

  it("§6: time and dt are the instance clock", () => {
    expect(ev("time * 100", {}, 3)).toBeCloseTo(3 * DT * 100, 4);
    expect(ev("dt * 60", {}, 3)).toBeCloseTo(1, 4);
  });
});

describe("§6 pointer built-ins", () => {
  it("§6: before any move, pointer.x/y are the artboard centre and inside is false", () => {
    expect(ev("pointer.x")).toBeCloseTo(200, 4);
    expect(ev("pointer.y")).toBeCloseTo(150, 4);
    expect(ev("pointer.inside * 10")).toBeCloseTo(0, 6);
  });

  it("§6: pointer.idle is large before the pointer has moved", () => {
    expect(ev("pointer.idle")).toBeGreaterThan(1000);
  });

  it("§6: pointer.down tracks the press", () => {
    const i = mk({
      nodes: [rect()],
      bindings: [{ target: "n.x", expr: "pointer.down * 10", mode: "set" }],
      machine: oneState,
    });
    i.pointerDown(100, 100);
    step(i, 1);
    expect(num(i, "n.x")).toBeCloseTo(10, 6);
    i.pointerUp(100, 100);
    step(i, 1);
    expect(num(i, "n.x")).toBeCloseTo(0, 6);
  });

  it("§6: pointer.speed is exponentially smoothed px/s", () => {
    const i = mk({
      nodes: [rect()],
      bindings: [{ target: "n.x", expr: "pointer.speed", mode: "set" }],
      machine: oneState,
    });
    // 6 px per step = 360 px/s.
    for (let k = 0; k < 60; k++) {
      i.pointerMove(100 + 6 * k, 100);
      step(i, 1);
    }
    expect(Math.abs(num(i, "n.x") - 360)).toBeLessThan(10);
  });
});

describe("§6 is() / mix()", () => {
  const fadeDoc = () =>
    mk({
      clips: { c0: { duration: 1, tracks: { "n.x": [{ t: 0, v: 0 }] } }, c1: { duration: 1, tracks: { "n.x": [{ t: 0, v: 100 }] } } },
      nodes: [rect()],
      bindings: [
        { target: "n.opacity", expr: 'mix("l", "a")', mode: "set" },
        { target: "n.rotation", expr: 'is("l", "b") * 10', mode: "set" },
      ],
      machine: {
        inputs: { go: { type: "trigger" as const } },
        layers: [
          {
            name: "l",
            initial: "a",
            states: { a: { clip: "c0" }, b: { clip: "c1" } },
            transitions: [{ from: "a", to: "b", when: "go", duration: 0.2, ease: "linear" }],
          },
        ],
      },
    });

  it("§6: mix() follows the crossfade weight", () => {
    const i = fadeDoc();
    step(i, 1);
    expect(num(i, "n.opacity")).toBeCloseTo(1, 3);
    i.fire("go");
    step(i, 1);
    // §5.1 step 3: the firing step is w = 0, so the from-state weight is 1.
    expect(num(i, "n.opacity")).toBeCloseTo(1, 6);
    step(i, 1);
    expect(num(i, "n.opacity")).toBeCloseTo(1 - 1 / 12, 3);
    step(i, 13);
    expect(num(i, "n.opacity")).toBeCloseTo(0, 3);
  });

  it("§6: is() is 1 for the destination state during a crossfade", () => {
    const i = fadeDoc();
    step(i, 1);
    expect(num(i, "n.rotation")).toBeCloseTo(0, 6);
    i.fire("go");
    step(i, 1);
    expect(num(i, "n.rotation")).toBeCloseTo(10, 6);
  });
});

describe("§6 wx/wy and look", () => {
  it("§6 F10: wx/wy read the previous step's world position", () => {
    const i = mk({
      nodes: [rect({ id: "a", x: 0 }), rect({ id: "b" })],
      bindings: [
        { target: "a.x", expr: "time * 60", mode: "set" },
        { target: "b.x", expr: 'wx("a")', mode: "set" },
      ],
      machine: oneState,
    });
    step(i, 5);
    expect(num(i, "a.x")).toBeCloseTo(5, 4);
    expect(num(i, "b.x")).toBeCloseTo(4, 4); // one step behind
  });

  it("§6 F14: lookX/lookY come from one vector, so they stay within maxOffset radially", () => {
    // Every point is far from the node's origin (0,0); a pointer exactly on the
    // origin has no direction, which the spec does not define.
    const points: [number, number][] = [
      [400, 300],
      [-200, 500],
      [200, 300],
      [0, 250],
    ];
    for (const [px, py] of points) {
      const i = mk({
        nodes: [rect({ id: "n", x: 0, y: 0 })],
        bindings: [
          { target: "n.x", expr: 'lookX("n", 10, 100)', mode: "set" },
          { target: "n.y", expr: 'lookY("n", 10, 100)', mode: "set" },
        ],
        machine: oneState,
      });
      i.pointerMove(px, py);
      step(i, 2);
      const dx = num(i, "n.x");
      const dy = num(i, "n.y");
      const r = Math.hypot(dx, dy);
      expect(r).toBeLessThanOrEqual(10.0001);
      expect(r).toBeGreaterThan(9.9); // beyond the falloff the length is maxOffset
    }
  });

  it("§6: inside the falloff the length shrinks with distance", () => {
    const i = mk({
      nodes: [rect({ id: "n", x: 0, y: 0 })],
      bindings: [
        { target: "n.x", expr: 'lookX("n", 10, 100)', mode: "set" },
        { target: "n.y", expr: 'lookY("n", 10, 100)', mode: "set" },
      ],
      machine: oneState,
    });
    i.pointerMove(50, 0); // distance 50 from the node's origin (0,0)
    step(i, 2);
    const r = Math.hypot(num(i, "n.x"), num(i, "n.y"));
    expect(r).toBeLessThan(10);
    expect(r).toBeGreaterThan(3);
  });
});

describe("§7 bindings", () => {
  it("§7 F10: bindings are sequential — two adds on one target accumulate", () => {
    const i = mk({
      nodes: [rect({ x: 0 })],
      bindings: [
        { target: "n.x", expr: "5" },
        { target: "n.x", expr: "7" },
      ],
      machine: oneState,
    });
    step(i, 1);
    expect(num(i, "n.x")).toBeCloseTo(12, 4);
  });

  it("§7: add is the default mode and a weight scales the contribution", () => {
    const i = mk({
      nodes: [rect({ x: 0 })],
      bindings: [{ target: "n.x", expr: "10", weight: "0.5" }],
      machine: oneState,
    });
    step(i, 1);
    expect(num(i, "n.x")).toBeCloseTo(5, 4);
  });

  it("§7: set lerps towards the result by weight", () => {
    const i = mk({
      nodes: [rect({ x: 0 })],
      bindings: [{ target: "n.x", expr: "100", mode: "set", weight: "0.5" }],
      machine: oneState,
    });
    step(i, 1);
    expect(num(i, "n.x")).toBeCloseTo(50, 4);
    step(i, 1);
    expect(num(i, "n.x")).toBeCloseTo(50, 4);
  });

  it("§7: mul multiplies by lerp(1, r, weight)", () => {
    const i = mk({
      nodes: [rect({ x: 0 })],
      clips: { c: { duration: 1, tracks: { "n.scaleX": [{ t: 0, v: 1 }] } } },
      bindings: [{ target: "n.scaleX", expr: "3", mode: "mul" }],
      machine: { layers: [{ name: "l", initial: "a", states: { a: { clip: "c" } } }] },
    });
    step(i, 1);
    expect(num(i, "n.scaleX")).toBeCloseTo(3, 4);
  });

  it("§7: clamp bounds the expression result", () => {
    const i = mk({
      nodes: [rect()],
      bindings: [{ target: "n.x", expr: "1000", mode: "set", clamp: [0, 50] }],
      machine: oneState,
    });
    step(i, 1);
    expect(num(i, "n.x")).toBeCloseTo(50, 4);
  });

  it("§7: bindings run after layers and see their output", () => {
    const i = mk({
      nodes: [rect({ x: 0 })],
      clips: { c: { duration: 1, tracks: { "n.x": [{ t: 0, v: 10 }] } } },
      bindings: [{ target: "n.x", expr: "5" }],
      machine: { layers: [{ name: "l", initial: "a", states: { a: { clip: "c" } } }] },
    });
    step(i, 1);
    expect(num(i, "n.x")).toBeCloseTo(15, 4);
  });
});

describe("§7 springs", () => {
  const spring = (expr: string, spec: Record<string, unknown>) =>
    mk({
      nodes: [rect({ x: 0 })],
      bindings: [{ target: "n.x", expr, mode: "set", spring: spec }],
      machine: oneState,
    });

  it("§7: a spring starts at rest on its first target value", () => {
    const i = spring("100", { smooth: 0.2 });
    step(i, 1);
    expect(num(i, "n.x")).toBeCloseTo(100, 3);
  });

  it("§7: {smooth:T} reaches about 63% of a step target after T seconds", () => {
    // Start at rest on 0, then step the target to 100 at t = 0.5 s.
    const k = mk({
      nodes: [rect({ x: 0 })],
      bindings: [{ target: "n.x", expr: "time < 0.5 ? 0 : 100", mode: "set", spring: { smooth: 0.2 } }],
      machine: oneState,
    });
    step(k, 30); // t = 0.5, target jumps to 100
    const atJump = num(k, "n.x");
    step(k, 12); // 0.2 s later
    const after = num(k, "n.x");
    expect(atJump).toBeLessThan(15); // still near 0 when the target moves
    expect(after).toBeGreaterThan(atJump + 45); // ~63% of the way to 100
    expect(after).toBeLessThanOrEqual(100.5); // critically damped: no overshoot
  });

  it("§7: a critically damped spring settles without oscillating", () => {
    const k = mk({
      nodes: [rect({ x: 0 })],
      bindings: [{ target: "n.x", expr: "50", mode: "set", spring: { stiffness: 100, damping: 20, mass: 1 } }],
      machine: oneState,
    });
    step(k, 1);
    const seen: number[] = [];
    for (let s = 0; s < 120; s++) {
      step(k, 1);
      seen.push(num(k, "n.x"));
    }
    expect(Math.max(...seen)).toBeLessThanOrEqual(50.5);
    expect(seen[seen.length - 1]!).toBeCloseTo(50, 1);
  });

  it("§7: an underdamped spring overshoots but stays bounded and settles", () => {
    const k = mk({
      nodes: [rect({ x: 0 })],
      bindings: [{ target: "n.x", expr: "time < 0.5 ? 0 : 50", mode: "set", spring: { stiffness: 400, damping: 8, mass: 1 } }],
      machine: oneState,
    });
    step(k, 30); // the target steps to 50 at t = 0.5 s
    const seen: number[] = [];
    for (let s = 0; s < 180; s++) {
      step(k, 1);
      seen.push(num(k, "n.x"));
    }
    const peak = Math.max(...seen);
    expect(peak).toBeGreaterThan(52); // it does overshoot
    expect(peak).toBeLessThan(100); // bounded
    expect(seen[seen.length - 1]!).toBeCloseTo(50, 0);
  });
});

describe("§7 stepping", () => {
  it("§7 F12: advance(0) re-evaluates without moving time, springs or emitters", () => {
    const i = mk({
      nodes: [rect({ x: 0 })],
      bindings: [{ target: "n.x", expr: "time * 100", mode: "set", spring: { smooth: 0.1 } }],
      machine: oneState,
    });
    step(i, 20);
    const before = num(i, "n.x");
    const list = JSON.stringify(i.displayList());
    const t = i.time;
    i.advance(0);
    i.advance(0);
    expect(i.time).toBe(t);
    expect(num(i, "n.x")).toBe(before);
    expect(JSON.stringify(i.displayList())).toBe(list);
  });

  it("§7: a large dt is clamped to 0.25 s", () => {
    const i = mk({
      clips: { c: { duration: 10, tracks: { "n.x": [{ t: 0, v: 0 }, { t: 10, v: 100, ease: "linear" }] } } },
      nodes: [rect()],
      machine: { layers: [{ name: "l", initial: "a", states: { a: { clip: "c" } } }] },
    });
    i.advance(100);
    expect(i.layer("l")!.time).toBeCloseTo(0.25, 3);
  });

  it("§7: leftover time carries across advance calls", () => {
    const i = mk({
      clips: { c: { duration: 10, tracks: { "n.x": [{ t: 0, v: 0 }, { t: 10, v: 100, ease: "linear" }] } } },
      nodes: [rect()],
      machine: { layers: [{ name: "l", initial: "a", states: { a: { clip: "c" } } }] },
    });
    for (let k = 0; k < 40; k++) i.advance(0.01); // 0.4 s total
    expect(i.layer("l")!.time).toBeCloseTo(0.4, 3);
  });
});
