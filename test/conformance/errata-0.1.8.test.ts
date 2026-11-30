/**
 * Conformance: SPEC 0.1.8 —
 * 1. Animated gradients (§3.1, §3.4, E120, E137):
 *    `fill.stops.<i>.color|offset`, `fill.x1|y1|x2|y2`, `fill.cx|cy|r|fx|fy` in tracks, poses, osc, bindings.
 * 2. Shortest-path rotation in crossfades (§5.2, L203):
 *    snapshot shifted by whole turns to within 180° of destination; keyframes stay numeric; L203 compares mod 360°.
 * 3. Smoothed number inputs (§5):
 *    `smooth: seconds` critically damped spring; expressions, blend states and bindings read smoothed value in lockstep;
 *    `getInput` returns the target.
 */
import { describe, it, expect, mk, step, num, rect, layer } from "./helpers.ts";
import { parse, lint } from "../../src/core/index.ts";
import type { DrawOp, ResolvedPaint } from "../../src/core/types.ts";

function firstPathFill(inst: ReturnType<typeof mk>): ResolvedPaint | undefined {
  const op = inst.displayList().ops.find((o): o is Extract<DrawOp, { op: "path" }> => o.op === "path");
  return op?.fill;
}

describe("§3.4 errata 0.1.8: animated gradients", () => {
  it("§3.4: animates linear gradient stop colors, stop offsets, and coordinates via tracks, poses, osc, and bindings", () => {
    const i = mk({
      nodes: [
        {
          id: "sky",
          type: "rect",
          cx: 50,
          cy: 50,
          width: 100,
          height: 100,
          fill: {
            type: "linear",
            x1: 0,
            y1: 0,
            x2: 0,
            y2: 100,
            stops: [
              { offset: 0, color: "#000000" },
              { offset: 1, color: "#ffffff" },
            ],
          },
        },
      ],
      poses: {
        dusk: {
          "sky.fill.stops.0.color": "#ff0000",
          "sky.fill.stops.1.offset": 0.6,
        },
      },
      clips: {
        shift: {
          duration: 1,
          loop: "once",
          tracks: {
            "sky.fill.stops.0.color": [
              { t: 0, v: "#000000" },
              { t: 1, v: "#ff0000", ease: "linear" },
            ],
            "sky.fill.stops.1.offset": [
              { t: 0, v: 1 },
              { t: 1, v: 0.5, ease: "linear" },
            ],
          },
          osc: {
            "sky.fill.x1": { wave: "sine", amp: 10, freq: 1, phase: 0.25 },
          },
        },
      },
      machine: {
        inputs: { h: { type: "number", default: 20 } },
        layers: [layer({ a: { clip: "shift" }, b: { pose: "dusk" } })],
      },
      bindings: [{ target: "sky.fill.y2", mode: "add", expr: "h" }],
    });

    // At t = 0: x1 = 0 + 10*sin(pi/2) = 10, y2 = 100 + 20 = 120, stop0 = black, stop1.offset = 1
    let f = firstPathFill(i);
    expect(f?.type).toBe("linear");
    if (f?.type === "linear") {
      expect(f.x1).toBeCloseTo(10, 4);
      expect(f.y2).toBeCloseTo(120, 4);
      expect(f.stops[0]!.color[0]).toBeCloseTo(0, 4);
      expect(f.stops[1]!.offset).toBeCloseTo(1, 4);
    }

    // Halfway through shift clip (t = 0.5): stop0 red = 0.5, stop1.offset = 0.75
    i.advance(0.25);
    i.advance(0.25);
    f = firstPathFill(i);
    expect(f?.type).toBe("linear");
    if (f?.type === "linear") {
      expect(f.stops[0]!.color[0]).toBeCloseTo(0.5, 4);
      expect(f.stops[1]!.offset).toBeCloseTo(0.75, 4);
      expect(f.y2).toBeCloseTo(120, 4);
    }

    // Switch to pose "dusk"
    i.forceState("l", "b");
    f = firstPathFill(i);
    expect(f?.type).toBe("linear");
    if (f?.type === "linear") {
      expect(f.stops[0]!.color[0]).toBeCloseTo(1, 4);
      expect(f.stops[1]!.offset).toBeCloseTo(0.6, 4);
    }
  });

  it("§3.4: animates radial gradient cx, cy, r, fx, fy and stop colors", () => {
    const i = mk({
      nodes: [
        {
          id: "glow",
          type: "ellipse",
          cx: 50,
          cy: 50,
          rx: 40,
          ry: 40,
          fill: {
            type: "radial",
            cx: 50,
            cy: 50,
            r: 20,
            stops: [
              { offset: 0, color: "#00ff00" },
              { offset: 1, color: "#0000ff" },
            ],
          },
        },
      ],
      machine: { inputs: { r: { type: "number", default: 35 } }, layers: [] },
      bindings: [
        { target: "glow.fill.r", mode: "set", expr: "r" },
        { target: "glow.fill.fx", mode: "add", expr: "10" },
        { target: "glow.fill.fy", mode: "add", expr: "-5" },
      ],
    });

    const f = firstPathFill(i);
    expect(f?.type).toBe("radial");
    if (f?.type === "radial") {
      expect(f.r).toBeCloseTo(35, 4);
      expect(f.fx).toBeCloseTo(60, 4);
      expect(f.fy).toBeCloseTo(45, 4);
    }
  });

  it("§3.4: rejects missing stop index or gradient part on solid/wrong-kind fill with E120, and cross-state paint mismatch with E137", () => {
    const baseLinear = {
      id: "g",
      type: "rect",
      cx: 50,
      cy: 50,
      width: 40,
      height: 40,
      fill: {
        type: "linear",
        x1: 0,
        y1: 0,
        x2: 40,
        y2: 40,
        stops: [
          { offset: 0, color: "#000" },
          { offset: 1, color: "#fff" },
        ],
      },
    };

    // Out-of-range stop index -> E120
    const badStop = parse({
      wisp: "0.1",
      name: "bad-stop",
      artboard: { width: 100, height: 100 },
      nodes: [baseLinear],
      poses: { p: { "g.fill.stops.2.color": "#f00" } },
    });
    expect(badStop.diagnostics.some((d) => d.code === "E120")).toBe(true);

    // Radial prop on linear gradient -> E120
    const wrongKind = parse({
      wisp: "0.1",
      name: "wrong-kind",
      artboard: { width: 100, height: 100 },
      nodes: [baseLinear],
      bindings: [{ target: "g.fill.r", expr: "10" }],
    });
    expect(wrongKind.diagnostics.some((d) => d.code === "E120")).toBe(true);

    // Gradient part on solid fill -> E120
    const onSolid = parse({
      wisp: "0.1",
      name: "on-solid",
      artboard: { width: 100, height: 100 },
      nodes: [rect({ id: "s" })],
      poses: { p: { "s.fill.stops.0.color": "#f00" } },
    });
    expect(onSolid.diagnostics.some((d) => d.code === "E120")).toBe(true);

    // Cross-state paint kind conflict across a transition -> E137
    const conflict = parse({
      wisp: "0.1",
      name: "paint-conflict",
      artboard: { width: 100, height: 100 },
      nodes: [baseLinear],
      poses: {
        solidPose: { "g.fill": "#ff0000" },
        gradPose: { "g.fill.stops.0.color": "#00ff00" },
      },
      machine: {
        inputs: { go: { type: "trigger" } },
        layers: [
          {
            name: "main",
            initial: "a",
            states: { a: { pose: "gradPose" }, b: { pose: "solidPose" } },
            transitions: [{ from: "a", to: "b", when: "go", duration: 0.2 }],
          },
        ],
      },
    });
    expect(conflict.diagnostics.some((d) => d.code === "E137")).toBe(true);
  });
});

describe("§5.2 errata 0.1.8: shortest-path rotation in crossfades", () => {
  it("§5.2: a one-shot 360° spin crossfading back to 0° rest does not unwind, while clip keyframes stay numeric", () => {
    const i = mk({
      nodes: [rect({ id: "r" })],
      clips: {
        spin: {
          duration: 0.5,
          loop: "once",
          tracks: {
            "r.rotation": [
              { t: 0, v: 0 },
              { t: 0.5, v: 360, ease: "linear" },
            ],
          },
        },
      },
      machine: {
        layers: [
          layer(
            { spin: { clip: "spin" }, rest: {} },
            { initial: "spin", transitions: [{ from: "spin", to: "rest", onDone: true, duration: 0.5, ease: "linear" }] },
          ),
        ],
      },
    });

    // Mid-clip (t = 0.25): keyframes inside a clip stay numeric -> 180°
    i.advance(0.25);
    expect(num(i, "r.rotation")).toBeCloseTo(180, 4);

    // End of clip (t = 0.5): fires spin -> rest with snapshot 360° shifted to 0°
    i.advance(0.25);
    expect(i.states().l).toBe("rest");

    // Mid-crossfade (t = 0.75): must stay at 0° (NOT unwind through 180°!)
    i.advance(0.25);
    expect(num(i, "r.rotation")).toBeCloseTo(0, 4);
  });

  it("§5.2: crossfade from 350° to 10° travels across 0° (shortest path) rather than backwards through 180°", () => {
    const i = mk({
      nodes: [rect({ id: "r" })],
      poses: {
        p350: { "r.rotation": 350 },
        p10: { "r.rotation": 10 },
      },
      machine: {
        inputs: { go: { type: "trigger" } },
        layers: [
          layer(
            { a: { pose: "p350" }, b: { pose: "p10" } },
            { transitions: [{ from: "a", to: "b", when: "go", duration: 0.5, ease: "linear" }] },
          ),
        ],
      },
    });

    i.fire("go");
    i.advance(0.05); // firing step (w = 0)
    i.advance(0.25); // w = 0.5 -> midpoint between -10° and 10° = 0°
    expect(num(i, "r.rotation")).toBeCloseTo(0, 4);
  });

  it("§11 L203: duration-0 transition between 360° and 0° does not warn L203", () => {
    const parsed = parse({
      wisp: "0.1",
      name: "l203-mod360",
      artboard: { width: 100, height: 100 },
      nodes: [rect({ id: "r" })],
      poses: { p360: { "r.rotation": 360 }, p0: { "r.rotation": 0 } },
      machine: {
        inputs: { go: { type: "trigger" } },
        layers: [
          {
            name: "main",
            initial: "a",
            states: { a: { pose: "p360" }, b: { pose: "p0" } },
            transitions: [{ from: "a", to: "b", when: "go", duration: 0 }],
          },
        ],
      },
    });
    expect(parsed.doc).toBeDefined();
    const diags = lint(parsed.doc!);
    expect(diags.some((d) => d.code === "L203")).toBe(false);
  });
});

describe("§5 errata 0.1.8: smoothed number inputs", () => {
  it("§5: smoothed input matches binding {smooth: T}, moves blend/bindings/expressions in lockstep, and getInput returns target", () => {
    const i = mk({
      nodes: [rect({ id: "a" }), rect({ id: "b" }), rect({ id: "c" })],
      clips: {
        low: { duration: 1, tracks: { "c.x": 0 } },
        high: { duration: 1, tracks: { "c.x": 100 } },
      },
      machine: {
        inputs: {
          raw: { type: "number", default: 0 },
          sm: { type: "number", default: 0, smooth: 0.2 },
        },
        layers: [
          layer({
            bl: {
              blend: {
                input: "sm",
                clips: [
                  { clip: "low", at: 0 },
                  { clip: "high", at: 100 },
                ],
              },
            },
          }, { initial: "bl" }),
        ],
      },
      bindings: [
        { target: "a.x", mode: "set", expr: "raw", spring: { smooth: 0.2 } },
        { target: "b.x", mode: "set", expr: "sm" },
      ],
    });

    i.setInput("raw", 100);
    i.setInput("sm", 100);

    // getInput returns the target immediately
    expect(i.getInput("sm")).toBe(100);

    // advance(0) must NOT step the smoothed input spring
    i.advance(0);
    expect(num(i, "b.x")).toBeCloseTo(0, 6);
    expect(num(i, "c.x")).toBeCloseTo(0, 6);

    // After 0.1s, smoothed input matches binding {smooth: 0.2} AND blend state moves in lockstep
    i.advance(0.1);
    const aX = num(i, "a.x");
    const bX = num(i, "b.x");
    const cX = num(i, "c.x");
    expect(bX).toBeGreaterThan(10);
    expect(bX).toBeLessThan(90);
    expect(bX).toBeCloseTo(aX, 9);
    expect(cX).toBeCloseTo(bX, 9);

    // After ~2s, settles near target 100
    step(i, 120);
    expect(num(i, "b.x")).toBeCloseTo(100, 3);
    expect(num(i, "c.x")).toBeCloseTo(100, 3);
  });

  it("§5: rejects non-positive smooth or smooth on a bool input", () => {
    const badZero = parse({
      wisp: "0.1",
      name: "bad-smooth-zero",
      artboard: { width: 100, height: 100 },
      nodes: [rect({ id: "r" })],
      machine: { inputs: { x: { type: "number", smooth: 0 } }, layers: [] },
    });
    expect(badZero.diagnostics.some((d) => d.code === "E103")).toBe(true);

    const badBool = parse({
      wisp: "0.1",
      name: "bad-smooth-bool",
      artboard: { width: 100, height: 100 },
      nodes: [rect({ id: "r" })],
      machine: { inputs: { b: { type: "bool", smooth: 0.1 } as unknown as { type: "bool" } }, layers: [] },
    });
    expect(badBool.diagnostics.some((d) => d.code === "E102")).toBe(true);
  });
});
