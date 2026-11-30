/**
 * Regression tests for defects found by the differential and crash fuzzers.
 */
import { describe, expect, it } from "vitest";
import { createInstance, parse } from "../../src/core/index.ts";
import { parseRuntime } from "../../src/core/runtime-parse.ts";
import { trimPathSegs } from "../../src/core/trim.ts";
import type { PathSeg } from "../../src/core/types.ts";

describe("fuzz regressions — crash & differential findings", () => {
  it("parseRuntime and parse never throw when a node has an invalid or missing type", () => {
    for (const badType of [null, undefined, 42, "bogus", "__proto__", "toString"]) {
      const malformed = {
        wisp: "0.1",
        name: "bad-node-type",
        artboard: { width: 100, height: 100 },
        nodes: [{ id: "n0", type: badType }],
        clips: { c0: { duration: 1, tracks: { "n0.x": [{ t: 0, v: 1 }] } } },
        bindings: [{ target: "n0.width", expr: "1" }],
      };
      expect(() => parse(malformed)).not.toThrow();
      expect(() => parseRuntime(malformed)).not.toThrow();
      expect(parse(malformed).doc).toBeUndefined();
    }
  });

  it("§4: blend state with once clips never triggers an onDone transition (seed 72)", () => {
    const parsed = parse({
      wisp: "0.1",
      name: "blend-not-done",
      artboard: { width: 100, height: 100 },
      nodes: [{ id: "r", type: "rect", cx: 50, cy: 50, width: 20, height: 20, fill: "#fff" }],
      clips: {
        c0: { duration: 0.4, loop: "once", tracks: {} },
        c1: { duration: 0.4, loop: "once", tracks: {} },
      },
      machine: {
        inputs: { w: { type: "number", default: 0.5, min: 0, max: 1 } },
        layers: [
          {
            name: "L",
            initial: "s0",
            states: {
              s0: { clip: "c0" },
              s1: {
                blend: {
                  input: "w",
                  clips: [
                    { clip: "c0", at: 0 },
                    { clip: "c1", at: 1 },
                  ],
                },
              },
              s2: { clip: "c1" },
            },
            transitions: [
              { from: "*", to: "s2", onDone: true, duration: 0 },
            ],
          },
        ],
      },
    });
    expect(parsed.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const inst = createInstance(parsed.doc!);
    inst.forceState("L", "s1");
    for (let i = 0; i < 60; i++) inst.advance(1 / 60); // 1.0s > 0.4s clip durations
    // Blend state has no single clip, so state.done is always false (SPEC §4)
    expect(inst.states().L).toBe("s1");
  });

  it("§3.3: trimming across a zero-length edge in a pill/capsule rect does not split the subpath (seed 55)", () => {
    // Capsule rounded rect (radius = height/2) produces zero-length vertical L segments
    const capsule: PathSeg[] = [
      ["M", 10, 0],
      ["L", 40, 0],
      ["C", 45.52, 0, 50, 4.48, 50, 10],
      ["L", 50, 10], // zero-length vertical edge
      ["C", 50, 15.52, 45.52, 20, 40, 20],
      ["L", 10, 20],
      ["C", 4.48, 20, 0, 15.52, 0, 10],
      ["L", 0, 10], // zero-length vertical edge
      ["C", 0, 4.48, 4.48, 0, 10, 0],
      ["Z"],
    ];
    const res = trimPathSegs(capsule, 0.1, 0.85, 0);
    expect(res.kind).toBe("trimmed");
    if (res.kind === "trimmed") {
      // Single continuous trimmed stroke must contain exactly one M command
      const moves = res.segs.filter((s) => s[0] === "M");
      expect(moves.length).toBe(1);
    }
  });

  it("§3.3: trimming an ellipse starting exactly at a quadrant seam (0.25) emits no zero-length cubic (seed 69)", () => {
    const parsed = parse({
      wisp: "0.1",
      name: "ellipse-seam-trim",
      artboard: { width: 400, height: 200 },
      nodes: [
        {
          id: "e",
          type: "ellipse",
          cx: 264.85,
          cy: -6.847566432337123,
          rx: 5.9632,
          ry: 24.69,
          stroke: { color: "#aeec39", width: 2, trimStart: 0.25, trimEnd: 0.77 },
        },
      ],
    });
    expect(parsed.doc).toBeDefined();
    const inst = createInstance(parsed.doc!);
    const op = inst.displayList().ops[0];
    expect(op?.op).toBe("path");
    if (op?.op === "path") {
      expect(op.strokeSegs).toBeDefined();
      // Should start directly on quadrant 1 without a degenerate zero-length C at the seam
      expect(op.strokeSegs!.length).toBe(4);
      const firstC = op.strokeSegs![1];
      expect(firstC?.[0]).toBe("C");
      if (firstC?.[0] === "C") {
        // Endpoints must not coincide with the M start point
        const m = op.strokeSegs![0] as ["M", number, number];
        expect(Math.hypot(firstC[5] - m[1], firstC[6] - m[2])).toBeGreaterThan(1);
      }
    }
  });
});
