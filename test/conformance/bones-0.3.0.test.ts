/**
 * Conformance: SPEC §22 — Bones, skins and constraints (0.3.0).
 *
 * Written strictly from docs/SPEC.md §22 (and the rows it adds to §11, §12 and §17) using only the
 * black-box public API:
 * - §22.1 bones: the local matrix, `from` defaulting to the parent's `to`, the bind pose, riders,
 *   `tipX`/`tipY`, runs (`bones`), `E201`, no scale
 * - §22.2 skins: subdivision counts and defaults, shares at a hand-over, rigid points, explicit
 *   weights, the path's own transform, a morphing `d`, bounds and hit testing, `E200`–`E204`
 * - §22.3 constraints: the `ik` solve (reach, bend, out of reach, target on the pivot, one bone,
 *   `mix` and the shorter way round, target nodes, springs, `soften`), `follow`, `wave`, `E205`–`E207`
 * - §22.4 order, construction, rest and `awake()`, components
 * - §11 lints `L219`–`L224` and the bone case of `L205`; §17 limits
 *
 * Every number expected here is computed from the formulas in the spec, not read from an engine.
 */
import { describe as describeAny, it, expect, mk, expectCode, diags, step, num, pathOp, layer } from "./helpers.ts";
import { parse, lint } from "../../src/core/index.ts";
import type { WispInstance, PathOp } from "./helpers.ts";

// The second engine learns §22 in its own milestone; until then this suite runs on the TypeScript engine only.
const describe = process.env.WISP_ENGINE === "wasm" ? describeAny.skip : describeAny;

const DEG = Math.PI / 180;

/** The points of a path op in artboard coordinates, in order (M and L: one point; C: three). */
function worldPoints(op: PathOp): [number, number][] {
  const [a, b, c, d, e, f] = op.transform;
  const out: [number, number][] = [];
  for (const s of op.segs as unknown as (string | number)[][]) {
    for (let i = 1; i + 1 < s.length; i += 2) {
      const x = s[i] as number, y = s[i + 1] as number;
      out.push([a * x + c * y + e, b * x + d * y + f]);
    }
  }
  return out;
}
const last = <T>(list: T[]): T => list[list.length - 1]!;
const tip = (inst: WispInstance, bone: string): [number, number] => [num(inst, `${bone}.tipX`), num(inst, `${bone}.tipY`)];
function near(actual: [number, number], expected: [number, number], digits = 6): void {
  expect(actual[0]).toBeCloseTo(expected[0], digits);
  expect(actual[1]).toBeCloseTo(expected[1], digits);
}
const lintCodes = (raw: Record<string, unknown>): string[] => {
  const written = { wisp: "0.1", name: "t", artboard: { width: 400, height: 300 }, nodes: [], ...raw };
  const r = parse(written);
  if (!r.doc) throw new Error("does not parse: " + JSON.stringify(r.diagnostics));
  // §11: a finding is about the document, not its spelling. The document as written and the document
  // as parse() returns it (runs written out, every `from` and `origin` filled in) get the same findings.
  const findings = (doc: unknown) => lint(doc as Parameters<typeof lint>[0]).map((d) => `${d.code} ${d.path}`);
  expect(findings(written)).toEqual(findings(r.doc));
  return lint(r.doc).map((d) => d.code);
};

/** A shoulder at (60,120), two 70 px bones drawn in line along +x. */
const arm = (extra: Record<string, unknown> = {}) => ({
  id: "u", type: "bone", from: [60, 120], to: [130, 120],
  children: [{ id: "v", type: "bone", to: [200, 120], ...extra }],
});
const ik = (target: unknown, extra: Record<string, unknown> = {}) => ({ type: "ik", bones: ["u", "v"], target, bend: 1, ...extra });

describe("§22.1 bones", () => {
  it("turns about `from`: T(x, y) · T(from) · R(rotation) · T(−from)", () => {
    const inst = mk({ nodes: [{ id: "b", type: "bone", from: [100, 100], to: [150, 100], rotation: 90 }] });
    near(tip(inst, "b"), [100, 150]);
    const moved = mk({ nodes: [{ id: "b", type: "bone", from: [100, 100], to: [150, 100], rotation: 90, x: 10, y: 5 }] });
    near(tip(moved, "b"), [110, 155]);
  });

  it("draws nothing and carries its children like a group", () => {
    const inst = mk({
      nodes: [{ id: "b", type: "bone", from: [100, 100], to: [150, 100], rotation: 90,
        children: [{ id: "hand", type: "ellipse", cx: 150, cy: 100, rx: 4, ry: 4, fill: "#f00" }] }],
    });
    const ids = inst.displayList().ops.flatMap((o) => (o.op === "path" ? [o.id] : []));
    expect(ids).toEqual(["hand"]);
    const b = inst.worldBounds("hand")!;
    expect(b.x + b.width / 2).toBeCloseTo(100, 6);
    expect(b.y + b.height / 2).toBeCloseTo(150, 6);
  });

  it("defaults `from` to the parent bone's `to`, and a child bone rides its parent", () => {
    const inst = mk({ nodes: [{ id: "u", type: "bone", from: [100, 100], to: [150, 100], rotation: 90,
      children: [{ id: "v", type: "bone", to: [200, 100] }] }] });
    near(tip(inst, "v"), [100, 200]);
    const bent = mk({ nodes: [{ id: "u", type: "bone", from: [100, 100], to: [150, 100],
      children: [{ id: "v", type: "bone", to: [200, 100], rotation: 90 }] }] });
    near(tip(bent, "v"), [150, 150]);
  });

  it("rejects a bone of zero length and a root bone with no `from` (E201)", () => {
    expectCode({ nodes: [{ id: "b", type: "bone", from: [10, 10], to: [10, 10] }] }, "E201");
    expectCode({ nodes: [{ id: "b", type: "bone", to: [10, 10] }] }, "E201");
    expectCode({ nodes: [{ id: "g", type: "group", children: [{ id: "b", type: "bone", to: [10, 10] }] }] }, "E201");
  });

  it("has no scale: the key is unknown and the property cannot be animated", () => {
    expectCode({ nodes: [{ id: "b", type: "bone", from: [0, 0], to: [10, 0], scaleX: 2 }] }, "E102");
    expectCode({
      nodes: [{ id: "b", type: "bone", from: [0, 0], to: [10, 0] }],
      clips: { c: { duration: 1, tracks: { "b.scaleX": [{ t: 0, v: 2 }] } } },
    }, "E120");
  });

  it("animates rotation like any property", () => {
    const inst = mk({
      nodes: [{ id: "b", type: "bone", from: [100, 100], to: [150, 100] }],
      clips: { swing: { duration: 1, loop: "once", tracks: { "b.rotation": [{ t: 0, v: 0, ease: "linear" }, { t: 1, v: 90, ease: "linear" }] } } },
      machine: { layers: [layer({ s: { clip: "swing" } })] },
    });
    step(inst, 30);
    expect(num(inst, "b.rotation")).toBeCloseTo(45, 6);
    near(tip(inst, "b"), [100 + 50 * Math.cos(45 * DEG), 100 + 50 * Math.sin(45 * DEG)]);
  });

  it("refuses to animate the read-only tip (E120)", () => {
    expectCode({
      nodes: [{ id: "b", type: "bone", from: [0, 0], to: [10, 0] }],
      clips: { c: { duration: 1, tracks: { "b.tipX": [{ t: 0, v: 2 }] } } },
    }, "E120");
  });

  describe("a run of bones", () => {
    const run = (extra: Record<string, unknown> = {}) => ({ id: "tail", type: "bones", points: [[100, 100], [150, 100], [200, 100]], ...extra });

    it("stands for <id>1 … <id>N, each the child of the one before, with children on the last", () => {
      const inst = mk({
        nodes: [run({ children: [{ id: "tuft", type: "ellipse", cx: 200, cy: 100, rx: 3, ry: 3, fill: "#000" }] })],
        clips: { c: { duration: 1, tracks: { "tail1.rotation": [{ t: 0, v: 90 }] } } },
        machine: { layers: [layer({ s: { clip: "c" } })] },
      });
      near(tip(inst, "tail1"), [100, 150]);
      near(tip(inst, "tail2"), [100, 200]);
      const b = inst.worldBounds("tuft")!;
      expect(b.x + b.width / 2).toBeCloseTo(100, 6);
      expect(b.y + b.height / 2).toBeCloseTo(200, 6);
    });

    it("lets its id stand for all its bones in a `bones` list", () => {
      const inst = mk({
        nodes: [
          { id: "p", type: "path", d: "M 100 100 L 200 100", fill: null, stroke: { color: "#000", width: 6 }, skin: { bones: ["tail"] } },
          run(),
        ],
        constraints: [{ type: "wave", bones: ["tail"], amp: 10, freq: 1 }],
      });
      step(inst, 7);
      expect(num(inst, "tail1.rotation")).not.toBe(0);
      expect(num(inst, "tail2.rotation")).not.toBe(0);
      near(last(worldPoints(pathOp(inst, "p"))), tip(inst, "tail2"));
    });

    it("is not a node, needs free ids and distinct neighbouring points", () => {
      expectCode({ nodes: [run()], clips: { c: { duration: 1, tracks: { "tail.rotation": [{ t: 0, v: 9 }] } } } }, "E120");
      expectCode({ nodes: [run(), { id: "tail2", type: "group", children: [] }] }, "E110");
      expectCode({ nodes: [{ id: "tail", type: "bones", points: [[0, 0], [10, 0], [10, 0]] }] }, "E201");
    });
  });
});

describe("§22.2 skins", () => {
  const boneLine = (length: number) => ({ id: "b", type: "bone", from: [0, 10], to: [length, 10] });
  const stroke = { fill: null, stroke: { color: "#000", width: 4 } };
  const segs = (nodes: unknown[]): number => pathOp(mk({ nodes }), "p").segs.length;

  describe("subdivision, from the authored d", () => {
    it("splits a segment into ceil(len / detail) parts of equal parameter range", () => {
      expect(segs([{ id: "p", type: "path", d: "M 0 0 L 100 0", ...stroke, skin: { bones: ["b"], detail: 10 } }, boneLine(80)])).toBe(11);
      expect(segs([{ id: "p", type: "path", d: "M 0 0 L 95 0", ...stroke, skin: { bones: ["b"], detail: 10 } }, boneLine(80)])).toBe(11);
      expect(segs([{ id: "p", type: "path", d: "M 0 0 L 100 0", ...stroke, skin: { bones: ["b"], detail: 1000 } }, boneLine(80)])).toBe(2);
      const op = pathOp(mk({ nodes: [{ id: "p", type: "path", d: "M 0 0 L 100 0", ...stroke, skin: { bones: ["b"], detail: 25 } }, boneLine(80)] }), "p");
      expect(op.segs.map((s) => s[0])).toEqual(["M", "C", "C", "C", "C"]);
      // Equal parameter ranges of a line: the joins are at 25, 50, 75, and the control points at thirds.
      const pts = worldPoints(op);
      near(pts[3]!, [25, 0]);
      near(pts[1]!, [25 / 3, 0]);
      near(pts[6]!, [50, 0]);
      near(last(pts), [100, 0]);
    });

    it("never makes more than 64 parts of one segment", () => {
      expect(segs([{ id: "p", type: "path", d: "M 0 0 L 1000 0", ...stroke, skin: { bones: ["b"], detail: 1 } }, boneLine(80)])).toBe(65);
    });

    it("writes out the closing edge of a closed subpath that does not end on its start", () => {
      const closed = (d: string) => pathOp(mk({ nodes: [{ id: "p", type: "path", d, fill: "#000", skin: { bones: ["b"], detail: 1000 } }, boneLine(80)] }), "p").segs.map((s) => s[0]);
      expect(closed("M 0 0 L 100 0 L 100 50 Z")).toEqual(["M", "C", "C", "C", "Z"]);
      expect(closed("M 0 0 L 100 0 L 100 50 L 0 0 Z")).toEqual(["M", "C", "C", "C", "Z"]);
    });

    it("defaults falloff to a quarter of the shortest bone and detail to half of that, between 2 and 8", () => {
      const line = { id: "p", type: "path", d: "M 0 0 L 100 0", ...stroke, skin: { bones: ["b"] } };
      expect(segs([line, boneLine(80)])).toBe(1 + 13); // falloff 20, detail 8 (ceiling)
      expect(segs([line, boneLine(40)])).toBe(1 + 20); // falloff 10, detail 5
      expect(segs([line, boneLine(8)])).toBe(1 + 50); // falloff 2, detail 2 (floor)
    });

    it("draws the path exactly as authored while every bone is at 0", () => {
      const inst = mk({ nodes: [
        { id: "p", type: "path", d: "M 120 60 L 120 200", ...stroke, skin: { bones: ["u", "v"] } },
        { id: "u", type: "bone", from: [120, 60], to: [120, 130], children: [{ id: "v", type: "bone", to: [120, 200] }] },
      ] });
      const pts = worldPoints(pathOp(inst, "p"));
      for (const [x, y] of pts) {
        expect(x).toBeCloseTo(120, 9);
        expect(y).toBeGreaterThanOrEqual(60 - 1e-9);
        expect(y).toBeLessThanOrEqual(200 + 1e-9);
      }
      near(pts[0]!, [120, 60], 9);
      near(last(pts), [120, 200], 9);
    });
  });

  describe("deformation", () => {
    const limb = (uRot: number, vRot: number, skin: Record<string, unknown> = {}) => mk({ nodes: [
      { id: "p", type: "path", d: "M 120 60 L 120 200", ...stroke, skin: { bones: ["u", "v"], ...skin } },
      { id: "u", type: "bone", from: [120, 60], to: [120, 130], rotation: uRot,
        children: [{ id: "v", type: "bone", to: [120, 200], rotation: vRot }] },
    ] });

    it("moves a point that belongs wholly to a bone as a child of that bone would move", () => {
      const forearm = limb(0, 90);
      const pts = worldPoints(pathOp(forearm, "p"));
      near(pts[0]!, [120, 60]);
      near(last(pts), [50, 130]);
      near(last(pts), tip(forearm, "v"));

      const both = limb(90, 90);
      near(last(worldPoints(pathOp(both, "p"))), [50, -10]);
      near(last(worldPoints(pathOp(both, "p"))), tip(both, "v"));
      near(worldPoints(pathOp(both, "p"))[0]!, [120, 60]);
    });

    it("hands a point over by smoothstep(0, falloff, out − in) and turns it by that share", () => {
      // Bones a: (0,0)→(100,0), b: (100,0)→(200,0). The path's end point (110,0) lies on b, 10 px from a:
      // share(b) = smoothstep(0, 20, 10 − 0) = 0.5, so with b at 90° it turns 45° about b's pivot.
      const inst = mk({ nodes: [
        { id: "p", type: "path", d: "M 0 0 L 110 0", ...stroke, skin: { bones: ["a", "b"], falloff: 20, detail: 1000 } },
        { id: "a", type: "bone", from: [0, 0], to: [100, 0], children: [{ id: "b", type: "bone", to: [200, 0], rotation: 90 }] },
      ] });
      const pts = worldPoints(pathOp(inst, "p"));
      expect(pts.length).toBe(4);
      near(pts[0]!, [0, 0]);
      near(pts[1]!, [110 / 3, 0]);
      near(pts[2]!, [220 / 3, 0]);
      near(pts[3]!, [100 + 10 * Math.cos(45 * DEG), 10 * Math.sin(45 * DEG)]);
    });

    it("gives a point exactly between two bones share 0 of the lower one", () => {
      // (100, 30) is 30 px from both bones: out − in = 0.
      const inst = mk({ nodes: [
        { id: "p", type: "path", d: "M 100 30 L 100 31", ...stroke, skin: { bones: ["a", "b"], falloff: 20, detail: 1000 } },
        { id: "a", type: "bone", from: [0, 0], to: [100, 0], children: [{ id: "b", type: "bone", to: [200, 0], rotation: 90 }] },
      ] });
      near(worldPoints(pathOp(inst, "p"))[0]!, [100, 30]);
    });

    it("adds share · (x, y) of a bone's translation", () => {
      const inst = mk({ nodes: [
        { id: "p", type: "path", d: "M 0 0 L 110 0", ...stroke, skin: { bones: ["a", "b"], falloff: 20, detail: 1000 } },
        { id: "a", type: "bone", from: [0, 0], to: [100, 0], children: [{ id: "b", type: "bone", to: [200, 0], x: 8, y: 6 }] },
      ] });
      const pts = worldPoints(pathOp(inst, "p"));
      near(pts[0]!, [0, 0]);
      near(pts[3]!, [110 + 0.5 * 8, 0.5 * 6]);
    });

    it("takes q in the space of the skin root's parent: bones in a moved group bend a path drawn where they are", () => {
      // The bone lies at (30,40)→(130,40) on the artboard; the path is drawn there, outside the group.
      const inst = mk({ nodes: [
        { id: "p", type: "path", d: "M 30 40 L 130 40", ...stroke, skin: { bones: ["b"] } },
        { id: "g", type: "group", x: 30, y: 40, children: [{ id: "b", type: "bone", from: [0, 0], to: [100, 0], rotation: 90 }] },
      ] });
      const pts = worldPoints(pathOp(inst, "p"));
      near(pts[0]!, [30, 40]);
      near(last(pts), [30, 140]);
      // A path drawn in the group's own coordinates, inside the group, lands in the same place.
      const inside = mk({ nodes: [
        { id: "g", type: "group", x: 30, y: 40, children: [
          { id: "p", type: "path", d: "M 0 0 L 100 0", ...stroke, skin: { bones: ["b"] } },
          { id: "b", type: "bone", from: [0, 0], to: [100, 0], rotation: 90 }] },
      ] });
      near(last(worldPoints(pathOp(inside, "p"))), [30, 140]);
    });

    it("follows the skin root's parent when it moves, and not the path's own animated transform", () => {
      const doc = (bindings: unknown[]) => ({
        nodes: [
          { id: "p", type: "path", d: "M 30 40 L 130 40", ...stroke, skin: { bones: ["b"] } },
          { id: "g", type: "group", x: 30, y: 40, children: [{ id: "b", type: "bone", from: [0, 0], to: [100, 0], rotation: 90 }] },
        ],
        bindings,
      });
      const pushed = mk(doc([{ target: "p.x", expr: "55", mode: "set" }, { target: "p.rotation", expr: "20", mode: "set" }]));
      step(pushed, 2);
      near(worldPoints(pathOp(pushed, "p"))[0]!, [30, 40]);
      near(last(worldPoints(pathOp(pushed, "p"))), [30, 140]);
      const carried = mk(doc([{ target: "g.x", expr: "80", mode: "set" }]));
      step(carried, 2);
      near(worldPoints(pathOp(carried, "p"))[0]!, [80, 40]);
      near(last(worldPoints(pathOp(carried, "p"))), [80, 140]);
    });

    it("bends an open path and a closed one alike, and keeps a limb's thickness in the bend", () => {
      // A 20 px wide outline around a 140 px limb. Past the hand-over a point keeps its distance to the joint.
      const inst = mk({ nodes: [
        { id: "p", type: "path", d: "M 110 60 L 130 60 L 130 200 L 110 200 Z", fill: "#000", skin: { bones: ["u", "v"] } },
        { id: "u", type: "bone", from: [120, 60], to: [120, 130], children: [{ id: "v", type: "bone", to: [120, 200], rotation: 90 }] },
      ] });
      const authored = worldPoints(pathOp(mk({ nodes: [
        { id: "p", type: "path", d: "M 110 60 L 130 60 L 130 200 L 110 200 Z", fill: "#000", skin: { bones: ["u", "v"] } },
        { id: "u", type: "bone", from: [120, 60], to: [120, 130], children: [{ id: "v", type: "bone", to: [120, 200] }] },
      ] }), "p"));
      const bent = worldPoints(pathOp(inst, "p"));
      expect(bent.length).toBe(authored.length);
      for (let i = 0; i < bent.length; i++) {
        const before = Math.hypot(authored[i]![0] - 120, authored[i]![1] - 130);
        const after = Math.hypot(bent[i]![0] - 120, bent[i]![1] - 130);
        expect(after).toBeCloseTo(before, 6);
      }
    });

    it("reports the undeformed value of d, and bounds and hits of the deformed shape", () => {
      const inst = mk({ nodes: [
        { id: "p", type: "path", d: "M 100 90 L 200 90 L 200 110 L 100 110 Z", fill: "#000", skin: { bones: ["b"] } },
        { id: "b", type: "bone", from: [100, 100], to: [200, 100], rotation: 90 },
      ] });
      const straight = mk({ nodes: [
        { id: "p", type: "path", d: "M 100 90 L 200 90 L 200 110 L 100 110 Z", fill: "#000", skin: { bones: ["b"] } },
        { id: "b", type: "bone", from: [100, 100], to: [200, 100] },
      ] });
      expect(inst.value("p.d")).toEqual(straight.value("p.d"));
      const b = inst.worldBounds("p")!;
      expect(b.x).toBeCloseTo(90, 6);
      expect(b.y).toBeCloseTo(100, 6);
      expect(b.width).toBeCloseTo(20, 6);
      expect(b.height).toBeCloseTo(100, 6);
      expect(inst.hitTest(100, 180)).toContain("p");
      expect(inst.hitTest(180, 100)).not.toContain("p");
    });

    it("deforms the current value of a morphing d with the stored counts", () => {
      const inst = mk({
        nodes: [
          { id: "p", type: "path", d: "M 0 0 L 100 0", ...stroke, skin: { bones: ["b"], detail: 1000 } },
          { id: "b", type: "bone", from: [0, 0], to: [100, 0], rotation: 90 },
        ],
        clips: { grow: { duration: 1, tracks: { "p.d": [{ t: 0, v: "M 0 0 L 60 0" }] } } },
        machine: { layers: [layer({ s: { clip: "grow" } })] },
      });
      step(inst, 2);
      const pts = worldPoints(pathOp(inst, "p"));
      expect(pts.length).toBe(4);
      near(last(pts), [0, 60]);
    });

    it("keeps following a d that morphs over time while the bones are still", () => {
      const inst = mk({
        nodes: [
          { id: "p", type: "path", d: "M 0 0 L 100 0", ...stroke, skin: { bones: ["b"], detail: 1000 } },
          { id: "b", type: "bone", from: [0, 0], to: [100, 0], rotation: 90 },
        ],
        clips: { grow: { duration: 1, loop: "once", tracks: { "p.d": [{ t: 0, v: "M 0 0 L 40 0", ease: "linear" }, { t: 1, v: "M 0 0 L 100 0", ease: "linear" }] } } },
        machine: { layers: [layer({ s: { clip: "grow" } })] },
      });
      for (const [frames, length] of [[15, 55], [15, 70], [15, 85], [15, 100], [15, 100]] as const) {
        step(inst, frames);
        near(last(worldPoints(pathOp(inst, "p"))), [0, length]);
      }
    });

    it("trims the stroke along the deformed path (§3.3)", () => {
      const inst = mk({ nodes: [
        { id: "p", type: "path", d: "M 0 0 L 100 0", fill: null, stroke: { color: "#000", width: 4, trimEnd: 0.5 }, skin: { bones: ["b"] } },
        { id: "b", type: "bone", from: [0, 0], to: [100, 0], rotation: 90 },
      ] });
      const op = pathOp(inst, "p");
      expect(op.strokeSegs).toBeDefined();
      const trimmed = worldPoints({ ...op, segs: op.strokeSegs! });
      near(trimmed[0]!, [0, 0]);
      near(last(trimmed), [0, 50]);
    });

    it("clips by the deformed shape of a skinned path", () => {
      const inst = mk({ nodes: [
        { id: "mask", type: "path", d: "M 100 90 L 200 90 L 200 110 L 100 110 Z", fill: "#000", skin: { bones: ["b"] } },
        { id: "b", type: "bone", from: [100, 100], to: [200, 100], rotation: 90 },
        { id: "art", type: "rect", cx: 150, cy: 150, width: 300, height: 300, fill: "#f00", clip: "mask" },
      ] });
      const clip = inst.displayList().ops.find((o) => o.op === "clip");
      if (!clip || clip.op !== "clip") throw new Error("no clip op");
      const [a, b, c, d, e, f] = clip.transform;
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const s of clip.segs as unknown as (string | number)[][]) {
        for (let i = 1; i + 1 < s.length; i += 2) {
          const x = a * (s[i] as number) + c * (s[i + 1] as number) + e, y = b * (s[i] as number) + d * (s[i + 1] as number) + f;
          minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
        }
      }
      // The mask as drawn spans x 100..200; turned 90° about (100,100) it spans x 90..110, y 100..200.
      expect(minX).toBeCloseTo(90, 6);
      expect(maxX).toBeCloseTo(110, 6);
      expect(minY).toBeCloseTo(100, 6);
      expect(maxY).toBeCloseTo(200, 6);
      // What is clipped shows only inside the turned mask.
      expect(inst.hitTest(100, 180)).toContain("art");
      expect(inst.hitTest(180, 100)).not.toContain("art");
    });

    it("is unchanged by steps on which nothing moves", () => {
      const inst = limb(20, 70);
      const before = JSON.stringify(pathOp(inst, "p").segs);
      step(inst, 5);
      expect(JSON.stringify(pathOp(inst, "p").segs)).toBe(before);
    });
  });

  describe("explicit weights", () => {
    const doc = (weights: number[][]) => ({ nodes: [
      { id: "p", type: "path", d: "M 0 0 L 110 0", ...stroke, skin: { bones: ["a", "b"], detail: 1000, weights } },
      { id: "a", type: "bone", from: [0, 0], to: [100, 0], children: [{ id: "b", type: "bone", to: [200, 0], rotation: 90 }] },
    ] });
    const rows = (row: number[]) => [row, row, row, row];

    it("replace the automatic shares: a bone's share is its weight plus those of the bones below it", () => {
      const none = worldPoints(pathOp(mk(doc(rows([1, 0]))), "p"));
      near(none[0]!, [0, 0]);
      near(none[3]!, [110, 0]);
      const all = worldPoints(pathOp(mk(doc(rows([0, 1]))), "p"));
      near(all[0]!, [100, -100]);
      near(all[3]!, [100, 10]);
      const half = worldPoints(pathOp(mk(doc(rows([0.5, 0.5]))), "p"));
      near(half[3]!, [100 + 10 * Math.cos(45 * DEG), 10 * Math.sin(45 * DEG)]);
    });

    it("need one row per subdivided point, one weight per bone, none negative, summing to 1 (E203)", () => {
      expectCode(doc([[1, 0], [1, 0], [1, 0]]), "E203");
      expectCode(doc(rows([1, 0, 0])), "E203");
      expectCode(doc(rows([0.5, 0.4])), "E203");
      expectCode(doc(rows([1.5, -0.5])), "E203");
    });
  });

  describe("validation", () => {
    const b = { id: "b", type: "bone", from: [0, 0], to: [100, 0] };
    const two = { id: "u", type: "bone", from: [0, 0], to: [50, 0], children: [{ id: "v", type: "bone", to: [100, 0] }] };
    const path = (skin: unknown) => ({ id: "p", type: "path", d: "M 0 0 L 100 0", ...stroke, skin });

    it("E200: a listed id that is not a bone of the scope", () => {
      expectCode({ nodes: [path({ bones: ["nope"] }), b] }, "E200");
      expectCode({ nodes: [path({ bones: ["r"] }), b, { id: "r", type: "rect", cx: 0, cy: 0, width: 4, height: 4, fill: "#000" }] }, "E200");
    });

    it("E202: a skin on a node that is not a path, an empty or repeating list, or bones that are not one tree", () => {
      expectCode({ nodes: [{ id: "e", type: "ellipse", cx: 0, cy: 0, rx: 4, ry: 4, fill: "#000", skin: { bones: ["b"] } }, b] }, "E202");
      expectCode({ nodes: [path({ bones: [] }), b] }, "E202");
      expectCode({ nodes: [path({ bones: ["u", "u"] }), two] }, "E202");
      expectCode({ nodes: [path({ bones: ["v", "u"] }), two] }, "E202");
      expectCode({ nodes: [path({ bones: ["u", "w"] }), two, { id: "w", type: "bone", from: [0, 0], to: [9, 9] }] }, "E202");
    });

    it("E204: a value that drives the d of a skinned path with another structure", () => {
      expectCode({
        nodes: [path({ bones: ["b"] }), b],
        clips: { c: { duration: 1, tracks: { "p.d": [{ t: 0, v: "M 0 0 L 50 0 L 100 0" }] } } },
      }, "E204");
      expectCode({ nodes: [path({ bones: ["b"] }), b], poses: { q: { "p.d": "M 0 0 C 10 10 20 10 100 0" } } }, "E204");
    });

    it("E170: more than 32 bones in one skin", () => {
      const points = Array.from({ length: 34 }, (_, i) => [i * 10, 0]);
      expectCode({ nodes: [path({ bones: ["t"] }), { id: "t", type: "bones", points }] }, "E170");
      const ok = diags({ nodes: [path({ bones: ["t"] }), { id: "t", type: "bones", points: points.slice(0, 33) }] });
      expect(ok.filter((d) => d.severity === "error")).toEqual([]);
    });
  });

  it("works inside a component, with ids resolved in the component", () => {
    const inst = mk({
      components: { limb: { nodes: [
        { id: "p", type: "path", d: "M 0 0 L 100 0", fill: null, stroke: { color: "#000", width: 4 }, skin: { bones: ["b"] } },
        { id: "b", type: "bone", from: [0, 0], to: [100, 0], rotation: 90 },
      ] } },
      nodes: [{ id: "L", type: "instance", of: "limb", x: 30, y: 40 }],
    });
    near(last(worldPoints(pathOp(inst, "L/p"))), [30, 140]);
    near(tip(inst, "L/b"), [30, 140]);
  });
});

describe("§22.3 ik", () => {
  it("places two bones so the tip reaches the target, at construction", () => {
    const inst = mk({ nodes: [arm()], constraints: [ik({ x: "150", y: "60" })] });
    near(tip(inst, "v"), [150, 60]);
    near(tip(inst, "u"), [60 + 70 * Math.cos(num(inst, "u.rotation") * DEG), 120 + 70 * Math.sin(num(inst, "u.rotation") * DEG)]);
  });

  it("bends the second bone clockwise for bend 1 and the other way for −1, reaching either way", () => {
    const cw = mk({ nodes: [arm()], constraints: [ik({ x: "150", y: "60" }, { bend: 1 })] });
    const ccw = mk({ nodes: [arm()], constraints: [ik({ x: "150", y: "60" }, { bend: -1 })] });
    expect(num(cw, "v.rotation")).toBeGreaterThan(0);
    expect(num(ccw, "v.rotation")).toBeLessThan(0);
    near(tip(ccw, "v"), [150, 60]);
    // The two elbows mirror each other across the line from the shoulder to the target.
    const [ex, ey] = tip(cw, "u"), [fx, fy] = tip(ccw, "u");
    const side = (x: number, y: number) => (150 - 60) * (y - 120) - (60 - 120) * (x - 60);
    expect(side(ex, ey) * side(fx, fy)).toBeLessThan(0);
  });

  it("defaults bend to the sign the bones have as drawn", () => {
    const drawn = (elbowY: number) => mk({
      nodes: [{ id: "u", type: "bone", from: [60, 120], to: [130, elbowY], children: [{ id: "v", type: "bone", to: [200, 120] }] }],
      constraints: [{ type: "ik", bones: ["u", "v"], target: { x: "150", y: "120" } }],
    });
    // Drawn with the elbow above the line (y-down): the second bone turns clockwise from the first.
    const up = drawn(90), down = drawn(150);
    expect(tip(up, "u")[1]).toBeLessThan(120);
    expect(tip(down, "u")[1]).toBeGreaterThan(120);
    near(tip(up, "v"), [150, 120]);
    near(tip(down, "v"), [150, 120]);
  });

  it("points at a target beyond reach, a margin of 1e-6·R short of straight", () => {
    const inst = mk({ nodes: [arm()], constraints: [ik({ x: "60", y: "520" })] });
    near(tip(inst, "v"), [60, 120 + 140 * (1 - 1e-6)]);
    expect(Number.isFinite(num(inst, "u.rotation"))).toBe(true);
  });

  it("aims along the animated pose when the target is on the pivot", () => {
    const inst = mk({ nodes: [arm()], constraints: [ik({ x: "60", y: "120" })] });
    // |v| < 0.001·R, so v becomes 0.001·R along the animated tip direction (+x): d = 0.14.
    near(tip(inst, "v"), [60.14, 120]);
  });

  it("aims one bone: ik = deg(γ − α₁)", () => {
    const inst = mk({
      nodes: [{ id: "b", type: "bone", from: [100, 100], to: [150, 100] }],
      constraints: [{ type: "ik", bones: ["b"], target: { x: "100", y: "200" } }],
    });
    expect(num(inst, "b.rotation")).toBeCloseTo(90, 9);
    near(tip(inst, "b"), [100, 150]);
  });

  it("mixes from the animated rotation the shorter way round", () => {
    const half = mk({
      nodes: [{ id: "b", type: "bone", from: [100, 100], to: [150, 100] }],
      constraints: [{ type: "ik", bones: ["b"], target: { x: "100", y: "200" }, mix: 0.5 }],
    });
    expect(num(half, "b.rotation")).toBeCloseTo(45, 9);
    // Animated 170°, solved −170°: wrap(−340) = 20, so half way is 180°, not 0°.
    const tx = 100 + 50 * Math.cos(-170 * DEG), ty = 100 + 50 * Math.sin(-170 * DEG);
    const wrapped = mk({
      nodes: [{ id: "b", type: "bone", from: [100, 100], to: [150, 100], rotation: 170 }],
      constraints: [{ type: "ik", bones: ["b"], target: { x: String(tx), y: String(ty) }, mix: 0.5 }],
    });
    expect(num(wrapped, "b.rotation")).toBeCloseTo(180, 6);
    const off = mk({
      nodes: [{ id: "b", type: "bone", from: [100, 100], to: [150, 100], rotation: 30 }],
      constraints: [{ type: "ik", bones: ["b"], target: { x: "100", y: "200" }, mix: "0" }],
    });
    expect(num(off, "b.rotation")).toBe(30);
  });

  it("reaches for a node's origin point as placed in the same step", () => {
    const inst = mk({
      nodes: [
        { id: "b", type: "bone", from: [100, 100], to: [150, 100] },
        { id: "t", type: "group", children: [] },
      ],
      machine: { inputs: { tx: { type: "number", default: 100 } }, layers: [layer({ s: {} })] },
      bindings: [
        { target: "t.x", expr: "tx", mode: "set" },
        { target: "t.y", expr: "200", mode: "set" },
      ],
      constraints: [{ type: "ik", bones: ["b"], target: "t" }],
    });
    step(inst, 1);
    expect(num(inst, "b.rotation")).toBeCloseTo(90, 9);
    inst.setInput("tx", 200);
    step(inst, 1);
    expect(num(inst, "b.rotation")).toBeCloseTo(45, 9);
  });

  it("follows its target through a spring that starts on the target", () => {
    const inst = mk({
      nodes: [{ id: "b", type: "bone", from: [100, 100], to: [150, 100] }],
      machine: { inputs: { tx: { type: "number", default: 100 } }, layers: [layer({ s: {} })] },
      constraints: [{ type: "ik", bones: ["b"], target: { x: "tx", y: "200" }, spring: { smooth: 0.1 } }],
    });
    expect(num(inst, "b.rotation")).toBeCloseTo(90, 9);
    step(inst, 1);
    expect(num(inst, "b.rotation")).toBeCloseTo(90, 9);
    inst.setInput("tx", 200);
    step(inst, 1);
    const early = num(inst, "b.rotation");
    expect(early).toBeLessThan(90);
    expect(early).toBeGreaterThan(45);
    expect(inst.settled).toBe(false);
    expect(inst.awake()).toContain("ik b: target spring");
    step(inst, 600);
    expect(num(inst, "b.rotation")).toBeCloseTo(45, 2);
    expect(inst.settled).toBe(true);
  });

  it("eases into full reach with soften: d ← R − s·exp(−(d − (R − s)) / s)", () => {
    const inst = mk({ nodes: [arm()], constraints: [ik({ x: "60", y: "260" }, { soften: 20 })] });
    near(tip(inst, "v"), [60, 120 + 140 - 20 * Math.exp(-1)]);
  });

  it("takes over the animated rotation after layers and bindings; a binding's prop() sees the animated one", () => {
    const inst = mk({
      nodes: [
        { id: "b", type: "bone", from: [100, 100], to: [150, 100] },
        { id: "probe", type: "group", children: [] },
      ],
      bindings: [
        { target: "b.rotation", expr: "10", mode: "set" },
        { target: "probe.x", expr: "prop(\"b.rotation\")", mode: "set" },
      ],
      constraints: [{ type: "ik", bones: ["b"], target: { x: "100", y: "200" } }],
    });
    step(inst, 2);
    expect(num(inst, "b.rotation")).toBeCloseTo(90, 9);
    expect(num(inst, "probe.x")).toBeCloseTo(10, 9);
  });

  it("rejects bad bone lists (E205) and bad targets (E206, E112)", () => {
    const three = { id: "u", type: "bone", from: [0, 0], to: [10, 0], children: [
      { id: "v", type: "bone", to: [20, 0], children: [{ id: "w", type: "bone", to: [30, 0], children: [{ id: "dot", type: "ellipse", cx: 30, cy: 0, rx: 1, ry: 1, fill: "#000" }] }] }] };
    const pt = { x: "0", y: "0" };
    expectCode({ nodes: [three], constraints: [{ type: "ik", bones: ["u", "v", "w"], target: pt }] }, "E205");
    expectCode({ nodes: [three], constraints: [{ type: "ik", bones: [], target: pt }] }, "E205");
    expectCode({ nodes: [three], constraints: [{ type: "ik", bones: ["u", "w"], target: pt }] }, "E205");
    expectCode({ nodes: [three], constraints: [{ type: "ik", bones: ["u", "v"], target: pt }, { type: "ik", bones: ["v", "w"], target: pt }] }, "E205");
    expectCode({ nodes: [three], constraints: [{ type: "ik", bones: ["u", "v"], target: "v" }] }, "E206");
    expectCode({ nodes: [three], constraints: [{ type: "ik", bones: ["u", "v"], target: "dot" }] }, "E206");
    expectCode({ nodes: [three], constraints: [{ type: "ik", bones: ["u", "v"], target: 5 }] }, "E206");
    expectCode({ nodes: [three], constraints: [{ type: "ik", bones: ["u", "v"], target: "nope" }] }, "E112");
    expectCode({ nodes: [three], constraints: [{ type: "ik", bones: ["nope"], target: pt }] }, "E200");
  });

  it("solves in the scope's own coordinates inside a component", () => {
    const inst = mk({
      components: { limb: { nodes: [arm()], constraints: [ik({ x: "pointer.x", y: "pointer.y" })] } },
      nodes: [{ id: "L", type: "instance", of: "limb", x: 100, y: 0 }],
    });
    inst.pointerMove(250, 60);
    step(inst, 1);
    near(tip(inst, "L/v"), [250, 60]);
  });
});

describe("§22.3 follow and wave", () => {
  const tail = { id: "tail", type: "bones", points: [[100, 100], [130, 100], [160, 100], [190, 100]] };

  it("follow adds nothing at rest, lags when the run is moved, and comes back to rest", () => {
    const inst = mk({
      nodes: [{ id: "g", type: "group", children: [tail] }],
      machine: { inputs: { lift: { type: "number", default: 0 } }, layers: [layer({ s: {} })] },
      bindings: [{ target: "g.y", expr: "lift", mode: "set" }],
      constraints: [{ type: "follow", bones: ["tail"], spring: { smooth: 0.1 } }],
    });
    step(inst, 3);
    for (const b of ["tail1", "tail2", "tail3"]) expect(num(inst, `${b}.rotation`)).toBe(0);
    expect(inst.settled).toBe(true);
    inst.setInput("lift", 50);
    step(inst, 1);
    // The run jumped down; each tip's follower is still above it, so every bone turns up (counter-clockwise).
    expect(num(inst, "tail1.rotation")).toBeLessThan(0);
    expect(inst.settled).toBe(false);
    expect(inst.awake()).toContain("follow tail1: spring");
    step(inst, 900);
    for (const b of ["tail1", "tail2", "tail3"]) expect(Math.abs(num(inst, `${b}.rotation`))).toBeLessThan(0.01);
    expect(inst.settled).toBe(true);
  });

  it("follow measures its angle in the bone's parent space, so a mirrored parent still trails the right way", () => {
    for (const scaleX of [1, -1]) {
      const inst = mk({
        nodes: [{ id: "g", type: "group", origin: [200, 100], scaleX, children: [{ id: "t", type: "bone", from: [100, 100], to: [150, 100] }] }],
        machine: { inputs: { lift: { type: "number", default: 0 } }, layers: [layer({ s: {} })] },
        bindings: [{ target: "g.y", expr: "lift", mode: "set" }],
        constraints: [{ type: "follow", bones: ["t"], spring: { smooth: 0.1 } }],
      });
      step(inst, 1);
      inst.setInput("lift", 30);
      step(inst, 1);
      // The group dropped 30 px. Carried rigidly the tip would be at y = 130; trailing, it hangs back above that.
      expect(num(inst, "t.rotation")).toBeLessThan(0);
      expect(num(inst, "t.tipY")).toBeLessThan(130 - 1e-6);
      expect(num(inst, "t.tipY")).toBeGreaterThan(100);
    }
  });

  it("follow scales with gain and mix", () => {
    const run = (extra: Record<string, unknown>) => {
      const inst = mk({
        nodes: [{ id: "g", type: "group", children: [{ id: "t", type: "bone", from: [100, 100], to: [150, 100] }] }],
        machine: { inputs: { lift: { type: "number", default: 0 } }, layers: [layer({ s: {} })] },
        bindings: [{ target: "g.y", expr: "lift", mode: "set" }],
        constraints: [{ type: "follow", bones: ["t"], spring: { smooth: 0.1 }, ...extra }],
      });
      step(inst, 1);
      inst.setInput("lift", 30);
      step(inst, 1);
      return num(inst, "t.rotation");
    };
    const base = run({});
    expect(base).toBeLessThan(0);
    expect(run({ gain: 2 })).toBeCloseTo(2 * base, 9);
    expect(run({ mix: 0.25 })).toBeCloseTo(0.25 * base, 9);
    expect(run({ mix: 0 })).toBe(0);
  });

  it("wave adds ampᵢ · sin(2π · (freq · time − i · spread + phase))", () => {
    const inst = mk({ nodes: [tail], constraints: [{ type: "wave", bones: ["tail"], amp: [2, 8], freq: 1, spread: 0.25, phase: 0.1 }] });
    step(inst, 30);
    const time = inst.time;
    expect(time).toBeCloseTo(0.5, 9);
    for (let i = 0; i < 3; i++) {
      const amp = 2 + (8 - 2) * (i / 2);
      expect(num(inst, `tail${i + 1}.rotation`)).toBeCloseTo(amp * Math.sin(2 * Math.PI * (1 * time - i * 0.25 + 0.1)), 9);
    }
  });

  it("wave spreads one wavelength along the run by default, and keeps the document awake", () => {
    const inst = mk({ nodes: [tail], constraints: [{ type: "wave", bones: ["tail"], amp: 5, freq: 2 }] });
    step(inst, 13);
    for (let i = 0; i < 3; i++) {
      expect(num(inst, `tail${i + 1}.rotation`)).toBeCloseTo(5 * Math.sin(2 * Math.PI * (2 * inst.time - i / 3)), 9);
    }
    expect(inst.settled).toBe(false);
    expect(inst.awake()).toContain("wave tail1");
    const still = mk({ nodes: [tail], constraints: [{ type: "wave", bones: ["tail"], amp: 5, freq: 2, mix: 0 }] });
    step(still, 3);
    expect(num(still, "tail2.rotation")).toBe(0);
    expect(still.settled).toBe(true);
  });

  it("constraints run in document order, each adding to what the one before left", () => {
    const inst = mk({
      nodes: [tail],
      constraints: [
        { type: "wave", bones: ["tail"], amp: 5, freq: 2, spread: 0 },
        { type: "wave", bones: ["tail"], amp: 3, freq: 2, spread: 0 },
      ],
    });
    step(inst, 13);
    expect(num(inst, "tail1.rotation")).toBeCloseTo(8 * Math.sin(2 * Math.PI * 2 * inst.time), 9);
  });

  it("needs a run of bones, each the child of the one before (E207)", () => {
    const fork = { id: "a", type: "bone", from: [0, 0], to: [10, 0], children: [
      { id: "b", type: "bone", to: [20, 0] }, { id: "c", type: "bone", to: [20, 10] }] };
    expectCode({ nodes: [fork], constraints: [{ type: "follow", bones: ["b", "c"], spring: { smooth: 0.1 } }] }, "E207");
    expectCode({ nodes: [fork], constraints: [{ type: "wave", bones: ["b", "a"], amp: 3, freq: 1 }] }, "E207");
    expectCode({ nodes: [fork], constraints: [{ type: "wave", bones: ["a", "nope"], amp: 3, freq: 1 }] }, "E200");
  });
});

describe("§22.4 and §22.6: rest, limits and tools", () => {
  it("settles a rig that nothing moves, and reports a rotation that is still changing", () => {
    const inst = mk({
      nodes: [arm()],
      machine: { inputs: { ty: { type: "number", default: 60 } }, layers: [layer({ s: {} })] },
      constraints: [ik({ x: "150", y: "ty" })],
    });
    step(inst, 2);
    expect(inst.settled).toBe(true);
    inst.setInput("ty", 90);
    step(inst, 1);
    near(tip(inst, "v"), [150, 90]);
    step(inst, 2);
    expect(inst.settled).toBe(true);
  });

  it("stays awake while a constraint reads the clock", () => {
    const inst = mk({ nodes: [arm()], constraints: [ik({ x: "150 + 20 * sin(time * 6)", y: "60" })] });
    step(inst, 5);
    expect(inst.settled).toBe(false);
    expect(inst.awake()).toContain("ik u reads time");
  });

  it("allows at most 256 constraints in a scope (E170)", () => {
    const b = { id: "b", type: "bone", from: [0, 0], to: [10, 0] };
    const many = (n: number) => Array.from({ length: n }, () => ({ type: "wave", bones: ["b"], amp: 1, freq: 1 }));
    expectCode({ nodes: [b], constraints: many(257) }, "E170");
    expect(diags({ nodes: [b], constraints: many(256) }).filter((d) => d.severity === "error")).toEqual([]);
  });

  it("counts the subdivided segments of a skinned path toward the per-shape limit (E170)", () => {
    // 400 lines of 1,000 px at detail 1: 64 parts each, 25,600 segments, over the 20,000 of one shape.
    let d = "M 0 0";
    for (let i = 1; i <= 400; i++) d += ` L ${i % 2 ? 1000 : 0} ${i}`;
    expectCode({ nodes: [
      { id: "p", type: "path", d, fill: null, stroke: { color: "#000", width: 1 }, skin: { bones: ["b"], detail: 1 } },
      { id: "b", type: "bone", from: [0, 0], to: [100, 0] },
    ] }, "E170");
  });

  it("offers bones() to tools: id, pivot, tip and parent bone in artboard coordinates", () => {
    const inst = mk({ nodes: [{ id: "g", type: "group", x: 10, y: 20, children: [arm()] }] });
    const list = inst.bones?.();
    if (!list) return; // optional in the API
    expect(list.map((b) => b.id)).toEqual(["u", "v"]);
    near(list[0]!.from, [70, 140]);
    near(list[1]!.to, [210, 140]);
    expect(list[0]!.parent).toBeUndefined();
    expect(list[1]!.parent).toBe("u");
  });

  it("offers constraints() to tools: scope, index, type, bones and mix as evaluated", () => {
    const inst = mk({ nodes: [arm()], constraints: [
      ik({ x: "150", y: "100" }, { mix: "0.25" }),
      { type: "wave", bones: ["u", "v"], amp: 2, freq: 1, mix: 3 },
    ] });
    const list = inst.constraints?.();
    if (!list) return; // optional in the API
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ scope: "", index: 0, type: "ik", bones: ["u", "v"], mix: 0.25 });
    near(list[0]!.target!, [150, 100]);
    expect(list[0]!.goal).toBeUndefined(); // no spring
    // mix is clamped to 0..1 before it is used; a wave has no target and no followers.
    expect(list[1]).toEqual({ scope: "", index: 1, type: "wave", bones: ["u", "v"], mix: 1 });
  });

  it("constraints(): an ik's target after its spring, and where it is heading", () => {
    const inst = mk({ nodes: [arm()], constraints: [ik({ x: "pointer.x", y: "pointer.y" }, { spring: { smooth: 0.1 } })] });
    if (!inst.constraints) return;
    inst.pointerMove(150, 100);
    step(inst, 1);
    const early = inst.constraints()[0]!;
    near(early.goal!, [150, 100]);
    // One step into a 0.1 s spring the target has left where it was and is not there yet.
    const gap = Math.hypot(early.target![0] - 150, early.target![1] - 100);
    expect(gap).toBeGreaterThan(1);
    step(inst, 300);
    const late = inst.constraints()[0]!;
    near(late.target!, [150, 100], 3);
    near(late.goal!, [150, 100]);
    // The tip is on the target the instance reports, at every moment: that is what the overlay's cross shows.
    near(tip(inst, "v"), late.target!, 3);
  });

  it("constraints(): in artboard coordinates inside a placed component, with the instance path", () => {
    const inst = mk({
      components: { limb: { nodes: [arm()], constraints: [
        ik({ x: "150", y: "60" }),
        { type: "follow", bones: ["u", "v"], spring: { smooth: 0.1 } },
      ] } },
      nodes: [{ id: "L", type: "instance", of: "limb", x: 100, y: 10 }],
    });
    const list = inst.constraints?.();
    if (!list) return;
    expect(list[0]).toMatchObject({ scope: "L", index: 0, type: "ik", bones: ["L/u", "L/v"], mix: 1 });
    // (150, 60) in the component is (250, 70) on the artboard.
    near(list[0]!.target!, [250, 70]);
    near(tip(inst, "L/v"), [250, 70]);
    // A follow reports one point per bone: at rest, each bone's own tip.
    expect(list[1]!.type).toBe("follow");
    expect(list[1]!.followers).toHaveLength(2);
    near(list[1]!.followers![1]!, tip(inst, "L/v"));
  });
});

describe("§11 lints for rigs", () => {
  const stroke = { fill: null, stroke: { color: "#000", width: 20, cap: "round", join: "round" } };
  const limbPath = (extra: Record<string, unknown> = {}) => ({ id: "p", type: "path", d: "M 60 120 L 200 120", ...stroke, skin: { bones: ["u", "v"] }, ...extra });
  const life = { machine: { layers: [layer({ s: {} })] } };

  it("is quiet about a centre-line limb with an ik that has a bend and a spring", () => {
    const codes = lintCodes({ ...life, nodes: [limbPath(), arm()],
      constraints: [ik({ x: "pointer.x", y: "pointer.y" }, { spring: { smooth: 0.1 } })] });
    expect(codes.filter((c) => /^L2(19|2\d)$/.test(c))).toEqual([]);
    expect(codes).not.toContain("L211");
    expect(codes).not.toContain("L205");
  });

  it("L219: a bone that moves no point, and points far from every bone", () => {
    expect(lintCodes({ ...life, nodes: [limbPath({ d: "M 60 120 L 100 120" }), arm()] })).toContain("L219");
    expect(lintCodes({ ...life, nodes: [limbPath({ d: "M 60 320 L 200 320" }), arm()] })).toContain("L219");
  });

  it("L220: an ik over bones drawn in line with no bend", () => {
    const codes = lintCodes({ ...life, nodes: [limbPath(), arm()],
      constraints: [{ type: "ik", bones: ["u", "v"], target: { x: "150", y: "60" } }] });
    expect(codes).toContain("L220");
  });

  it("L221: an ik that follows the pointer with no spring", () => {
    expect(lintCodes({ ...life, nodes: [limbPath(), arm()], constraints: [ik({ x: "pointer.x", y: "pointer.y" })] })).toContain("L221");
  });

  it("L221: an ik target shape whose origin is (0, 0) while its centre is elsewhere, left out or written", () => {
    const withTarget = (dot: Record<string, unknown>) => lintCodes({ ...life, nodes: [limbPath(), arm(), { id: "dot", fill: "#000", ...dot }],
      constraints: [ik("dot")] });
    const ellipse = { type: "ellipse", cx: 60, cy: 40, rx: 5, ry: 5 };
    const rect = { type: "rect", cx: 60, cy: 40, width: 10, height: 10 };
    // No origin: the target point is the (0, 0) of the shape's coordinates, 72 px from where it is drawn.
    expect(withTarget(ellipse)).toContain("L221");
    expect(withTarget(rect)).toContain("L221");
    // Written as [0, 0] it is the same document, so the same finding.
    expect(withTarget({ ...ellipse, origin: [0, 0] })).toContain("L221");
    // The origin on the centre, or a centre at (0, 0) placed with x and y: the target is on the shape.
    expect(withTarget({ ...ellipse, origin: [60, 40] })).not.toContain("L221");
    expect(withTarget({ type: "ellipse", x: 60, y: 40, cx: 0, cy: 0, rx: 5, ry: 5 })).not.toContain("L221");
    // A group has no centre to miss.
    expect(lintCodes({ ...life, nodes: [limbPath(), arm(), { id: "dot", type: "group", x: 60, y: 40, children: [] }], constraints: [ik("dot")] })).not.toContain("L221");
  });

  it("gives the same findings however the rig is spelled: a pivot left out, a run, a run id in a list", () => {
    // lintCodes() lints each document as written and as parsed and requires the two to agree.
    const stripe = { fill: null, stroke: { color: "#000", width: 6, cap: "round", join: "round" } };
    const run = (n: number, extra: Record<string, unknown> = {}) => ({ id: "t", type: "bones", points: Array.from({ length: n + 1 }, (_, i) => [i * 10, 0]), ...extra });
    const tail = (d: string) => ({ id: "p", type: "path", d, ...stripe, skin: { bones: ["t"] } });
    // The child bone's `from` is left out (it is the parent's `to`): still drawn in line, still no bend.
    expect(lintCodes({ ...life, nodes: [limbPath(), arm()], constraints: [{ type: "ik", bones: ["u", "v"], target: { x: "150", y: "60" } }] })).toContain("L220");
    // A run of two bones named by its id.
    expect(lintCodes({ ...life, nodes: [tail("M 0 0 L 20 0"), run(2)], constraints: [{ type: "ik", bones: ["t"], target: { x: "5", y: "5" } }] })).toContain("L220");
    // A run nothing uses: its last bone carries nothing (the first carries the second).
    expect(lintCodes({ ...life, nodes: [run(2)] }).filter((c) => c === "L205")).toHaveLength(1);
    // A run of four under a path that only reaches the first two.
    expect(lintCodes({ ...life, nodes: [tail("M 0 0 L 12 0"), run(4)] })).toContain("L219");
    // Keys on a bone of a run that an always-on ik owns.
    expect(lintCodes({
      nodes: [tail("M 0 0 L 20 0"), run(2)],
      clips: { c: { duration: 1, tracks: { "t2.rotation": [{ t: 0, v: 0 }, { t: 0.5, v: 20 }, { t: 1, v: 0 }] } } },
      machine: { layers: [layer({ s: { clip: "c" } })] },
      constraints: [{ type: "ik", bones: ["t"], bend: 1, target: { x: "5", y: "5" } }],
    })).toContain("L224");
    // A closed outline on a run under an ik.
    expect(lintCodes({ ...life, nodes: [{ id: "p", type: "path", d: "M 0 -5 L 20 -5 L 20 5 L 0 5 Z", fill: "#000", skin: { bones: ["t"] } }, run(2)],
      constraints: [{ type: "ik", bones: ["t"], bend: 1, target: { x: "5", y: "5" } }] })).toContain("L223");
    // In a component: a rider on the run, and a target shape beside it with no origin.
    expect(lintCodes({
      components: { limb: { nodes: [
        tail("M 0 0 L 20 0"),
        run(2, { children: [{ id: "knob", type: "ellipse", cx: 20, cy: 0, rx: 2, ry: 2, fill: "#000" }] }),
        { id: "dot", type: "ellipse", cx: 30, cy: 10, rx: 2, ry: 2, fill: "#000" },
      ], constraints: [{ type: "ik", bones: ["t"], target: "dot" }] } },
      nodes: [{ id: "L", type: "instance", of: "limb", x: 50, y: 50 }],
    })).toEqual(expect.arrayContaining(["L220", "L221"]));
    // A clean tail: nothing either way.
    expect(lintCodes({ nodes: [{ ...tail("M 0 0 L 40 0"), skin: { bones: ["t"], falloff: 10 } }, run(4)],
      constraints: [{ type: "wave", bones: ["t"], amp: 4, freq: 1 }, { type: "follow", bones: ["t"], spring: { smooth: 0.1 } }] })).toEqual([]);
  });

  it("L222: something animates the transform of a skinned path", () => {
    const codes = lintCodes({ ...life, nodes: [limbPath(), arm()], bindings: [{ target: "p.x", expr: "10", mode: "set" }] });
    expect(codes).toContain("L222");
  });

  it("L223: a closed skinned path whose fold will show", () => {
    const outline = { id: "p", type: "path", d: "M 60 110 L 200 110 L 200 130 L 60 130 Z", fill: "#000", skin: { bones: ["u", "v"] } };
    expect(lintCodes({ ...life, nodes: [{ ...outline, fillRule: "evenodd" }, arm()] })).toContain("L223");
    expect(lintCodes({ ...life, nodes: [outline, arm()], constraints: [ik({ x: "150", y: "60" })] })).toContain("L223");
    expect(lintCodes({ ...life, nodes: [outline, arm()] })).not.toContain("L223");
  });

  it("L224: keys on a bone that an ik with a constant mix of 1 always overwrites", () => {
    const doc = (mix?: unknown) => ({
      nodes: [limbPath(), arm()],
      clips: { c: { duration: 1, tracks: { "v.rotation": [{ t: 0, v: 0 }, { t: 0.5, v: 20 }, { t: 1, v: 0 }] } } },
      machine: { layers: [layer({ s: { clip: "c" } })] },
      constraints: [ik({ x: "150", y: "60" }, mix === undefined ? {} : { mix })],
    });
    expect(lintCodes(doc())).toContain("L224");
    expect(lintCodes(doc("pointer.down ? 1 : 0"))).not.toContain("L224");
  });

  it("L205: a bone that no skin lists, no constraint names and that carries nothing", () => {
    expect(lintCodes({ ...life, nodes: [{ id: "spare", type: "bone", from: [0, 0], to: [10, 0] }] })).toContain("L205");
    expect(lintCodes({ ...life, nodes: [{ id: "used", type: "bone", from: [0, 0], to: [10, 0],
      children: [{ id: "dot", type: "ellipse", cx: 10, cy: 0, rx: 2, ry: 2, fill: "#000" }] }] })).not.toContain("L205");
  });
});
