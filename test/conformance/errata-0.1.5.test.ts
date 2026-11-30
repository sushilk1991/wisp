/**
 * Conformance: SPEC 0.1.5 — stroke trim (`stroke.trimStart`, `trimEnd`,
 * `trimOffset`) and `stroke.dashOffset` (§3.1, §3.3, §8).
 */
import { describe, it, expect, mk, step, pathOps } from "./helpers.ts";
import type { PathSeg } from "../../src/core/types.ts";

function evalCubicPt(
  p0: [number, number],
  p1: [number, number],
  p2: [number, number],
  p3: [number, number],
  t: number,
): [number, number] {
  const mt = 1 - t;
  const a = mt * mt * mt;
  const b = 3 * mt * mt * t;
  const c = 3 * mt * t * t;
  const d = t * t * t;
  return [
    a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0],
    a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1],
  ];
}

/** Exact §3.3 16-step measuring polyline -> parameter t for fraction `frac` of a single cubic. */
function specCubicParamAtFraction(
  p0: [number, number],
  p1: [number, number],
  p2: [number, number],
  p3: [number, number],
  frac: number,
): number {
  const cum = [0];
  let prev = p0;
  for (let k = 1; k <= 16; k++) {
    const pt = k === 16 ? p3 : evalCubicPt(p0, p1, p2, p3, k / 16);
    cum.push(cum[k - 1]! + Math.hypot(pt[0] - prev[0], pt[1] - prev[1]));
    prev = pt;
  }
  const target = frac * cum[16]!;
  for (let k = 0; k < 16; k++) {
    if (target <= cum[k + 1]! || k === 15) {
      const segLen = cum[k + 1]! - cum[k]!;
      const f = segLen > 0 ? (target - cum[k]!) / segLen : 0;
      return (k + f) / 16;
    }
  }
  return 1;
}

describe("§3.3 / §8 stroke trim and dashOffset (errata 0.1.5)", () => {
  it("§3.3: untrimmed stroke omits strokeSegs", () => {
    const i = mk({
      nodes: [
        {
          id: "line",
          type: "path",
          d: "M 0 50 L 200 50",
          stroke: { color: "#111", width: 4 },
        },
      ],
    });
    const op = pathOps(i)[0]!;
    expect(op.stroke).toBeDefined();
    expect(op.strokeSegs).toBeUndefined();
  });

  it("§3.3: full span (trimEnd - trimStart >= 1) leaves stroke untouched and omits strokeSegs whatever trimOffset is", () => {
    const i = mk({
      nodes: [
        {
          id: "box",
          type: "rect",
          cx: 100,
          cy: 100,
          width: 80,
          height: 80,
          stroke: { color: "#111", width: 4, trimStart: 0, trimEnd: 1, trimOffset: 0.42 },
        },
        {
          id: "over",
          type: "path",
          d: "M 0 20 L 120 20",
          stroke: { color: "#111", width: 4, trimStart: -0.2, trimEnd: 1.1, trimOffset: 0.75 },
        },
      ],
    });
    const ops = pathOps(i);
    expect(ops).toHaveLength(2);
    expect(ops[0]!.stroke).toBeDefined();
    expect(ops[0]!.strokeSegs).toBeUndefined();
    expect(ops[1]!.stroke).toBeDefined();
    expect(ops[1]!.strokeSegs).toBeUndefined();
  });

  it("§3.3: straight line trimmed 0.25..0.75 yields exact endpoints", () => {
    const i = mk({
      nodes: [
        {
          id: "line",
          type: "path",
          d: "M 0 50 L 200 50",
          stroke: { color: "#111", width: 4, trimStart: 0.25, trimEnd: 0.75 },
        },
      ],
    });
    const op = pathOps(i)[0]!;
    expect(op.strokeSegs).toBeDefined();
    expect(op.strokeSegs).toHaveLength(2);
    expect(op.strokeSegs![0]).toEqual(["M", 50, 50]);
    expect(op.strokeSegs![1]).toEqual(["L", 150, 50]);
  });

  it("§3.3: closed rect with wrap-around trimOffset produces two pieces", () => {
    // 100×100 square centered at (100, 100): corners (50,50) -> (150,50) -> (150,150) -> (50,150) -> Z
    // Perimeter = 400 (each side is 0.25 of total length).
    // trimStart=0, trimEnd=0.3, trimOffset=0.85 => [0.85, 1.0] (bottom-left up to top-left) AND [0, 0.15] (top-left along top).
    const i = mk({
      nodes: [
        {
          id: "box",
          type: "rect",
          cx: 100,
          cy: 100,
          width: 100,
          height: 100,
          stroke: { color: "#111", width: 4, trimStart: 0, trimEnd: 0.3, trimOffset: 0.85 },
        },
      ],
    });
    const op = pathOps(i)[0]!;
    expect(op.strokeSegs).toBeDefined();
    const moves = op.strokeSegs!.filter((s) => s[0] === "M");
    expect(moves).toHaveLength(2);

    // Piece 1: [0.85, 1.0] on left edge (x=50, y: 110 -> 50)
    expect(op.strokeSegs![0]![0]).toBe("M");
    expect((op.strokeSegs![0] as ["M", number, number])[1]).toBeCloseTo(50, 6);
    expect((op.strokeSegs![0] as ["M", number, number])[2]).toBeCloseTo(110, 6);
    expect(op.strokeSegs![1]![0]).toBe("L");
    expect((op.strokeSegs![1] as ["L", number, number])[1]).toBeCloseTo(50, 6);
    expect((op.strokeSegs![1] as ["L", number, number])[2]).toBeCloseTo(50, 6);

    // Piece 2: [0, 0.15] on top edge (x: 50 -> 110, y=50)
    expect(op.strokeSegs![2]![0]).toBe("M");
    expect((op.strokeSegs![2] as ["M", number, number])[1]).toBeCloseTo(50, 6);
    expect((op.strokeSegs![2] as ["M", number, number])[2]).toBeCloseTo(50, 6);
    expect(op.strokeSegs![3]![0]).toBe("L");
    expect((op.strokeSegs![3] as ["L", number, number])[1]).toBeCloseTo(110, 6);
    expect((op.strokeSegs![3] as ["L", number, number])[2]).toBeCloseTo(50, 6);
  });

  it("§3.3: cubic De Casteljau split endpoint lies on the curve at the §3.3 parameter within 1e-9", () => {
    const p0: [number, number] = [20, 120];
    const p1: [number, number] = [60, 10];
    const p2: [number, number] = [160, 190];
    const p3: [number, number] = [220, 60];
    const fracStart = 0.2;
    const fracEnd = 0.7;

    const i = mk({
      nodes: [
        {
          id: "curve",
          type: "path",
          d: `M ${p0[0]} ${p0[1]} C ${p1[0]} ${p1[1]} ${p2[0]} ${p2[1]} ${p3[0]} ${p3[1]}`,
          stroke: { color: "#111", width: 4, trimStart: fracStart, trimEnd: fracEnd },
        },
      ],
    });
    const op = pathOps(i)[0]!;
    expect(op.strokeSegs).toBeDefined();
    expect(op.strokeSegs).toHaveLength(2);
    const mSeg = op.strokeSegs![0] as ["M", number, number];
    const cSeg = op.strokeSegs![1] as ["C", number, number, number, number, number, number];
    expect(mSeg[0]).toBe("M");
    expect(cSeg[0]).toBe("C");

    const tStart = specCubicParamAtFraction(p0, p1, p2, p3, fracStart);
    const tEnd = specCubicParamAtFraction(p0, p1, p2, p3, fracEnd);
    const expectedStart = evalCubicPt(p0, p1, p2, p3, tStart);
    const expectedEnd = evalCubicPt(p0, p1, p2, p3, tEnd);

    expect(Math.hypot(mSeg[1] - expectedStart[0], mSeg[2] - expectedStart[1])).toBeLessThan(1e-9);
    expect(Math.hypot(cSeg[5] - expectedEnd[0], cSeg[6] - expectedEnd[1])).toBeLessThan(1e-9);

    // Midpoint of the split cubic must match B((tStart + tEnd) / 2) within 1e-9 (true curve!)
    const splitMid = evalCubicPt(
      [mSeg[1], mSeg[2]],
      [cSeg[1], cSeg[2]],
      [cSeg[3], cSeg[4]],
      [cSeg[5], cSeg[6]],
      0.5,
    );
    const origMid = evalCubicPt(p0, p1, p2, p3, (tStart + tEnd) * 0.5);
    expect(Math.hypot(splitMid[0] - origMid[0], splitMid[1] - origMid[1])).toBeLessThan(1e-9);
  });

  it("§3.3: animated trimEnd in a clip draws on smoothly and omits strokeSegs at full 1.0", () => {
    const i = mk({
      nodes: [
        {
          id: "line",
          type: "path",
          d: "M 0 100 L 200 100",
          stroke: { color: "#111", width: 6, trimStart: 0, trimEnd: 0 },
        },
      ],
      clips: {
        drawOn: {
          duration: 1,
          loop: "once",
          tracks: {
            "line.stroke.trimEnd": [
              { t: 0, v: 0 },
              { t: 1, v: 1, ease: "linear" },
            ],
          },
        },
      },
      machine: {
        layers: [{ name: "l", initial: "go", states: { go: { clip: "drawOn" } } }],
      },
    });

    // At t = 0: trimEnd = 0 => nothing stroked (no op for stroke-only shape)
    expect(pathOps(i)).toHaveLength(0);

    // At t = 0.5: trimEnd = 0.5 => line goes from x=0 to x=100
    step(i, 30);
    const mid = pathOps(i)[0]!;
    expect(mid.strokeSegs).toBeDefined();
    expect((mid.strokeSegs![1] as ["L", number, number])[1]).toBeCloseTo(100, 3);

    // At t = 1.0: trimEnd = 1.0 => untrimmed, strokeSegs omitted
    step(i, 30);
    const end = pathOps(i)[0]!;
    expect(end.stroke).toBeDefined();
    expect(end.strokeSegs).toBeUndefined();
  });

  it("§3.3: a binding driving stroke.trimEnd from a number input tracks the input", () => {
    const i = mk({
      nodes: [
        {
          id: "bar",
          type: "path",
          d: "M 0 50 L 100 50",
          stroke: { color: "#22a", width: 8, trimEnd: 0 },
        },
      ],
      bindings: [{ target: "bar.stroke.trimEnd", expr: "progress", mode: "set" }],
      machine: {
        inputs: { progress: { type: "number", default: 0.4, min: 0, max: 1 } },
        layers: [{ name: "l", initial: "a", states: { a: {} } }],
      },
    });

    i.advance(0);
    const op1 = pathOps(i)[0]!;
    expect((op1.strokeSegs![1] as ["L", number, number])[1]).toBeCloseTo(40, 4);

    i.setInput("progress", 0.75);
    step(i, 1);
    const op2 = pathOps(i)[0]!;
    expect((op2.strokeSegs![1] as ["L", number, number])[1]).toBeCloseTo(75, 4);
  });

  it("§3.3: trimEnd - trimStart <= 0 emits no stroke while preserving fill", () => {
    const strokeOnly = mk({
      nodes: [
        {
          id: "s",
          type: "path",
          d: "M 0 0 L 100 0",
          stroke: { color: "#111", width: 4, trimStart: 0.4, trimEnd: 0.4 },
        },
      ],
    });
    expect(pathOps(strokeOnly)).toHaveLength(0);

    const fillAndStroke = mk({
      nodes: [
        {
          id: "both",
          type: "rect",
          cx: 50,
          cy: 50,
          width: 40,
          height: 40,
          fill: "#ff8800",
          stroke: { color: "#111", width: 4, trimStart: 0.6, trimEnd: 0.3 },
        },
      ],
    });
    const ops = pathOps(fillAndStroke);
    expect(ops).toHaveLength(1);
    expect(ops[0]!.fill).toBeDefined();
    expect(ops[0]!.stroke).toBeUndefined();
    expect(ops[0]!.strokeSegs).toBeUndefined();
  });

  it("§3.1 / §8: stroke.dashOffset resolves statically and animates cleanly", () => {
    const i = mk({
      nodes: [
        {
          id: "d",
          type: "path",
          d: "M 0 50 L 200 50",
          stroke: { color: "#111", width: 4, dash: [12, 8], dashOffset: 4 },
        },
      ],
      clips: {
        march: {
          duration: 1,
          loop: "loop",
          tracks: {
            "d.stroke.dashOffset": [
              { t: 0, v: 0 },
              { t: 1, v: 20, ease: "linear" },
            ],
          },
        },
      },
      machine: {
        layers: [{ name: "l", initial: "m", states: { m: { clip: "march" } } }],
      },
    });
    step(i, 30); // t = 0.5 => dashOffset = 10
    const op = pathOps(i)[0]!;
    expect(op.stroke?.dashOffset).toBeCloseTo(10, 3);
  });
});
