/**
 * Conformance: SPEC 0.1.4 errata —
 * - Item 1 (§6): `pointer.present` (first pointer event until `pointerLeave()`)
 *   and `pointer.inside` (present AND within the artboard rectangle); after
 *   `pointerLeave()` both are false, x/y keep their last values, and
 *   `pointer.idle` keeps counting.
 * - Item 4 (§7): bindings never accumulate across steps (each step starts from
 *   the layer output; only springs carry state).
 */
import { describe, it, expect, mk, step, num, rect, layer, DT } from "./helpers.ts";

const oneState = { layers: [{ name: "l", initial: "a", states: { a: {} } }] };

describe("§6 errata 0.1.4: pointer.present and pointer.inside", () => {
  const probeDoc = () =>
    mk({
      artboard: { width: 400, height: 300 },
      nodes: [
        rect({ id: "pres" }),
        rect({ id: "ins" }),
        rect({ id: "pos" }),
        rect({ id: "idl" }),
      ],
      bindings: [
        { target: "pres.x", expr: "pointer.present ? 1 : 0", mode: "set" },
        { target: "ins.x", expr: "pointer.inside ? 1 : 0", mode: "set" },
        { target: "pos.x", expr: "pointer.x", mode: "set" },
        { target: "pos.y", expr: "pointer.y", mode: "set" },
        { target: "idl.x", expr: "pointer.idle", mode: "set" },
      ],
      machine: oneState,
    });

  it("§6: before any pointer event, present and inside are false, x/y are center, idle is large", () => {
    const i = probeDoc();
    i.advance(0);
    expect(num(i, "pres.x")).toBe(0);
    expect(num(i, "ins.x")).toBe(0);
    expect(num(i, "pos.x")).toBeCloseTo(200, 4);
    expect(num(i, "pos.y")).toBeCloseTo(150, 4);
    expect(num(i, "idl.x")).toBeGreaterThanOrEqual(1e8);
  });

  it("§6: inside the artboard rectangle (including edges), both present and inside are true", () => {
    const i = probeDoc();
    i.pointerMove(100, 120);
    step(i, 1);
    expect(num(i, "pres.x")).toBe(1);
    expect(num(i, "ins.x")).toBe(1);
    expect(num(i, "pos.x")).toBeCloseTo(100, 4);
    expect(num(i, "pos.y")).toBeCloseTo(120, 4);

    // Exact boundary corners are within [0..width] × [0..height]
    i.pointerMove(0, 0);
    step(i, 1);
    expect(num(i, "pres.x")).toBe(1);
    expect(num(i, "ins.x")).toBe(1);

    i.pointerMove(400, 300);
    step(i, 1);
    expect(num(i, "pres.x")).toBe(1);
    expect(num(i, "ins.x")).toBe(1);
  });

  it("§6: outside the artboard rectangle, pointer.present is true and pointer.inside is false", () => {
    const i = probeDoc();
    for (const [x, y] of [
      [-10, 150],
      [410, 150],
      [200, -5],
      [200, 305],
    ]) {
      i.pointerMove(x, y);
      step(i, 1);
      expect(num(i, "pres.x")).toBe(1);
      expect(num(i, "ins.x")).toBe(0);
      expect(num(i, "pos.x")).toBeCloseTo(x, 4);
      expect(num(i, "pos.y")).toBeCloseTo(y, 4);
    }
  });

  it("§6: pointerDown and pointerUp update pointer.present and pointer.inside by artboard bounds", () => {
    const i = probeDoc();
    i.pointerDown(-20, 50);
    step(i, 1);
    expect(num(i, "pres.x")).toBe(1);
    expect(num(i, "ins.x")).toBe(0);

    i.pointerUp(200, 150);
    step(i, 1);
    expect(num(i, "pres.x")).toBe(1);
    expect(num(i, "ins.x")).toBe(1);

    // Touch end (pointerUp) is never a leave — present stays true
    i.pointerUp(450, 150);
    step(i, 1);
    expect(num(i, "pres.x")).toBe(1);
    expect(num(i, "ins.x")).toBe(0);
  });

  it("§6: after pointerLeave(), present and inside are false, x/y keep last values, and idle keeps counting", () => {
    const i = probeDoc();
    i.pointerMove(320, 90);
    step(i, 1);
    expect(num(i, "pres.x")).toBe(1);
    expect(num(i, "ins.x")).toBe(1);
    expect(num(i, "idl.x")).toBeCloseTo(0, 6);

    // Advance without moving so idle starts ticking
    step(i, 6); // 0.1s
    const idleBeforeLeave = num(i, "idl.x");
    expect(idleBeforeLeave).toBeCloseTo(6 * DT, 4);

    // Leave: x/y stay at (320, 90), present & inside become false, idle continues from 0.1s
    i.pointerLeave();
    step(i, 6); // +0.1s => 0.2s total
    expect(num(i, "pres.x")).toBe(0);
    expect(num(i, "ins.x")).toBe(0);
    expect(num(i, "pos.x")).toBeCloseTo(320, 4);
    expect(num(i, "pos.y")).toBeCloseTo(90, 4);
    expect(num(i, "idl.x")).toBeCloseTo(12 * DT, 4);

    // Returning outside the artboard restores present (not inside) and resets idle
    i.pointerMove(450, 90);
    step(i, 1);
    expect(num(i, "pres.x")).toBe(1);
    expect(num(i, "ins.x")).toBe(0);
    expect(num(i, "idl.x")).toBeCloseTo(0, 6);
  });

  it("§6: transition guards can use pointer.present independently of artboard bounds", () => {
    const i = mk({
      artboard: { width: 400, height: 300 },
      machine: {
        layers: [
          layer(
            { away: {}, here: {} },
            {
              transitions: [
                { from: "away", to: "here", when: "pointer.present" },
                { from: "here", to: "away", when: "!pointer.present" },
              ],
            },
          ),
        ],
      },
    });
    step(i, 2);
    expect(i.states().l).toBe("away");

    // Pointer arrives outside the artboard (e.g. over page controls in window mode)
    i.pointerMove(520, 100);
    step(i, 1);
    expect(i.states().l).toBe("here");

    // Stays "here" while moving outside artboard
    i.pointerMove(-50, 200);
    step(i, 5);
    expect(i.states().l).toBe("here");

    // Only transitions back to "away" when pointerLeave() is called
    i.pointerLeave();
    step(i, 1);
    expect(i.states().l).toBe("away");
  });
});

describe("§7 errata 0.1.4: bindings never accumulate across steps", () => {
  it("§7: an add binding applies to the fresh layer output every step and never drifts", () => {
    const i = mk({
      nodes: [rect({ id: "n", x: 25 })],
      bindings: [{ target: "n.x", expr: "10", mode: "add" }],
      machine: oneState,
    });
    step(i, 1);
    expect(num(i, "n.x")).toBeCloseTo(35, 5);
    step(i, 60);
    expect(num(i, "n.x")).toBeCloseTo(35, 5);
  });

  it("§7: a mul binding never compounds across steps", () => {
    const i = mk({
      nodes: [rect({ id: "n", scaleX: 1.5 })],
      bindings: [{ target: "n.scaleX", expr: "2", mode: "mul" }],
      machine: oneState,
    });
    step(i, 1);
    expect(num(i, "n.scaleX")).toBeCloseTo(3, 5);
    step(i, 60);
    expect(num(i, "n.scaleX")).toBeCloseTo(3, 5);
  });

  it("§7: an add binding over a clip tracks the clip output plus the offset without accumulating", () => {
    const i = mk({
      nodes: [rect({ id: "n", x: 0 })],
      clips: {
        slide: { duration: 1, loop: "once", tracks: { "n.x": [{ t: 0, v: 0 }, { t: 1, v: 100, ease: "linear" }] } },
      },
      bindings: [{ target: "n.x", expr: "15", mode: "add" }],
      machine: { layers: [{ name: "l", initial: "a", states: { a: { clip: "slide" } } }] },
    });
    step(i, 30); // t = 0.5 -> clip 50 + binding 15 = 65
    expect(num(i, "n.x")).toBeCloseTo(65, 3);
    step(i, 30); // t = 1.0 -> clip 100 + binding 15 = 115
    expect(num(i, "n.x")).toBeCloseTo(115, 3);
    step(i, 30); // clip held at 100 -> still 115, never grows
    expect(num(i, "n.x")).toBeCloseTo(115, 3);
  });

  it("§7: a self-referencing add binding via prop() starts from layer output each step, not prior step total", () => {
    const i = mk({
      nodes: [rect({ id: "n", x: 20 })],
      bindings: [{ target: "n.x", expr: 'prop("n.x") * 0.5', mode: "add" }],
      machine: oneState,
    });
    // Each step starts from rest (20), reads prop("n.x") = 20, adds 10 -> 30 every step
    step(i, 1);
    expect(num(i, "n.x")).toBeCloseTo(30, 5);
    step(i, 30);
    expect(num(i, "n.x")).toBeCloseTo(30, 5);
  });
});
