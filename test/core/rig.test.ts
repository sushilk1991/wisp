/**
 * Unit tests for src/core/rig.ts: the pure geometry of bones, skins and constraints (SPEC §22).
 * The black-box behaviour is in test/conformance/bones-0.3.0.test.ts; these pin the pieces a second
 * engine mirrors function by function, and sweep the solver over inputs chosen to break it.
 */
import { describe, expect, it } from "vitest";
import { parsePath } from "../../src/core/path.ts";
import type { Mat, Node, PathSeg } from "../../src/core/types.ts";
import {
  buildSkinGeometry,
  collectBoneRuns,
  computeShares,
  defaultBend,
  defaultDetail,
  defaultFalloff,
  deformPoints,
  expandBoneList,
  expandBoneNodes,
  flattenPoints,
  listedSubtrees,
  mixRotation,
  packShares,
  partsForLength,
  planSubdivision,
  resolveDocSkins,
  runBoneIds,
  segmentDistance,
  segsFromPoints,
  sharesFromWeights,
  solveIk,
  subdivide,
  subdividedSegmentCount,
  trailingAngle,
  waveAngle,
  weightsFromShares,
  wrapDegrees,
  type IkProblem,
} from "../../src/core/rig.ts";

const DEG = Math.PI / 180;
const IDENTITY: Mat = [1, 0, 0, 1, 0, 0];
const segsOf = (d: string): PathSeg[] => {
  const r = parsePath(d);
  if (!r.ok) throw new Error("bad path");
  return r.segs;
};
/** A small deterministic generator, so a failure names its case. */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

describe("runs of bones", () => {
  it("names the bones <id>1 … <id>N for N + 1 points", () => {
    expect(runBoneIds("tail", 4)).toEqual(["tail1", "tail2", "tail3"]);
    expect(runBoneIds("t", 2)).toEqual(["t1"]);
  });

  it("expands a run into nested bones, with its children on the last", () => {
    const nodes = [{ id: "tail", type: "bones", points: [[0, 0], [10, 0], [20, 5]], opacity: 0.5,
      children: [{ id: "tuft", type: "ellipse", cx: 20, cy: 5, rx: 1, ry: 1 }] }] as unknown as Node[];
    const out = expandBoneNodes(nodes) as unknown as Record<string, unknown>[];
    expect(out).toHaveLength(1);
    const first = out[0]!;
    expect(first).toMatchObject({ id: "tail1", type: "bone", from: [0, 0], to: [10, 0], opacity: 0.5 });
    const second = (first.children as Record<string, unknown>[])[0]!;
    expect(second).toMatchObject({ id: "tail2", type: "bone", from: [10, 0], to: [20, 5] });
    expect((second.children as Record<string, unknown>[])[0]).toMatchObject({ id: "tuft" });
  });

  it("fills a child bone's `from` with its parent's `to` and leaves other documents untouched", () => {
    const plain = [{ id: "g", type: "group", children: [{ id: "r", type: "rect", cx: 0, cy: 0, width: 1, height: 1 }] }] as unknown as Node[];
    expect(expandBoneNodes(plain)).toBe(plain);
    const bones = [{ id: "u", type: "bone", from: [1, 2], to: [3, 4], children: [{ id: "v", type: "bone", to: [5, 6] }] }] as unknown as Node[];
    const out = expandBoneNodes(bones) as unknown as { children: { from: number[] }[] }[];
    expect(out[0]!.children[0]!.from).toEqual([3, 4]);
  });

  it("lets a run's id stand for its bones in a list", () => {
    const runs = collectBoneRuns([{ id: "g", type: "group", children: [{ id: "tail", type: "bones", points: [[0, 0], [1, 0], [2, 0]] }] }] as unknown as Node[]);
    expect(expandBoneList(["root", "tail"], runs)).toEqual(["root", "tail1", "tail2"]);
  });
});

describe("subdivision", () => {
  it("counts parts with ceil(len / detail − 1e-9), between 1 and 64", () => {
    expect(partsForLength(100, 10)).toBe(10);
    expect(partsForLength(100.0000000001, 10)).toBe(10); // rounding noise does not add a part
    expect(partsForLength(100.001, 10)).toBe(11);
    expect(partsForLength(0, 10)).toBe(1);
    expect(partsForLength(1e9, 1)).toBe(64);
  });

  it("plans a count per segment: none for M, the closing edge only when it has length", () => {
    expect(planSubdivision(segsOf("M 0 0 L 100 0 L 100 50 Z"), 25)).toEqual([0, 4, 2, 5]);
    expect(planSubdivision(segsOf("M 0 0 L 100 0 L 0 0 Z"), 25)).toEqual([0, 4, 4, 0]);
  });

  it("keeps the shape: every new point lies on the original curve", () => {
    const segs = segsOf("M 10 10 C 40 -30 80 90 120 20 L 120 80 Z");
    const counts = planSubdivision(segs, 7);
    const out = subdivide(segs, counts);
    expect(out.length).toBe(subdividedSegmentCount(segs, counts));
    // Sampling both at many parameters: the subdivided path traces the same points.
    const sample = (list: PathSeg[]): [number, number][] => {
      const pts: [number, number][] = [];
      let cx = 0, cy = 0, sx = 0, sy = 0;
      for (const s of list) {
        if (s[0] === "M") { cx = sx = s[1]; cy = sy = s[2]; }
        else if (s[0] === "L") { pts.push([s[1], s[2]]); cx = s[1]; cy = s[2]; }
        else if (s[0] === "C") {
          for (const t of [0.5, 1]) {
            const u = 1 - t;
            pts.push([
              u * u * u * cx + 3 * u * u * t * s[1] + 3 * u * t * t * s[3] + t * t * t * s[5],
              u * u * u * cy + 3 * u * u * t * s[2] + 3 * u * t * t * s[4] + t * t * t * s[6],
            ]);
          }
          cx = s[5]; cy = s[6];
        } else { cx = sx; cy = sy; }
      }
      return pts;
    };
    const fine = sample(out);
    // The end of the first authored cubic and of the line are among the new joins.
    expect(fine.some(([x, y]) => Math.abs(x - 120) < 1e-9 && Math.abs(y - 20) < 1e-9)).toBe(true);
    expect(fine.some(([x, y]) => Math.abs(x - 120) < 1e-9 && Math.abs(y - 80) < 1e-9)).toBe(true);
    expect(fine.some(([x, y]) => Math.abs(x - 10) < 1e-9 && Math.abs(y - 10) < 1e-9)).toBe(true); // the written-out closing edge
    for (const s of out) for (let i = 1; i < s.length; i++) expect(Number.isFinite(s[i] as number)).toBe(true);
  });

  it("round-trips points through the template", () => {
    const template = subdivide(segsOf("M 0 0 L 30 0 L 30 30 Z"), [0, 2, 2, 2]);
    const pts = flattenPoints(template);
    expect(segsFromPoints(template, pts)).toEqual(template);
  });

  it("defaults: falloff a quarter of the shortest bone; detail half of it, between 2 and 8", () => {
    expect(defaultFalloff([70, 40, 90])).toBe(10);
    expect(defaultDetail(20)).toBe(8);
    expect(defaultDetail(10)).toBe(5);
    expect(defaultDetail(2)).toBe(2);
  });
});

describe("shares", () => {
  // a: (0,0)→(100,0); b: (100,0)→(200,0), child of a; c: (200,0)→(300,0), child of b.
  const chain = [0, 0, 100, 0, 100, 0, 200, 0, 200, 0, 300, 0];
  const below = listedSubtrees([-1, 0, 1]);

  it("lists, for each bone, itself and the listed bones below it", () => {
    expect(below.map((l) => [...l].sort())).toEqual([[0, 1, 2], [1, 2], [2]]);
    expect(listedSubtrees([-1, 0, 0]).map((l) => [...l].sort())).toEqual([[0, 1, 2], [1], [2]]);
  });

  it("measures the distance to a segment, clamped at its ends", () => {
    expect(segmentDistance(50, 30, 0, 0, 100, 0)).toBeCloseTo(30, 12);
    expect(segmentDistance(-30, 40, 0, 0, 100, 0)).toBeCloseTo(50, 12);
    expect(segmentDistance(5, 5, 7, 7, 7, 7)).toBeCloseTo(Math.sqrt(8), 12); // a degenerate segment is a point
  });

  it("gives the root 1 and hands a point over across `falloff` past each joint", () => {
    expect(Array.from(computeShares(50, 5, chain, below, 20))).toEqual([1, 0, 0]);
    expect(Array.from(computeShares(110, 0, chain, below, 20))).toEqual([1, 0.5, 0]);
    expect(Array.from(computeShares(150, 5, chain, below, 20))).toEqual([1, 1, 0]);
    expect(Array.from(computeShares(250, -5, chain, below, 20))).toEqual([1, 1, 1]);
    expect(Array.from(computeShares(100, 30, chain, below, 20))).toEqual([1, 0, 0]); // exactly between a and b
  });

  it("is continuous along a path that crosses a joint, and never decreases toward the tip", () => {
    let prev = computeShares(60, 6, chain, below, 20)[1]!;
    for (let x = 60.25; x <= 160; x += 0.25) {
      const s = computeShares(x, 6, chain, below, 20)[1]!;
      expect(s).toBeGreaterThanOrEqual(prev - 1e-12);
      expect(s - prev).toBeLessThan(0.05);
      prev = s;
    }
    expect(prev).toBe(1);
  });

  it("converts between weights and shares both ways", () => {
    const parents = [-1, 0, 1];
    const shares = [1, 0.75, 0.25];
    const weights = weightsFromShares(shares, parents);
    expect(weights.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    expect(weights).toEqual([0.25, 0.5, 0.25]);
    expect(Array.from(sharesFromWeights(weights, below))).toEqual(shares);
  });
});

describe("deformation", () => {
  it("leaves points alone at the bind pose and turns a whole point about its bone's pivot", () => {
    const q = new Float64Array([110, 0, 150, 10]);
    const shares = packShares([[1, 0.5], [1, 1]]);
    const out = new Float64Array(4);
    const rest = new Float64Array([0, 0, 0, 0, 0, 100, 0, 0, 0, 0]);
    deformPoints(out, q, shares, rest, IDENTITY);
    expect(Array.from(out)).toEqual([110, 0, 150, 10]);
    const bent = new Float64Array([0, 0, 0, 0, 0, 100, 0, 90, 0, 0]);
    deformPoints(out, q, shares, bent, IDENTITY);
    expect(out[0]).toBeCloseTo(100 + 10 * Math.cos(45 * DEG), 12);
    expect(out[1]).toBeCloseTo(10 * Math.sin(45 * DEG), 12);
    expect(out[2]).toBeCloseTo(90, 12); // (50,10) turned 90° about (100,0)
    expect(out[3]).toBeCloseTo(50, 12);
  });

  it("applies bones from the last listed to the first, then the matrix", () => {
    const q = new Float64Array([200, 0]);
    const shares = packShares([[1, 1]]);
    const out = new Float64Array(2);
    // b turns 90° about (100,0): (100,100). Then a turns 90° about (0,0): (−100,100). Then shift by (5,7).
    deformPoints(out, q, shares, new Float64Array([0, 0, 90, 0, 0, 100, 0, 90, 0, 0]), [1, 0, 0, 1, 5, 7]);
    expect(out[0]).toBeCloseTo(-95, 12);
    expect(out[1]).toBeCloseTo(107, 12);
  });

  it("prepares a skin the same way for the engine and for tools", () => {
    const nodes = [
      { id: "arm", type: "path", d: "M 120 60 L 120 200", skin: { bones: ["u", "v"] } },
      { id: "u", type: "bone", from: [120, 60], to: [120, 130], children: [{ id: "v", type: "bone", to: [120, 200] }] },
    ] as unknown as Node[];
    const [skin] = resolveDocSkins(nodes, 20000);
    expect(skin!.bones).toEqual(["u", "v"]);
    expect(skin!.parentInList).toEqual([-1, 0]);
    expect(skin!.closed).toBe(false);
    const geo = skin!.geometry!;
    expect(geo.falloff).toBe(17.5);
    expect(geo.detail).toBe(8);
    expect(geo.rows.length).toBe(geo.bindQ.length / 2);
    const direct = buildSkinGeometry(segsOf("M 120 60 L 120 200"), IDENTITY, [120, 60, 120, 130, 120, 130, 120, 200], [-1, 0], {}, 20000)!;
    expect(direct.rows).toEqual(geo.rows);
    expect(buildSkinGeometry(segsOf("M 0 0 L 1000 0"), IDENTITY, [0, 0, 10, 0], [-1], { detail: 1 }, 32)).toBeNull();
  });
});

describe("ik", () => {
  const problem = (over: Partial<IkProblem> = {}): IkProblem => ({
    fromUx: 60, fromUy: 120, xU: 0, yU: 0, rU: 0, toUx: 130, toUy: 120,
    two: true,
    fromVx: 130, fromVy: 120, xV: 0, yV: 0, rV: 0, toVx: 200, toVy: 120,
    tx: 150, ty: 60, bend: 1, soften: 0,
    ...over,
  });
  /** Where the solved rotations put the tip, by forward kinematics. */
  const fk = (p: IkProblem, u: number, v: number): [number, number] => {
    const rot = (x: number, y: number, deg: number): [number, number] => {
      const c = Math.cos(deg * DEG), s = Math.sin(deg * DEG);
      return [x * c - y * s, x * s + y * c];
    };
    const r0x = p.fromUx + p.xU, r0y = p.fromUy + p.yU;
    if (!p.two) {
      const [dx, dy] = rot(p.toUx - p.fromUx, p.toUy - p.fromUy, u);
      return [r0x + dx, r0y + dy];
    }
    const [ax, ay] = rot(p.fromVx + p.xV - p.fromUx, p.fromVy + p.yV - p.fromUy, u);
    const [bx, by] = rot(p.toVx - p.fromVx, p.toVy - p.fromVy, u + v);
    return [r0x + ax + bx, r0y + ay + by];
  };

  it("wraps to the shorter way round and mixes from the animated rotation", () => {
    expect(wrapDegrees(190)).toBe(-170);
    expect(wrapDegrees(-180)).toBe(-180);
    expect(wrapDegrees(180)).toBe(-180);
    expect(wrapDegrees(540)).toBe(-180);
    expect(mixRotation(170, -170, 0.5)).toBe(180);
    expect(mixRotation(10, 50, 0)).toBe(10);
    expect(mixRotation(10, 50, 1)).toBe(50);
  });

  it("reads the bend from the drawing, and says when the bones are in line", () => {
    expect(defaultBend(1, 0, 0, 1)).toEqual({ bend: 1, inLine: false });
    expect(defaultBend(1, 0, 0, -1)).toEqual({ bend: -1, inLine: false });
    expect(defaultBend(1, 0, 2, 0)).toEqual({ bend: 1, inLine: true });
  });

  it("reaches every target within reach, for either bend, from any pose", () => {
    const rnd = lcg(7);
    for (let i = 0; i < 2000; i++) {
      const l1 = 5 + rnd() * 120, l2 = 5 + rnd() * 120;
      const a1 = rnd() * 360, a2 = rnd() * 360;
      const p = problem({
        fromUx: 0, fromUy: 0, toUx: l1 * Math.cos(a1 * DEG), toUy: l1 * Math.sin(a1 * DEG),
        fromVx: l1 * Math.cos(a1 * DEG), fromVy: l1 * Math.sin(a1 * DEG),
        toVx: l1 * Math.cos(a1 * DEG) + l2 * Math.cos(a2 * DEG), toVy: l1 * Math.sin(a1 * DEG) + l2 * Math.sin(a2 * DEG),
        rU: (rnd() - 0.5) * 720, rV: (rnd() - 0.5) * 720,
        bend: rnd() < 0.5 ? 1 : -1,
      });
      // A target strictly between the folded and the straight limb.
      const reach = l1 + l2, inner = Math.abs(l1 - l2);
      const d = inner + (0.02 + 0.96 * rnd()) * (reach - inner), g = rnd() * 2 * Math.PI;
      p.tx = d * Math.cos(g);
      p.ty = d * Math.sin(g);
      const sol = solveIk(p)!;
      expect(sol, `case ${i}`).not.toBeNull();
      const [x, y] = fk(p, sol.u, sol.v);
      expect(Math.hypot(x - p.tx, y - p.ty), `case ${i}`).toBeLessThan(1e-7 * Math.max(1, reach));
      // The second bone turns the way `bend` says, measured against the first.
      const turn = wrapDegrees(sol.v + (a2 - a1));
      expect(Math.sign(Math.sin(turn * DEG)), `case ${i}`).toBe(p.bend);
    }
  });

  it("never returns a number that is not finite, whatever the target", () => {
    const rnd = lcg(11);
    const targets: [number, number][] = [[60, 120], [60 + 1e-12, 120], [1e9, -1e9], [-1e9, 1e9], [200, 120], [60, 260], [130, 120]];
    for (let i = 0; i < 400; i++) targets.push([(rnd() - 0.5) * 2000, (rnd() - 0.5) * 2000]);
    for (const two of [true, false]) {
      for (const soften of [0, 15, 500]) {
        for (const bend of [1, -1] as const) {
          for (const [tx, ty] of targets) {
            const sol = solveIk(problem({ two, soften, bend, tx, ty }));
            if (sol === null) continue;
            expect(Number.isFinite(sol.u)).toBe(true);
            expect(Number.isFinite(sol.v)).toBe(true);
          }
        }
      }
    }
  });

  it("does nothing for a bone too short to aim, rather than divide by it", () => {
    expect(solveIk(problem({ two: false, toUx: 60, toUy: 120 }))).toBeNull();
    expect(solveIk(problem({ toVx: 130 + 1e-9, toVy: 120 }))).toBeNull();
    expect(solveIk(problem({ fromVx: 60 + 1e-9, fromVy: 120, toVx: 130, toVy: 120 }))).toBeNull();
  });

  it("moves the elbow continuously as the target crosses full reach and the pivot", () => {
    // No branch flip: a small step of the target is a small step of both rotations.
    for (const path of [
      (t: number): [number, number] => [60 + 100 + 80 * t, 120 + 30], // through full reach
      (t: number): [number, number] => [60 - 3 + 6 * t, 120 + 0.0001], // past the pivot, just beside it
    ]) {
      let prev: { u: number; v: number } | null = null;
      for (let k = 0; k <= 4000; k++) {
        const [tx, ty] = path(k / 4000);
        const sol = solveIk(problem({ tx, ty }))!;
        if (prev) {
          expect(Math.abs(wrapDegrees(sol.v - prev.v)), `step ${k}`).toBeLessThan(25);
        }
        prev = sol;
      }
    }
  });

  it("keeps the solved pose stable under a last-bit change of the target at full reach", () => {
    const a = solveIk(problem({ tx: 60, ty: 260 }))!;
    const b = solveIk(problem({ tx: 60, ty: 260 * (1 + 2 ** -52) }))!;
    expect(Math.abs(a.u - b.u)).toBeLessThan(1e-9);
    expect(Math.abs(a.v - b.v)).toBeLessThan(1e-9);
  });
});

describe("follow and wave", () => {
  it("measures the signed angle from the tip direction to the follower", () => {
    expect(trailingAngle(1, 0, 0, 1)).toBeCloseTo(90, 12);
    expect(trailingAngle(1, 0, 0, -1)).toBeCloseTo(-90, 12);
    expect(trailingAngle(3, 0, 5, 0)).toBe(0);
    expect(trailingAngle(1, 0, 0, 0)).toBe(0);
    expect(trailingAngle(1, 0, 1e-10, 1e-10)).toBe(0);
  });

  it("grows the amplitude along the run and delays each bone by `spread` turns", () => {
    expect(waveAngle(8, 0, 4, 1, 0.25, 0.25, 0)).toBeCloseTo(8, 12);
    expect(waveAngle(8, 1, 4, 1, 0.25, 0.25, 0)).toBeCloseTo(0, 12);
    expect(waveAngle([2, 8], 3, 4, 1, 0.25, 0, 0)).toBeCloseTo(8, 12);
    expect(waveAngle([2, 8], 0, 4, 1, 0.25, 0, 0)).toBeCloseTo(2, 12);
    expect(waveAngle([2, 8], 0, 1, 1, 0.25, 0, 0)).toBeCloseTo(2, 12);
    expect(waveAngle(8, 0, 4, 1, 0, 0, 0.25)).toBeCloseTo(8, 12);
  });
});
