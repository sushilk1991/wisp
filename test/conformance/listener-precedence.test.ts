/**
 * Conformance: SPEC §5.3 dynamic listener precedence.
 * Order:
 *   1. front-most shape each listener's target actually hits at that point (later in draw order first)
 *   2. target nearer to that shape in the tree (child beats ancestor)
 *   3. document / listener array order
 *   4. artboard-wide listeners last
 */
import { describe, it, expect, mk, step, events, eventNames } from "./helpers.ts";
import type { Listener } from "../../src/core/types.ts";

function clickAt(inst: ReturnType<typeof mk>, x: number, y: number): void {
  inst.pointerDown(x, y);
  inst.pointerUp(x, y);
  step(inst, 1);
}

describe("§5.3 dynamic listener precedence", () => {
  const headNodes = [
    {
      id: "head",
      type: "group" as const,
      children: [
        { id: "headShape", type: "ellipse" as const, cx: 100, cy: 100, rx: 60, ry: 60, fill: "#ffd0a0" },
        { id: "nose", type: "ellipse" as const, cx: 100, cy: 100, rx: 15, ry: 12, fill: "#e09060" },
        { id: "mouth", type: "ellipse" as const, cx: 100, cy: 130, rx: 20, ry: 8, fill: "#903030" },
      ],
    },
  ];

  it("§5.3: child target beats ancestor group even when ancestor has a later sibling shape", () => {
    const mkDoc = (listeners: Listener[]) =>
      mk({
        nodes: headNodes,
        machine: { layers: [{ name: "l", initial: "a", states: { a: {} } }], listeners },
      });

    // Nose listed after head — nose must still win because it is nearer to the hit shape `nose`
    const i1 = mkDoc([
      { on: "click", target: "head", do: [{ emit: "pat" }] },
      { on: "click", target: "nose", do: [{ emit: "boop" }] },
    ]);
    const e1 = events(i1);
    clickAt(i1, 100, 100);
    expect(eventNames(e1)).toEqual(["boop"]);

    // Clicking outside nose but on headShape hits head
    const e2 = events(i1);
    clickAt(i1, 100, 60);
    expect(eventNames(e2)).toEqual(["pat"]);
  });

  it("§5.3: pass: true bubbles from inner child to ancestor to artboard-wide in exact tree-distance order", () => {
    const i = mk({
      nodes: [
        {
          id: "outer",
          type: "group",
          children: [
            {
              id: "inner",
              type: "group",
              children: [
                { id: "dot", type: "ellipse", cx: 100, cy: 100, rx: 20, ry: 20, fill: "#f00" },
              ],
            },
          ],
        },
      ],
      machine: {
        layers: [{ name: "l", initial: "a", states: { a: {} } }],
        // Deliberately reversed declaration order
        listeners: [
          { on: "click", do: [{ emit: "artboard" }] },
          { on: "click", target: "outer", pass: true, do: [{ emit: "outer" }] },
          { on: "click", target: "inner", pass: true, do: [{ emit: "inner" }] },
          { on: "click", target: "dot", pass: true, do: [{ emit: "dot" }] },
        ],
      },
    });
    const e = events(i);
    clickAt(i, 100, 100);
    expect(eventNames(e)).toEqual(["dot", "inner", "outer", "artboard"]);
  });

  it("§5.3: ranked by the front-most shape ACTUALLY hit, not static max descendant in the group", () => {
    // Draw order: grpA.back (idx 1) < mid (idx 2) < grpA.front (idx 3)
    const i = mk({
      nodes: [
        {
          id: "grpA",
          type: "group",
          children: [
            { id: "back", type: "rect", cx: 100, cy: 100, width: 120, height: 120, fill: "#aaa" },
          ],
        },
        { id: "mid", type: "rect", cx: 100, cy: 100, width: 80, height: 80, fill: "#0a0" },
        {
          id: "grpFront",
          type: "group",
          children: [
            { id: "front", type: "rect", cx: 130, cy: 100, width: 30, height: 30, fill: "#00f" },
          ],
        },
      ],
      machine: {
        layers: [{ name: "l", initial: "a", states: { a: {} } }],
        listeners: [
          { on: "click", target: "grpA", do: [{ emit: "grpA" }] },
          { on: "click", target: "mid", do: [{ emit: "mid" }] },
          { on: "click", target: "grpFront", do: [{ emit: "grpFront" }] },
        ],
      },
    });

    // At (80, 100): hits back & mid, NOT front -> mid (front-most hit) wins
    const e1 = events(i);
    clickAt(i, 80, 100);
    expect(eventNames(e1)).toEqual(["mid"]);

    // At (130, 100): hits back, mid & front -> grpFront wins
    const e2 = events(i);
    clickAt(i, 130, 100);
    expect(eventNames(e2)).toEqual(["grpFront"]);

    // At (50, 100): hits back only -> grpA wins
    const e3 = events(i);
    clickAt(i, 50, 100);
    expect(eventNames(e3)).toEqual(["grpA"]);
  });

  it("§5.3: ties on the same target follow listener document order, and artboard-wide is always last", () => {
    const i = mk({
      nodes: headNodes,
      machine: {
        layers: [{ name: "l", initial: "a", states: { a: {} } }],
        listeners: [
          { on: "click", do: [{ emit: "surface" }] },
          { on: "click", target: "nose", pass: true, do: [{ emit: "nose1" }] },
          { on: "click", target: "nose", pass: true, do: [{ emit: "nose2" }] },
        ],
      },
    });
    const e = events(i);
    clickAt(i, 100, 100);
    expect(eventNames(e)).toEqual(["nose1", "nose2", "surface"]);
  });
});
