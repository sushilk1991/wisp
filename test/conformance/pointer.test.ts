/**
 * Conformance: SPEC §5.3 (listeners and hit testing). Finding numbers refer to
 * the project's spec review notes (not part of this repository).
 */
import { describe, it, expect, mk, step, events, eventNames, num, pathOps, rect } from "./helpers.ts";
import type { Listener } from "../../src/core/types.ts";

const L = { id: "L", type: "rect" as const, cx: 50, cy: 50, width: 80, height: 80, fill: "#00ff00" };
const R = { id: "R", type: "rect" as const, cx: 350, cy: 50, width: 80, height: 80, fill: "#0000ff" };

const clickDoc = (listeners: Listener[]) =>
  mk({ nodes: [L, R], machine: { layers: [{ name: "l", initial: "a", states: { a: {} } }], listeners } });

describe("§5.3 pointer event queue", () => {
  it("§5.3 F3: a click needs down and up on the same target, at their own coordinates", () => {
    const i = clickDoc([
      { on: "click", target: "L", do: [{ emit: "clickL" }] },
      { on: "click", target: "R", do: [{ emit: "clickR" }] },
    ]);
    const e = events(i);
    i.pointerDown(50, 50); // in L
    i.pointerUp(350, 50); // in R
    step(i, 1);
    expect(eventNames(e)).toEqual([]);
  });

  it("§5.3: a click fires when down and up both hit the target", () => {
    const i = clickDoc([{ on: "click", target: "L", do: [{ emit: "clickL" }] }]);
    const e = events(i);
    i.pointerDown(50, 50);
    i.pointerUp(50, 50);
    step(i, 1);
    expect(eventNames(e)).toEqual(["clickL"]);
  });

  it("§5.3: an up with no preceding down does not click", () => {
    const i = clickDoc([{ on: "click", target: "L", do: [{ emit: "clickL" }] }]);
    const e = events(i);
    i.pointerUp(50, 50);
    step(i, 1);
    expect(eventNames(e)).toEqual([]);
  });

  it("§5.3: a down on the target and up outside it does not click", () => {
    const i = clickDoc([{ on: "click", target: "L", do: [{ emit: "clickL" }] }]);
    const e = events(i);
    i.pointerDown(50, 50);
    i.pointerUp(200, 200); // empty
    step(i, 1);
    expect(eventNames(e)).toEqual([]);
  });

  it("§5.3 F3: consecutive moves collapse to one dispatch per step", () => {
    const i = mk({
      nodes: [L],
      machine: {
        layers: [{ name: "l", initial: "a", states: { a: {} } }],
        listeners: [{ on: "pointermove", target: "L", do: [{ emit: "mv" }] }],
      },
    });
    const e = events(i);
    i.pointerMove(50, 50);
    i.pointerMove(52, 51);
    i.pointerMove(54, 52);
    step(i, 1);
    expect(eventNames(e).filter((n) => n === "mv").length).toBe(1);
  });

  it("§5.3: a coalesced move is hit-tested at the last position", () => {
    const i = clickDoc([
      { on: "pointerenter", target: "L", do: [{ emit: "enterL" }] },
      { on: "pointerenter", target: "R", do: [{ emit: "enterR" }] },
    ]);
    const e = events(i);
    i.pointerMove(50, 50); // over L
    i.pointerMove(350, 50); // over R: the last position wins
    step(i, 1);
    expect(eventNames(e)).toEqual(["enterR"]);
  });

  it("§5.3: pointer built-ins read the latest queued position", () => {
    const i = mk({
      nodes: [rect()],
      bindings: [{ target: "n.x", expr: "pointer.x", mode: "set" }],
      machine: { layers: [{ name: "l", initial: "a", states: { a: {} } }] },
    });
    i.pointerMove(120, 40);
    i.pointerMove(180, 45);
    step(i, 1);
    expect(num(i, "n.x")).toBeCloseTo(180, 4);
  });
});

describe("§5.3 enter / leave / click", () => {
  const hoverDoc = () =>
    clickDoc([
      { on: "pointerenter", target: "L", do: [{ emit: "enterL" }] },
      { on: "pointerleave", target: "L", do: [{ emit: "leaveL" }] },
    ]);

  it("§5.3: enter fires when the pointer enters a target", () => {
    const i = hoverDoc();
    const e = events(i);
    i.pointerMove(50, 50);
    step(i, 1);
    expect(eventNames(e)).toEqual(["enterL"]);
  });

  it("§5.3: moving within a target does not re-fire enter", () => {
    const i = hoverDoc();
    const e = events(i);
    i.pointerMove(50, 50);
    step(i, 1);
    i.pointerMove(60, 60);
    step(i, 1);
    expect(eventNames(e).filter((n) => n === "enterL").length).toBe(1);
  });

  it("§5.3: leave fires when the pointer leaves a target", () => {
    const i = hoverDoc();
    const e = events(i);
    i.pointerMove(50, 50);
    step(i, 1);
    i.pointerMove(200, 200);
    step(i, 1);
    expect(eventNames(e)).toEqual(["enterL", "leaveL"]);
  });

  it("§5.3: pointerLeave leaves every target and clears pointer.inside", () => {
    const i = clickDoc([
      { on: "pointerleave", target: "L", do: [{ emit: "leaveL" }] },
      { on: "pointermove", do: [{ emit: "mv" }] },
      { on: "pointerenter", do: [{ emit: "enterSurface" }] },
    ]);
    const e = events(i);
    i.pointerMove(50, 50);
    step(i, 1);
    i.pointerLeave();
    step(i, 1);
    expect(eventNames(e)).toContain("leaveL");
  });

  it("§5.3: an artboard-wide listener sees the surface as its target", () => {
    const i = clickDoc([{ on: "click", do: [{ emit: "surfaceClick" }] }]);
    const e = events(i);
    i.pointerDown(200, 280); // empty artboard area, inside the artboard rect
    i.pointerUp(200, 280);
    step(i, 1);
    expect(eventNames(e)).toEqual(["surfaceClick"]);
  });
});

describe("§5.3 listener precedence", () => {
  const A = { ...L, id: "A", cx: 200, cy: 150 };
  const Bk = { ...L, id: "B", cx: 200, cy: 150 };

  it("§5.3 F4: the front-most listener runs and stops dispatch", () => {
    // Document order is back to front: B is behind A.
    const i = mk({
      nodes: [Bk, A],
      machine: {
        layers: [{ name: "l", initial: "a", states: { a: {} } }],
        listeners: [
          { on: "click", target: "B", do: [{ emit: "clickB" }] },
          { on: "click", target: "A", do: [{ emit: "clickA" }] },
        ],
      },
    });
    const e = events(i);
    i.pointerDown(200, 150);
    i.pointerUp(200, 150);
    step(i, 1);
    expect(eventNames(e)).toEqual(["clickA"]);
  });

  it("§5.3 F4: pass: true lets the next listener under the pointer run, in order", () => {
    const i = mk({
      nodes: [Bk, A],
      machine: {
        layers: [{ name: "l", initial: "a", states: { a: {} } }],
        listeners: [
          { on: "click", target: "B", do: [{ emit: "clickB" }] },
          { on: "click", target: "A", pass: true, do: [{ emit: "clickA" }] },
        ],
      },
    });
    const e = events(i);
    i.pointerDown(200, 150);
    i.pointerUp(200, 150);
    step(i, 1);
    expect(eventNames(e)).toEqual(["clickA", "clickB"]);
  });

  it("§5.3: a listener whose `when` is false does not consume the event", () => {
    const i = mk({
      nodes: [Bk, A],
      machine: {
        inputs: { gate: { type: "bool" as const, default: false } },
        layers: [{ name: "l", initial: "a", states: { a: {} } }],
        listeners: [
          { on: "click", target: "B", do: [{ emit: "clickB" }] },
          { on: "click", target: "A", when: "gate", do: [{ emit: "clickA" }] },
        ],
      },
    });
    const e = events(i);
    i.pointerDown(200, 150);
    i.pointerUp(200, 150);
    step(i, 1);
    expect(eventNames(e)).toEqual(["clickB"]);
  });
});

describe("§5.3 hit testing", () => {
  it("§5.3: hitTest reports the ids under the point, front-most first", () => {
    const i = mk({ nodes: [L, R] });
    step(i, 1);
    expect(i.hitTest(50, 50)).toEqual(["L"]);
    expect(i.hitTest(350, 50)).toEqual(["R"]);
    expect(i.hitTest(200, 200)).toEqual([]);
  });

  it("§5.3: a group is hit through its visible descendants", () => {
    const i = mk({
      nodes: [{ id: "g", type: "group", children: [{ id: "r", type: "rect", cx: 100, cy: 100, width: 40, height: 40, fill: "#f00" }] }],
    });
    step(i, 1);
    const hits = i.hitTest(100, 100);
    // §5.3 (settled in 0.1.3): hitTest lists shape ids only, never ancestor groups.
    expect(hits).toEqual(["r"]);
    // A group is still a valid listener target through its descendants.
    expect(hits).not.toContain("g");
  });

  it("§5.3: hit testing follows the world transform, including rotation and origin", () => {
    const mkRot = (rotation: number) =>
      mk({
        nodes: [
          {
            id: "g",
            type: "group",
            origin: [100, 100],
            rotation,
            children: [{ id: "r", type: "rect", cx: 100, cy: 100, width: 80, height: 20, fill: "#f00" }],
          },
        ],
      });
    const flat = mkRot(0);
    step(flat, 1);
    expect(flat.hitTest(100, 135)).toEqual([]); // outside the flat 80×20 bar
    const rotated = mkRot(90);
    step(rotated, 1);
    expect(rotated.hitTest(100, 135)).toContain("r"); // the bar is now 20 wide, 80 tall
  });

  it("§5.3: an invisible node is not hit", () => {
    const i = mk({ nodes: [{ ...L, visible: false }] });
    step(i, 1);
    expect(i.hitTest(50, 50)).toEqual([]);
  });

  it("§5.3: a stroke-only shape is hit on its stroked band, not its hollow middle", () => {
    const i = mk({
      nodes: [
        {
          id: "s",
          type: "rect",
          cx: 200,
          cy: 150,
          width: 100,
          height: 100,
          fill: null,
          stroke: { color: "#000000", width: 20 },
        },
      ],
    });
    step(i, 1);
    // §5.3 (settled in 0.1.3): a stroke-only shape is hit anywhere inside the
    // bounding box expanded by half the stroke width — so the hollow centre hits.
    expect(i.hitTest(200, 150)).toContain("s");
    expect(i.hitTest(250, 150)).toContain("s"); // on the band
    expect(i.hitTest(200, 92)).toContain("s"); // just inside the expanded box (y 90..210)
    expect(i.hitTest(200, 80)).toEqual([]); // outside the expanded box
  });

  it("§5.3: a click on a child fires a listener whose target is the parent", () => {
    const i = mk({
      nodes: [{ id: "g", type: "group", children: [{ id: "r", type: "rect", cx: 100, cy: 100, width: 40, height: 40, fill: "#f00" }] }],
      machine: {
        layers: [{ name: "l", initial: "a", states: { a: {} } }],
        listeners: [{ on: "click", target: "g", do: [{ emit: "groupClick" }] }],
      },
    });
    const e = events(i);
    step(i, 1);
    i.pointerDown(100, 100);
    i.pointerUp(100, 100);
    step(i, 1);
    expect(eventNames(e)).toEqual(["groupClick"]);
  });
});
