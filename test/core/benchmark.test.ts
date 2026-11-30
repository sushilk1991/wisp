import { describe, expect, it } from "vitest";
import { createInstance, parse } from "../../src/core/index.ts";
import type { Node, WispDoc } from "../../src/core/types.ts";

function buildSixtyNodeDoc(): WispDoc {
  const children: Node[] = [];
  // Create 5 groups × 11 shapes = 55 shapes + 5 groups + 1 emitter = 61 nodes!
  for (let g = 0; g < 5; g++) {
    const groupChildren: Node[] = [];
    for (let i = 0; i < 11; i++) {
      const idx = g * 11 + i;
      const cx = 60 + (idx % 10) * 32;
      const cy = 60 + Math.floor(idx / 10) * 50;
      if (i % 3 === 0) {
        groupChildren.push({
          id: `path_${idx}`,
          type: "path",
          origin: [cx, cy],
          d: `M ${cx - 12} ${cy} Q ${cx} ${cy - 14} ${cx + 12} ${cy} Q ${cx} ${cy + 14} ${cx - 12} ${cy} Z`,
          fill: "$accent",
          stroke: { color: "$ink", width: 2 },
        });
      } else if (i % 3 === 1) {
        groupChildren.push({
          id: `ell_${idx}`,
          type: "ellipse",
          origin: [cx, cy],
          cx,
          cy,
          rx: 12,
          ry: 10,
          fill: "$skin",
        });
      } else {
        groupChildren.push({
          id: `rect_${idx}`,
          type: "rect",
          origin: [cx, cy],
          cx,
          cy,
          width: 20,
          height: 16,
          radius: 4,
          fill: "$cloth",
        });
      }
    }
    children.push({
      id: `grp_${g}`,
      type: "group",
      origin: [200, 200],
      children: groupChildren,
    });
  }

  children.push({
    id: "sparks",
    type: "emitter",
    origin: [200, 200],
    rate: 25,
    max: 32,
    life: [0.4, 0.8],
    speed: [30, 80],
    angle: [0, 360],
    gravity: [0, 120],
    particle: { type: "ellipse", rx: 3, ry: 3, fill: "$accent" },
  });

  const raw = {
    wisp: "0.1",
    name: "bench-61-nodes",
    artboard: { width: 400, height: 400, background: "#fafafa" },
    palette: { skin: "#ffd7c2", accent: "#ff6688", cloth: "#6699ff", ink: "#222" },
    nodes: children,
    clips: {
      idle: {
        duration: 2,
        loop: "loop",
        tracks: {
          "grp_0.rotation": [
            { t: 0, v: -6 },
            { t: 1, v: 6 },
            { t: 2, v: -6 },
          ],
          "grp_1.y": [
            { t: 0, v: -4 },
            { t: 1, v: 4 },
            { t: 2, v: -4 },
          ],
          "path_0.d": [
            { t: 0, v: "M 48 60 Q 60 46 72 60 Q 60 74 48 60 Z" },
            { t: 1, v: "M 48 60 Q 60 38 72 60 Q 60 82 48 60 Z" },
            { t: 2, v: "M 48 60 Q 60 46 72 60 Q 60 74 48 60 Z" },
          ],
          "ell_1.fill": [
            { t: 0, v: "$skin" },
            { t: 1, v: "$accent" },
            { t: 2, v: "$skin" },
          ],
        },
        osc: {
          "grp_2.rotation": { amp: 4, freq: 0.7 },
          "grp_3.y": { wave: "noise", amp: 3, freq: 0.5 },
          "grp_4.scale": { amp: 0.04, freq: 0.6 },
        },
      },
      excited: {
        duration: 1,
        loop: "loop",
        osc: {
          "grp_0.y": { amp: 8, freq: 2.5 },
          "grp_1.rotation": { amp: 10, freq: 2.0 },
        },
      },
    },
    machine: {
      inputs: { boost: { type: "bool", default: false } },
      layers: [
        {
          name: "base",
          initial: "idle",
          states: { idle: { clip: "idle" }, excited: { clip: "excited" } },
          transitions: [
            { from: "idle", to: "excited", when: "boost", duration: 0.25 },
            { from: "excited", to: "idle", when: "!boost", duration: 0.25 },
          ],
        },
      ],
    },
    bindings: [
      { target: "grp_0.x", expr: 'lookX("grp_0", 12, 180)', spring: { smooth: 0.12 } },
      { target: "grp_0.y", expr: 'lookY("grp_0", 8, 180)', spring: { smooth: 0.12 } },
      { target: "grp_1.rotation", expr: 'lookX("grp_1", 10, 200)', spring: { stiffness: 160, damping: 20 } },
      { target: "ell_1.x", expr: 'lookX("ell_1", 6, 120)', spring: { smooth: 0.08 } },
      { target: "ell_1.y", expr: 'lookY("ell_1", 6, 120)', spring: { smooth: 0.08 } },
    ],
  };

  const res = parse(raw);
  expect(res.diagnostics, JSON.stringify(res.diagnostics)).toEqual([]);
  return res.doc!;
}

describe("benchmark — 60+ node document performance", () => {
  it("runs advance(1/60) + displayList() in well under 1 ms per frame on average", () => {
    const doc = buildSixtyNodeDoc();
    const inst = createInstance(doc, { seed: 1 });

    // Warm up JIT and emitter pool
    for (let i = 0; i < 60; i++) {
      inst.pointerMove(100 + (i % 200), 150 + (i % 100));
      inst.advance(1 / 60);
      inst.displayList();
    }

    const frames = 600;
    const t0 = performance.now();
    for (let i = 0; i < frames; i++) {
      if (i % 10 === 0) inst.pointerMove(50 + ((i * 7) % 300), 80 + ((i * 5) % 240));
      if (i === 150) inst.setInput("boost", true);
      if (i === 300) inst.setInput("boost", false);
      inst.advance(1 / 60);
      const dl = inst.displayList();
      if (dl.ops.length === 0) throw new Error("unexpected empty display list");
    }
    const elapsedMs = performance.now() - t0;
    const avgMs = elapsedMs / frames;

    // Must be well under 1 ms per frame!
    expect(avgMs).toBeLessThan(1.0);
  });
});
