import { describe, expect, it } from "vitest";
import { createInstance, parse } from "../../src/core/index.ts";
import { parseRuntime } from "../../src/core/runtime-parse.ts";
import { collectCrossedClipEvents, type CompiledClip } from "../../src/core/compile.ts";

describe("independent review fixes (SPEC 0.1.7)", () => {
  it("#7: tiny positive dt (1e-20) preserves exponential-smoothed pointer velocity", () => {
    const res = parse({
      wisp: "0.1",
      name: "tiny-dt-vel",
      artboard: { width: 100, height: 100 },
      nodes: [{ id: "n", type: "rect", cx: 40, cy: 40, width: 20, height: 20, fill: "#000" }],
      bindings: [{ target: "n.x", mode: "set", expr: "pointer.vx" }],
    });
    expect(res.doc).toBeDefined();
    const inst = createInstance(res.doc!);
    inst.pointerMove(40, 40);
    inst.advance(1 / 60);
    inst.pointerMove(41, 40);
    inst.advance(1e-20);
    // alpha/dt = -expm1(-dt/0.1)/dt -> 10 for tiny dt, so 1 px move yields ~10 px/s
    expect(inst.value("n.x") as number).toBeCloseTo(10, 4);
  });

  it("§17: emitter stepping is O(1) for huge rates and clamps max to 2000", () => {
    const res = parse({
      wisp: "0.1",
      name: "emitter-budget",
      artboard: { width: 100, height: 100 },
      nodes: [
        {
          id: "e",
          type: "emitter",
          rate: 1e8,
          max: 5000,
          life: 2,
          particle: { type: "ellipse", rx: 2, ry: 2, fill: "#fff" },
        },
      ],
    });
    expect(res.doc).toBeDefined();
    const inst = createInstance(res.doc!);
    const t0 = performance.now();
    inst.advance(1 / 60);
    const elapsed = performance.now() - t0;
    expect(elapsed).toBeLessThan(200);
    const ops = inst.displayList().ops.filter((o) => o.op === "path");
    expect(ops.length).toBe(2000);
  });

  it("§17: collectCrossedClipEvents is O(#events) even across 1e6 elapsed periods", () => {
    const loopClip: CompiledClip = {
      name: "fast",
      duration: 0.001,
      loop: "loop",
      tracks: new Map(),
      osc: new Map(),
      oscEnvIn: 0,
      oscEnvOut: 0,
      drivenProps: new Set(),
      events: [
        { t: 0.0002, name: "a" },
        { t: 0.0007, name: "b" },
      ],
    };
    const t0 = performance.now();
    const fired = collectCrossedClipEvents(loopClip, 0, 1000); // 1,000,000 periods
    expect(performance.now() - t0).toBeLessThan(50);
    expect(fired.map((e) => e.name)).toEqual(["a", "b"]);

    const ppClip: CompiledClip = { ...loopClip, loop: "pingpong" };
    const t1 = performance.now();
    const ppFired = collectCrossedClipEvents(ppClip, 0, 1000);
    expect(performance.now() - t1).toBeLessThan(50);
    expect(ppFired.map((e) => e.name)).toEqual(["a", "b"]);
  });

  it("§17: slim runtime parser enforces positive dimensions, magnitude bounds, and E170/E150 limits", () => {
    const negRx = parseRuntime({
      wisp: "0.1",
      name: "bad",
      artboard: { width: 100, height: 100 },
      nodes: [{ id: "e", type: "ellipse", rx: -5, ry: 10 }],
    });
    expect(negRx.diagnostics.some((d) => d.code === "E103")).toBe(true);

    const hugeNum = parseRuntime({
      wisp: "0.1",
      name: "huge",
      artboard: { width: 1e12, height: 100 },
      nodes: [],
    });
    expect(hugeNum.diagnostics.some((d) => d.code === "E103")).toBe(true);

    let deep: Record<string, unknown> = { id: "leaf", type: "rect", width: 10, height: 10 };
    for (let i = 0; i < 66; i++) {
      deep = { id: `g${i}`, type: "group", children: [deep] };
    }
    const tooDeep = parseRuntime({
      wisp: "0.1",
      name: "deep",
      artboard: { width: 100, height: 100 },
      nodes: [deep],
    });
    expect(tooDeep.diagnostics.some((d) => d.code === "E170")).toBe(true);

    const deepExpr = "(".repeat(70) + "1" + ")".repeat(70);
    const badExpr = parseRuntime({
      wisp: "0.1",
      name: "deep-expr",
      artboard: { width: 100, height: 100 },
      nodes: [{ id: "n", type: "rect", width: 10, height: 10 }],
      bindings: [{ target: "n.x", expr: deepExpr }],
    });
    expect(badExpr.diagnostics.some((d) => d.code === "E150")).toBe(true);
  });
});
