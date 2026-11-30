/**
 * Conformance: SPEC 0.1.7 (from the independent review) —
 * - #1 (§5.2): continuous `mix()` state weights through interruptions (A->B->A->C).
 * - #4 (§5.3): `click` requires the immediately preceding `down` to hit the target.
 * - #5 (§5.3): `pointerenter`/`pointerleave` ordered by front-most hit shape, nearest target on ties.
 * - §4: `blend` states emit no clip events.
 * - §17: `__proto__` / `constructor` names in poses/clips/inputs do not affect behavior or Object.prototype.
 * - §17: engine limits (`E170` for tree depth / keyframes / layers, `E150` for expression length/depth).
 */
import { describe, it, expect, mk, step, events, eventNames, num, rect } from "./helpers.ts";
import { parse, createInstance } from "../../src/core/index.ts";

describe("§5.2 review 0.1.7: continuous mix() weights through interruptions", () => {
  it("§5.2: A->B->A->C preserves per-state weights without jumping, matching interpolated pose", () => {
    const i = mk({
      nodes: [rect({ id: "n" })],
      poses: { b: { "n.x": 100 } },
      machine: {
        inputs: {
          go: { type: "trigger" },
          back: { type: "trigger" },
          again: { type: "trigger" },
        },
        layers: [
          {
            name: "main",
            initial: "a",
            states: { a: {}, b: { pose: "b" }, c: {} },
            transitions: [
              { from: "a", to: "b", when: "go", duration: 1, ease: "linear" },
              { from: "b", to: "a", when: "back", duration: 1, ease: "linear" },
              { from: "a", to: "c", when: "again", duration: 1, ease: "linear" },
            ],
          },
        ],
      },
      bindings: [{ target: "n.y", mode: "set", expr: '100 * mix("main", "b")' }],
    });

    // A -> B (0.25s into 1s linear fade): both pose and mix("main","b") = 25
    i.fire("go");
    i.advance(0.125); // firing step (w = 0)
    i.advance(0.25);  // w = 0.25
    expect(num(i, "n.x")).toBeCloseTo(25, 6);
    expect(num(i, "n.y")).toBeCloseTo(25, 6);

    // Interrupt B -> A: advances 0.125 -> 0.375, then snapshots {a: 0.625, b: 0.375} at w = 0
    i.fire("back");
    i.advance(0.125);
    expect(num(i, "n.x")).toBeCloseTo(37.5, 6);
    expect(num(i, "n.y")).toBeCloseTo(37.5, 6);

    // Interrupt A -> C: advances 0.125 into B->A -> b weight = 0.375 * 0.875 = 0.328125, then snapshots
    i.fire("again");
    i.advance(0.125);
    expect(num(i, "n.x")).toBeCloseTo(32.8125, 6);
    expect(num(i, "n.y")).toBeCloseTo(32.8125, 6);

    // Advance 0.5s (two MAX_DT=0.25s steps) into A->C -> b weight decays smoothly to 0.328125 * 0.5 = 0.1640625
    i.advance(0.25);
    i.advance(0.25);
    expect(num(i, "n.x")).toBeCloseTo(16.40625, 6);
    expect(num(i, "n.y")).toBeCloseTo(16.40625, 6);
  });
});

describe("§5.3 review 0.1.7: click press reset & enter/leave front-most ordering", () => {
  it("§5.3: a later pointerDown off-target clears the earlier press so up on target does not click", () => {
    const i = mk({
      nodes: [rect({ id: "n", cx: 40, cy: 40, width: 20, height: 20 })],
      machine: {
        layers: [],
        listeners: [{ on: "click", target: "n", do: [{ emit: "clicked" }] }],
      },
    });
    const evs = events(i);
    i.pointerDown(40, 40);
    i.pointerDown(90, 90);
    i.pointerUp(40, 40);
    step(i, 1);
    expect(eventNames(evs)).toEqual([]);
  });

  it("§5.3: pointerleave orders targets by front-most last hit shape (group via front child B beats child A)", () => {
    const i = mk({
      nodes: [
        {
          id: "g",
          type: "group",
          children: [
            rect({ id: "a", cx: 40, cy: 40, width: 20, height: 20 }),
            rect({ id: "b", cx: 40, cy: 40, width: 20, height: 20 }),
          ],
        },
      ],
      machine: {
        layers: [],
        listeners: [
          { on: "pointerenter", target: "g", do: [{ emit: "enter-g" }] },
          { on: "pointerenter", target: "a", do: [{ emit: "enter-a" }] },
          { on: "pointerleave", target: "g", do: [{ emit: "leave-g" }] },
          { on: "pointerleave", target: "a", do: [{ emit: "leave-a" }] },
        ],
      },
    });
    const evs = events(i);
    i.pointerMove(40, 40);
    step(i, 1);
    expect(eventNames(evs)).toEqual(["enter-g", "enter-a"]);

    // Explicit pointerLeave(): g was hit through front-most b, so g leaves before a
    i.pointerLeave();
    step(i, 1);
    expect(eventNames(evs)).toEqual(["enter-g", "enter-a", "leave-g", "leave-a"]);

    // Coordinate move-out: same front-most ordering
    i.pointerMove(40, 40);
    step(i, 1);
    i.pointerMove(95, 95);
    step(i, 1);
    expect(eventNames(evs).slice(-2)).toEqual(["leave-g", "leave-a"]);
  });
});

describe("§4 review 0.1.7: blend states emit no clip events", () => {
  it("§4: a blend state emits no clip events even when pinned to a clip endpoint", () => {
    const i = mk({
      nodes: [rect({ id: "n" })],
      clips: {
        c0: {
          duration: 1,
          loop: "loop",
          tracks: { "n.x": [{ t: 0, v: 0 }, { t: 1, v: 10 }] },
          events: [{ t: 0.1, name: "ev0" }],
        },
        c1: {
          duration: 1,
          loop: "loop",
          tracks: { "n.x": [{ t: 0, v: 0 }, { t: 1, v: 20 }] },
          events: [{ t: 0.1, name: "ev1" }],
        },
      },
      machine: {
        inputs: { w: { type: "number", default: 0 } },
        layers: [
          {
            name: "main",
            initial: "blended",
            states: {
              blended: {
                blend: {
                  input: "w",
                  clips: [
                    { clip: "c0", at: 0 },
                    { clip: "c1", at: 1 },
                  ],
                },
              },
            },
          },
        ],
      },
    });
    const evs = events(i);
    step(i, 30); // 0.5 s past t = 0.1
    i.setInput("w", 1);
    step(i, 30);
    expect(eventNames(evs)).toEqual([]);
  });
});

describe("§17 review 0.1.7: prototype-safe names and engine limits", () => {
  it("§17: __proto__ as a pose, clip, and input name works safely without polluting Object.prototype", () => {
    // Use computed property keys so JSON.stringify emits real "__proto__" own properties
    const json = JSON.stringify({
      wisp: "0.1",
      name: "proto-names",
      artboard: { width: 100, height: 100 },
      nodes: [rect({ id: "n" })],
      poses: { ["__proto__"]: { "n.x": 42 } },
      clips: {
        ["__proto__"]: {
          duration: 1,
          loop: "once",
          poses: [{ t: 0, pose: "__proto__" }],
        },
      },
      machine: {
        inputs: { ["__proto__"]: { type: "number", default: 5 } },
        layers: [
          {
            name: "main",
            initial: "s",
            states: { s: { clip: "__proto__" } },
          },
        ],
      },
      bindings: [{ target: "n.y", mode: "set", expr: "__proto__" }],
    });
    expect(json).toContain('"__proto__"');

    const parsed = parse(json);
    expect(parsed.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(parsed.doc).toBeDefined();
    expect(Object.prototype.hasOwnProperty.call(Object.prototype, "n.x")).toBe(false);

    const inst = createInstance(parsed.doc!);
    step(inst, 1);
    expect(num(inst, "n.x")).toBeCloseTo(42, 4);
    expect(num(inst, "n.y")).toBeCloseTo(5, 4);
  });

  it("§17: enforces tree depth limit (> 64) and keyframe-per-track limit (> 10,000) with E170", () => {
    // Tree depth 65 > 64 -> E170
    let deep: Record<string, unknown> = rect({ id: "leaf" });
    for (let d = 0; d < 64; d++) {
      deep = { id: `g${d}`, type: "group", children: [deep] };
    }
    const deepRes = parse({
      wisp: "0.1",
      name: "too-deep",
      artboard: { width: 100, height: 100 },
      nodes: [deep],
    });
    expect(deepRes.diagnostics.some((d) => d.code === "E170")).toBe(true);

    // 10,001 keyframes on one track -> E170
    const keys = Array.from({ length: 10_001 }, (_, k) => ({ t: k / 10_000, v: k }));
    const kfRes = parse({
      wisp: "0.1",
      name: "too-many-keys",
      artboard: { width: 100, height: 100 },
      nodes: [rect({ id: "n" })],
      clips: { c: { duration: 1, tracks: { "n.x": keys } } },
    });
    expect(kfRes.diagnostics.some((d) => d.code === "E170")).toBe(true);
  });

  it("§17: enforces expression length (> 4,000 chars) and nesting depth (> 64) with E150", () => {
    const longExpr = "1 + ".repeat(1100) + "1";
    const longRes = parse({
      wisp: "0.1",
      name: "long-expr",
      artboard: { width: 100, height: 100 },
      nodes: [rect({ id: "n" })],
      bindings: [{ target: "n.x", expr: longExpr }],
    });
    expect(longRes.diagnostics.some((d) => d.code === "E150")).toBe(true);

    const nestedExpr = "(".repeat(70) + "1" + ")".repeat(70);
    const nestedRes = parse({
      wisp: "0.1",
      name: "nested-expr",
      artboard: { width: 100, height: 100 },
      nodes: [rect({ id: "n" })],
      bindings: [{ target: "n.x", expr: nestedExpr }],
    });
    expect(nestedRes.diagnostics.some((d) => d.code === "E150")).toBe(true);
  });
});
