/**
 * Conformance: SPEC 0.1.6 errata (from the fresh-agent authoring proof) —
 * - Item 1 (§6): `aimX("node", targetX, targetY, maxOffset, falloff)` / `aimY(...)`
 *   matches `lookX/lookY` bit-for-bit when aimed at `(pointer.x, pointer.y)` and
 *   aims at arbitrary artboard coordinates or another node's `wx/wy`.
 * - Item 2 (§3.2): `emitter.colors` assigns each spawned particle a seeded solid
 *   fill from the list, replacing `particle.fill`, deterministic per seed.
 * - Item 3 (§11): `L211` is document-level, reported at most once, only when no
 *   layer's initial state plays a looping clip or oscillator and there are no bindings.
 */
import { describe, it, expect, mk, step, num, pathOps, rect } from "./helpers.ts";
import { parse, lint } from "../../src/core/index.ts";
import type { WispDoc } from "../../src/core/types.ts";

describe("§6 errata 0.1.6: aimX and aimY", () => {
  it("§6: lookX(n, m, f) equals aimX(n, pointer.x, pointer.y, m, f) exactly (and Y)", () => {
    const i = mk({
      nodes: [
        rect({ id: "eye", origin: [200, 150] }),
        rect({ id: "lx" }),
        rect({ id: "ly" }),
        rect({ id: "ax" }),
        rect({ id: "ay" }),
      ],
      bindings: [
        { target: "lx.x", expr: 'lookX("eye", 14, 180)', mode: "set" },
        { target: "ly.y", expr: 'lookY("eye", 14, 180)', mode: "set" },
        { target: "ax.x", expr: 'aimX("eye", pointer.x, pointer.y, 14, 180)', mode: "set" },
        { target: "ay.y", expr: 'aimY("eye", pointer.x, pointer.y, 14, 180)', mode: "set" },
      ],
    });

    for (const [px, py] of [
      [200, 150],
      [260, 190],
      [50, 30],
      [420, 280],
    ]) {
      i.pointerMove(px, py);
      step(i, 1);
      expect(num(i, "ax.x")).toBe(num(i, "lx.x"));
      expect(num(i, "ay.y")).toBe(num(i, "ly.y"));
    }
  });

  it("§6: aimX/aimY aim toward an arbitrary point or another node's wx/wy within maxOffset", () => {
    const i = mk({
      nodes: [
        rect({ id: "eye", origin: [100, 100] }),
        rect({ id: "ball", origin: [100, 100], x: 120, y: 90 }), // world origin (220, 190) -> dx=120, dy=90, dist=150
        rect({ id: "pupil" }),
      ],
      bindings: [
        { target: "pupil.x", expr: 'aimX("eye", wx("ball"), wy("ball"), 10, 150)', mode: "set" },
        { target: "pupil.y", expr: 'aimY("eye", wx("ball"), wy("ball"), 10, 150)', mode: "set" },
      ],
    });
    // Step twice so wx/wy reflects ball's world transform
    step(i, 2);
    // dist = 150 == falloff => smoothstep = 1 => vector length = 10 along (120/150, 90/150) = (0.8, 0.6)
    expect(num(i, "pupil.x")).toBeCloseTo(8, 5);
    expect(num(i, "pupil.y")).toBeCloseTo(6, 5);
  });

  it("§6: unknown node id in aimX/aimY fails validation with E112", () => {
    const res = parse({
      wisp: "0.1",
      name: "bad-aim",
      artboard: { width: 200, height: 200 },
      nodes: [rect({ id: "a" })],
      bindings: [{ target: "a.x", expr: 'aimX("missingNode", 10, 20, 5, 100)' }],
    });
    expect(res.diagnostics.some((d) => d.code === "E112")).toBe(true);
  });
});

describe("§3.2 errata 0.1.6: emitter colors", () => {
  const confettiDoc = () => ({
    wisp: "0.1" as const,
    name: "confetti",
    artboard: { width: 300, height: 300 },
    palette: { gold: "#ffd166" },
    nodes: [
      {
        id: "burst",
        type: "emitter" as const,
        rate: 30,
        max: 32,
        life: 2,
        speed: 40,
        angle: [0, 360] as [number, number],
        colors: ["#ff0000", "#00ff00", "$gold"],
        particle: { type: "rect" as const, width: 8, height: 8, fill: "#0000ff" },
      },
    ],
  });

  it("§3.2: each spawned particle picks a solid fill from emitter.colors (replacing particle.fill), deterministically", () => {
    const a = mk(confettiDoc(), { seed: 7 });
    const b = mk(confettiDoc(), { seed: 7 });
    step(a, 45);
    step(b, 45);

    const opsA = pathOps(a);
    const opsB = pathOps(b);
    expect(opsA.length).toBeGreaterThanOrEqual(10);
    expect(opsA.length).toBe(opsB.length);

    const allowed = new Set(["1,0,0,1", "0,1,0,1", `${255 / 255},${209 / 255},${102 / 255},1`]);
    const seen = new Set<string>();

    for (let idx = 0; idx < opsA.length; idx++) {
      const fa = opsA[idx]!.fill;
      const fb = opsB[idx]!.fill;
      expect(fa?.type).toBe("solid");
      expect(fb?.type).toBe("solid");
      if (fa?.type === "solid" && fb?.type === "solid") {
        // Deterministic across identical seeds
        expect(fa.color).toEqual(fb.color);
        // Never the fallback particle fill (#0000ff)
        expect(fa.color).not.toEqual([0, 0, 1, 1]);
        const key = fa.color.join(",");
        expect(allowed.has(key)).toBe(true);
        seen.add(key);
      }
    }
    // With >= 10 particles across 3 colors, multiple palette colors appear
    expect(seen.size).toBeGreaterThanOrEqual(2);
  });

  it("§3.2: invalid or empty emitter.colors fails validation", () => {
    const empty = parse({
      wisp: "0.1",
      name: "empty-colors",
      artboard: { width: 100, height: 100 },
      nodes: [
        {
          id: "e",
          type: "emitter",
          life: 1,
          colors: [],
          particle: { type: "ellipse", rx: 3, ry: 3, fill: "#fff" },
        },
      ],
    });
    expect(empty.diagnostics.some((d) => d.code === "E103")).toBe(true);

    const badColor = parse({
      wisp: "0.1",
      name: "bad-color",
      artboard: { width: 100, height: 100 },
      nodes: [
        {
          id: "e",
          type: "emitter",
          life: 1,
          colors: ["#ff0000", "$nope"],
          particle: { type: "ellipse", rx: 3, ry: 3, fill: "#fff" },
        },
      ],
    });
    expect(badColor.diagnostics.some((d) => d.code === "E113")).toBe(true);
  });
});

describe("§11 errata 0.1.6: document-level L211", () => {
  const parseDoc = (raw: unknown): WispDoc => {
    const res = parse(raw);
    expect(res.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    return res.doc!;
  };

  it("§11: does NOT report L211 when one layer has an initial looping clip even if other layers start in rest", () => {
    const doc = parseDoc({
      wisp: "0.1",
      name: "multi-layer-life",
      artboard: { width: 200, height: 200 },
      nodes: [rect({ id: "body" })],
      clips: {
        breathe: {
          duration: 2,
          loop: "loop",
          tracks: { "body.y": [{ t: 0, v: 0 }, { t: 1, v: 4 }, { t: 2, v: 0 }] },
        },
      },
      machine: {
        layers: [
          { name: "breath", initial: "on", states: { on: { clip: "breathe" } } },
          { name: "mood", initial: "rest", states: { rest: {} } },
          { name: "reaction", initial: "idle", states: { idle: {} } },
        ],
      },
    });
    expect(lint(doc).filter((d) => d.code === "L211")).toHaveLength(0);
  });

  it("§11: does NOT report L211 when there are bindings even with no looping clip", () => {
    const doc = parseDoc({
      wisp: "0.1",
      name: "binding-life",
      artboard: { width: 200, height: 200 },
      nodes: [rect({ id: "eye", origin: [100, 100] })],
      bindings: [{ target: "eye.x", expr: 'lookX("eye", 8, 120)', spring: { smooth: 0.1 } }],
      machine: {
        layers: [{ name: "mood", initial: "rest", states: { rest: {} } }],
      },
    });
    expect(lint(doc).filter((d) => d.code === "L211")).toHaveLength(0);
  });

  it("§11: reports L211 exactly ONCE when no initial state plays a looping clip/oscillator and there are no bindings", () => {
    const doc = parseDoc({
      wisp: "0.1",
      name: "no-life",
      artboard: { width: 200, height: 200 },
      nodes: [rect({ id: "a" })],
      clips: {
        oneShot: { duration: 1, loop: "once", tracks: { "a.x": [{ t: 0, v: 0 }, { t: 1, v: 10 }] } },
      },
      machine: {
        layers: [
          { name: "l1", initial: "s1", states: { s1: { clip: "oneShot" } } },
          { name: "l2", initial: "rest", states: { rest: {} } },
        ],
      },
    });
    const l211s = lint(doc).filter((d) => d.code === "L211");
    expect(l211s).toHaveLength(1);
    expect(l211s[0]!.severity).toBe("info");
  });
});

describe("§4 easing overshoot extrapolation (parity ruling)", () => {
  it("§4: a number track with ease outBack exceeds its target mid-segment (no clamping of eased factor)", () => {
    const i = mk({
      nodes: [rect({ id: "n", x: 0 })],
      clips: {
        pop: {
          duration: 1,
          loop: "once",
          tracks: {
            "n.x": [
              { t: 0, v: 0 },
              { t: 1, v: 100, ease: "outBack" },
            ],
          },
        },
      },
      machine: {
        layers: [{ name: "l", initial: "a", states: { a: { clip: "pop" } } }],
      },
    });
    // At t = 0.5, outBack(0.5) = 1 + 2.70158 * (-0.5)^3 + 1.70158 * (-0.5)^2 = 1.0876975
    step(i, 30);
    expect(num(i, "n.x")).toBeGreaterThan(105);
    expect(num(i, "n.x")).toBeCloseTo(108.76975, 3);
    // Ends cleanly at target
    step(i, 30);
    expect(num(i, "n.x")).toBeCloseTo(100, 5);
  });

  it("§4: color channels are clamped to 0..1 after extrapolating an overshooting ease", () => {
    const i = mk({
      nodes: [rect({ id: "c", fill: "#000000" })],
      clips: {
        flash: {
          duration: 1,
          loop: "once",
          tracks: {
            "c.fill": [
              { t: 0, v: "#000000" },
              { t: 1, v: "#ffffff", ease: "outBack" },
            ],
          },
        },
      },
      machine: {
        layers: [{ name: "l", initial: "a", states: { a: { clip: "flash" } } }],
      },
    });
    step(i, 30);
    const fill = pathOps(i)[0]!.fill;
    expect(fill?.type).toBe("solid");
    if (fill?.type === "solid") {
      for (const ch of fill.color) {
        expect(ch).toBeGreaterThanOrEqual(0);
        expect(ch).toBeLessThanOrEqual(1);
      }
      expect(fill.color[0]).toBe(1);
    }
  });
});
