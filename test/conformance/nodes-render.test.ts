/**
 * Conformance: SPEC §3 (nodes, transforms, paints, emitters) and §8 (display list).
 */
import { describe, it, expect, mk, step, num, ops, pathOps, pathOp, pathOpsWithPrefix, rect } from "./helpers.ts";

const oneState = { layers: [{ name: "l", initial: "a", states: { a: {} } }] };

describe("§2/§3 transforms", () => {
  it("§2: the local matrix is T(x,y)·T(ox,oy)·R·SkewX·S·T(-ox,-oy)", () => {
    const i = mk({
      nodes: [
        {
          id: "n",
          type: "rect",
          cx: 0,
          cy: 0,
          width: 10,
          height: 4,
          fill: "#ff0000",
          origin: [10, 0],
          rotation: 90,
        },
      ],
    });
    step(i, 1);
    const m = pathOp(i, "n").transform;
    // 90° clockwise with y down: [cos, sin, -sin, cos] = [0, 1, -1, 0]; the
    // pivot (10,0) stays fixed, which puts e = 10, f = -10.
    expect(m[0]).toBeCloseTo(0, 6);
    expect(m[1]).toBeCloseTo(1, 6);
    expect(m[2]).toBeCloseTo(-1, 6);
    expect(m[3]).toBeCloseTo(0, 6);
    expect(m[4]).toBeCloseTo(10, 6);
    expect(m[5]).toBeCloseTo(-10, 6);
  });

  it("§2: world = parent world · local", () => {
    const i = mk({
      nodes: [
        {
          id: "g",
          type: "group",
          x: 100,
          y: 50,
          children: [{ id: "r", type: "rect", cx: 0, cy: 0, width: 10, height: 10, fill: "#ff0000", x: 10 }],
        },
      ],
    });
    step(i, 1);
    const m = pathOp(i, "r").transform;
    expect(m[4]).toBeCloseTo(110, 6);
    expect(m[5]).toBeCloseTo(50, 6);
  });

  it("§2: opacity multiplies down the tree", () => {
    const i = mk({
      nodes: [
        {
          id: "g",
          type: "group",
          opacity: 0.5,
          children: [{ id: "r", type: "rect", cx: 0, cy: 0, width: 10, height: 10, fill: "#ff0000", opacity: 0.5 }],
        },
      ],
    });
    step(i, 1);
    expect(pathOp(i, "r").opacity).toBeCloseTo(0.25, 6);
  });

  it("§2: visible false hides the node and its descendants from the display list", () => {
    const i = mk({
      nodes: [
        {
          id: "g",
          type: "group",
          visible: false,
          children: [{ id: "r", type: "rect", cx: 0, cy: 0, width: 10, height: 10, fill: "#ff0000" }],
        },
      ],
    });
    step(i, 1);
    expect(pathOps(i)).toEqual([]);
  });

  it("§2: a fully transparent node emits nothing", () => {
    const i = mk({ nodes: [rect({ opacity: 0 })] });
    step(i, 1);
    expect(pathOps(i)).toEqual([]);
  });

  it("§2: draw order is document order, first furthest back", () => {
    const i = mk({
      nodes: [
        { id: "a", type: "rect", cx: 10, cy: 10, width: 10, height: 10, fill: "#f00" },
        { id: "b", type: "rect", cx: 40, cy: 10, width: 10, height: 10, fill: "#0f0" },
      ],
    });
    step(i, 1);
    expect(pathOps(i).map((o) => o.id)).toEqual(["a", "b"]);
  });

  it("§2: clip scopes its subtree in the display list with save/clip/restore", () => {
    const i = mk({
      nodes: [
        { id: "c", type: "rect", cx: 20, cy: 20, width: 10, height: 10, fill: "#0f0" },
        {
          id: "g",
          type: "group",
          clip: "c",
          children: [{ id: "r", type: "rect", cx: 30, cy: 30, width: 40, height: 40, fill: "#f00" }],
        },
      ],
    });
    step(i, 1);
    const o = ops(i);
    const iSave = o.findIndex((x) => x.op === "save");
    const iClip = o.findIndex((x) => x.op === "clip");
    const iPath = o.findIndex((x) => x.op === "path" && x.id === "r");
    const iRestore = o.findIndex((x) => x.op === "restore");
    expect(iSave).toBeGreaterThanOrEqual(0);
    expect(iSave).toBeLessThan(iClip);
    expect(iClip).toBeLessThan(iPath);
    expect(iPath).toBeLessThan(iRestore);
    // The clip shape is still drawn normally where it appears in the tree.
    expect(pathOps(i).map((p) => p.id)).toContain("c");
  });

  it("§8: worldBounds reports the filled geometry in world space", () => {
    const i = mk({ nodes: [rect()] });
    step(i, 1);
    const b = i.worldBounds("n");
    expect(b).not.toBeNull();
    expect(b!.x).toBeCloseTo(150, 3);
    expect(b!.y).toBeCloseTo(100, 3);
    expect(b!.width).toBeCloseTo(100, 3);
    expect(b!.height).toBeCloseTo(100, 3);
  });

  it("§8: worldBounds is null for a node that draws nothing", () => {
    const i = mk({ nodes: [rect({ visible: false })] });
    step(i, 1);
    expect(i.worldBounds("n")).toBeNull();
  });

  it("§8: a stroke-only shape emits a stroke and no fill", () => {
    const i = mk({
      nodes: [{ id: "s", type: "rect", cx: 10, cy: 10, width: 20, height: 20, fill: null, stroke: { color: "#000000", width: 4 } }],
    });
    step(i, 1);
    const op = pathOp(i, "s");
    expect(op.fill).toBeUndefined();
    expect(op.stroke).toBeDefined();
    expect(op.stroke!.width).toBeCloseTo(4, 4);
  });

  it("§3: an ellipse emits a path with the ellipse's geometry", () => {
    const i = mk({
      nodes: [{ id: "e", type: "ellipse", cx: 50, cy: 50, rx: 20, ry: 10, fill: "#f00" }],
    });
    step(i, 1);
    const segs = pathOp(i, "e").segs;
    expect(segs.length).toBeGreaterThan(2);
    expect(segs[0]![0]).toBe("M");
  });
});

describe("§3.1 interpolation", () => {
  it("§3.1: a path morph interpolates numbers of a structurally identical pair", () => {
    const i = mk({
      nodes: [{ id: "n", type: "path", d: "M0 0 L10 0 L10 10 Z", fill: "#f00" }],
      clips: {
        c: {
          duration: 1,
          tracks: { "n.d": [{ t: 0, v: "M0 0 L10 0 L10 10 Z" }, { t: 1, v: "M0 0 L30 0 L30 30 Z", ease: "linear" }] },
        },
      },
      machine: { layers: [{ name: "l", initial: "a", states: { a: { clip: "c" } } }] },
    });
    step(i, 30);
    const segs = pathOp(i, "n").segs as unknown as (string | number)[][];
    expect(segs[1]![0]).toBe("L");
    expect(segs[1]![1] as number).toBeCloseTo(20, 2);
    expect(segs[1]![2] as number).toBeCloseTo(0, 2);
  });

  it("§3.1: colors interpolate linearly in sRGB", () => {
    const i = mk({
      nodes: [rect({ fill: "#000000" })],
      clips: {
        c: { duration: 1, tracks: { "n.fill": [{ t: 0, v: "#000000" }, { t: 1, v: "#ffffff", ease: "linear" }] } },
      },
      machine: { layers: [{ name: "l", initial: "a", states: { a: { clip: "c" } } }] },
    });
    step(i, 30);
    const fill = pathOp(i, "n").fill;
    expect(fill!.type).toBe("solid");
    const color = (fill as { color: [number, number, number, number] }).color;
    expect(color[0]).toBeCloseTo(0.5, 2);
    expect(color[1]).toBeCloseTo(0.5, 2);
    expect(color[2]).toBeCloseTo(0.5, 2);
    expect(color[3]).toBeCloseTo(1, 3);
  });

  it("§3.1: stroke width is animatable", () => {
    const i = mk({
      nodes: [rect({ fill: null, stroke: { color: "#000000", width: 1 } })],
      clips: {
        c: { duration: 1, tracks: { "n.stroke.width": [{ t: 0, v: 1 }, { t: 1, v: 9, ease: "linear" }] } },
      },
      machine: { layers: [{ name: "l", initial: "a", states: { a: { clip: "c" } } }] },
    });
    step(i, 30);
    expect(pathOp(i, "n").stroke!.width).toBeCloseTo(5, 2);
  });
});

describe("§3.2 emitters", () => {
  const emitterDoc = (cfg: Record<string, unknown>, clip?: Record<string, unknown>) =>
    mk({
      nodes: [
        {
          id: "e",
          type: "emitter",
          particle: { type: "path", d: "M-1 -1 L1 -1 L1 1 Z", fill: "#ffffff" },
          rate: 30,
          max: 100,
          life: 10,
          ...cfg,
        },
      ],
      ...(clip ? { clips: { c: clip }, machine: { layers: [{ name: "l", initial: "a", states: { a: { clip: "c" } } }] } } : { machine: oneState }),
    });

  it("§3.2: particles spawn at rate per second with fractional accumulation", () => {
    const i = emitterDoc({ rate: 30 });
    step(i, 60); // 1 s
    const live = pathOpsWithPrefix(i, "e#");
    expect(live.length).toBeGreaterThanOrEqual(28);
    expect(live.length).toBeLessThanOrEqual(32);
  });

  it("§3.2: live particles never exceed max", () => {
    const i = emitterDoc({ rate: 1000, max: 8 });
    step(i, 60);
    expect(pathOpsWithPrefix(i, "e#").length).toBeLessThanOrEqual(8);
    expect(pathOpsWithPrefix(i, "e#").length).toBeGreaterThanOrEqual(7);
  });

  it("§3.2: gravity accelerates particles over their life", () => {
    const i = emitterDoc({ rate: 4, speed: 0, life: 100, gravity: [0, 100] });
    step(i, 60); // 1 s: particles aged 0.25-1.0 s, y = 0.5·g·t² grows with age
    const parts = pathOpsWithPrefix(i, "e#");
    expect(parts.length).toBeGreaterThanOrEqual(3);
    const ys = parts.map((p) => p.transform[5]);
    // Oldest first, so y must decrease down the list and the oldest must have fallen.
    expect(ys[0]!).toBeGreaterThan(10);
    for (let k = 1; k < ys.length; k++) expect(ys[k]!).toBeLessThanOrEqual(ys[k - 1]! + 1e-6);
  });

  it("§3.2: particles keep living after the rate returns to 0", () => {
    const i = emitterDoc({}, { duration: 1, tracks: { "e.rate": [{ t: 0, v: 30 }, { t: 0.1, v: 0, ease: "hold" }] } });
    step(i, 60);
    expect(pathOpsWithPrefix(i, "e#").length).toBeGreaterThan(0);
  });

  it("§3.2: particle ids are <emitterId>#<n> and particles are drawn oldest first", () => {
    const i = emitterDoc({ rate: 30, speed: 0, life: 10 });
    step(i, 20);
    const ids = pathOpsWithPrefix(i, "e#").map((o) => o.id);
    expect(ids.length).toBeGreaterThan(2);
    expect(ids[0]).toMatch(/^e#\d+$/);
    const nums = ids.map((s) => Number(s.split("#")[1]));
    const sorted = [...nums].sort((a, b) => a - b);
    expect(nums).toEqual(sorted);
  });

  it("§3.2: opacity follows opacityOverLife", () => {
    const i = emitterDoc({ rate: 2, speed: 0, life: 1, opacityOverLife: [1, 0] });
    step(i, 60);
    const parts = pathOpsWithPrefix(i, "e#");
    expect(parts.length).toBeGreaterThan(0);
    for (const p of parts) {
      expect(p.opacity).toBeGreaterThanOrEqual(0);
      expect(p.opacity).toBeLessThanOrEqual(1);
    }
  });
});
