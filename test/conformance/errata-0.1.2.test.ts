/**
 * Conformance: SPEC 0.1.2/0.1.3 additions — `prop(path)`, binding `output: "lag"`
 * and `gain`, the exact trigger-consumption rule, and what `advance(0)` leaves
 * untouched (§5.1, §6, §7).
 */
import { describe, it, expect, mk, step, events, eventNames, num, rect, layer, always, DT } from "./helpers.ts";

const oneState = { layers: [{ name: "l", initial: "a", states: { a: {} } }] };

describe("§6 prop()", () => {
  it("§6: prop() reads the value produced by the layers", () => {
    const i = mk({
      nodes: [rect({ id: "head" }), rect({ id: "hair" })],
      clips: { c: { duration: 1, tracks: { "head.rotation": [{ t: 0, v: 0 }, { t: 1, v: 40, ease: "linear" }] } } },
      bindings: [{ target: "hair.rotation", expr: 'prop("head.rotation")', mode: "set" }],
      machine: { layers: [{ name: "l", initial: "a", states: { a: { clip: "c" } } }] },
    });
    step(i, 30); // head.rotation = 20
    expect(num(i, "head.rotation")).toBeCloseTo(20, 3);
    expect(num(i, "hair.rotation")).toBeCloseTo(20, 3);
  });

  it("§6 F10: in a binding, prop() sees an earlier binding's write from the same step", () => {
    const i = mk({
      nodes: [rect({ id: "a", x: 0 }), rect({ id: "b", x: 0 })],
      bindings: [
        { target: "a.x", expr: "100", mode: "set" },
        { target: "b.x", expr: 'prop("a.x")', mode: "set" },
      ],
      machine: oneState,
    });
    step(i, 1);
    expect(num(i, "a.x")).toBeCloseTo(100, 4);
    expect(num(i, "b.x")).toBeCloseTo(100, 4); // same step, not one behind
  });

  it("§6: in a transition `when`, prop() is the previous step's final value", () => {
    const i = mk({
      nodes: [rect({ id: "head" })],
      clips: { ramp: { duration: 1, tracks: { "head.rotation": [{ t: 0, v: 0 }, { t: 1, v: 90, ease: "linear" }] } } },
      machine: {
        layers: [
          layer(
            { run: { clip: "ramp" }, past: {} },
            { transitions: [{ from: "run", to: "past", when: 'prop("head.rotation") > 30' }] },
          ),
        ],
      },
    });
    // 30 frames puts head.rotation at 45; the search sees the previous step (44).
    step(i, 30);
    expect(i.states().l).toBe("past");
  });
});

describe("§7 output: lag and gain", () => {
  const lagDoc = (output: "value" | "lag", gain?: number) =>
    mk({
      nodes: [rect({ id: "head" }), rect({ id: "hair" })],
      bindings: [
        // A target that jumps at t = 0.5 s, so the spring has to travel.
        { target: "head.rotation", expr: "time < 0.5 ? 0 : 40", mode: "set", spring: { stiffness: 90, damping: 7 } },
        {
          target: "hair.rotation",
          expr: 'prop("head.rotation")',
          spring: { stiffness: 90, damping: 7 },
          output,
          ...(gain === undefined ? {} : { gain }),
        },
      ],
      machine: oneState,
    });

  it("§7: output lag is ~0 at rest", () => {
    const i = lagDoc("lag");
    step(i, 20);
    expect(Math.abs(num(i, "hair.rotation"))).toBeLessThan(0.5);
  });

  it("§7: output lag opposes the target's motion while it moves", () => {
    const i = lagDoc("lag");
    step(i, 30); // the target steps to 40 at t = 0.5
    step(i, 3);
    expect(num(i, "head.rotation")).toBeGreaterThan(3);
    // The spring trails below its target, so s - g is negative: the hair lags behind.
    expect(num(i, "hair.rotation")).toBeLessThan(-1);
  });

  it("§7: output lag settles back to ~0 once the spring catches up", () => {
    const i = lagDoc("lag");
    step(i, 30 + 120);
    expect(Math.abs(num(i, "hair.rotation"))).toBeLessThan(1);
  });

  it("§7: gain multiplies the lag", () => {
    const plain = lagDoc("lag", 1);
    const boosted = lagDoc("lag", 2);
    step(plain, 33);
    step(boosted, 33);
    const a = num(plain, "hair.rotation");
    const b = num(boosted, "hair.rotation");
    expect(a).toBeLessThan(-1);
    expect(b / a).toBeCloseTo(2, 1);
  });

  it("§7: output value (the default) tracks the spring, not the lag", () => {
    const i = lagDoc("value");
    step(i, 30 + 160);
    expect(num(i, "hair.rotation")).toBeCloseTo(num(i, "head.rotation"), 1);
  });
});

describe("§5.1 trigger consumption (exact rule)", () => {
  it("§5.1: a transition that fires without reading the trigger leaves it for the next evaluation", () => {
    const i = mk({
      machine: {
        inputs: { t: { type: "trigger" as const }, ready: { type: "bool" as const, default: true } },
        layers: [
          layer(
            { a: {}, b: {}, c: {} },
            {
              transitions: [
                // Fires on `ready` and short-circuits `t` away: it must not consume it.
                { from: "a", to: "b", when: "ready || t" },
                { from: "b", to: "c", when: "t" },
              ],
            },
          ),
        ],
      },
    });
    i.fire("t");
    step(i, 1);
    // Same step: a -> b (t not read), then b -> c (t read and consumed).
    expect(i.states().l).toBe("c");
  });

  it("§5.1: a transition that does not fire does not consume the trigger", () => {
    const i = mk({
      machine: {
        inputs: { t: { type: "trigger" as const }, flag: { type: "bool" as const, default: false } },
        layers: [
          layer(
            { a: {}, b: {}, c: {} },
            {
              transitions: [
                { from: "a", to: "b", when: "flag && t" }, // reads t, does not fire
                { from: "a", to: "c", when: "t" }, // fires and consumes
              ],
            },
          ),
        ],
      },
    });
    i.fire("t");
    step(i, 1);
    expect(i.states().l).toBe("c");
  });

  it("§5.1: a consumed trigger cannot fire a second transition in the same layer", () => {
    const i = mk({
      machine: {
        inputs: { t: { type: "trigger" as const } },
        layers: [
          layer({ a: {}, b: {}, c: {} }, { transitions: [{ from: "a", to: "b", when: "t" }, { from: "b", to: "c", when: "t" }] }),
        ],
      },
    });
    i.fire("t");
    step(i, 1);
    expect(i.states().l).toBe("b");
    step(i, 3);
    expect(i.states().l).toBe("b");
  });

  it("§5.1: another layer still sees the consumed trigger in the same step", () => {
    const i = mk({
      machine: {
        inputs: { t: { type: "trigger" as const } },
        layers: [
          layer({ a: {}, b: {} }, { name: "one", transitions: [{ from: "a", to: "b", when: "t" }] }),
          layer({ x: {}, y: {} }, { name: "two", transitions: [{ from: "x", to: "y", when: "t" }] }),
        ],
      },
    });
    i.fire("t");
    step(i, 1);
    expect(i.states()).toEqual({ one: "b", two: "y" });
  });
});

describe("§7 advance(0) leaves the queue and triggers untouched", () => {
  it("§7: a queued pointer event survives advance(0) and dispatches on the next step", () => {
    const i = mk({
      nodes: [rect({ id: "L", cx: 50, cy: 50, width: 80, height: 80 })],
      machine: {
        layers: [{ name: "l", initial: "a", states: { a: {} } }],
        listeners: [{ on: "click", target: "L", do: [{ emit: "clickL" }] }],
      },
    });
    const e = events(i);
    i.pointerDown(50, 50);
    i.pointerUp(50, 50);
    i.advance(0);
    i.advance(0);
    expect(eventNames(e)).toEqual([]); // undispatched, not dropped
    step(i, 1);
    expect(eventNames(e)).toEqual(["clickL"]);
  });

  it("§7: advance(0) does not rotate the pending trigger sets", () => {
    const i = mk({
      machine: {
        inputs: { t: { type: "trigger" as const } },
        layers: [layer({ a: {}, b: {} }, { transitions: [{ from: "a", to: "b", when: "t" }] })],
      },
    });
    i.fire("t");
    i.advance(0);
    i.advance(0);
    expect(i.states().l).toBe("a");
    step(i, 1);
    expect(i.states().l).toBe("b");
  });

  it("§7: advance(0) runs no actions and fires no transitions", () => {
    const i = mk({
      machine: {
        layers: [layer({ a: {}, b: { onEnter: [{ emit: "entered" }] } }, { transitions: [always("a", "b")] })],
      },
    });
    const e = events(i);
    i.advance(0);
    expect(i.states().l).toBe("a");
    expect(eventNames(e)).toEqual([]);
  });
});

describe("§12 prop() validation", () => {
  it("§12 E152: prop() on a non-numeric or unknown path", () => {
    const r = mk; // keep the helper import used
    void r;
    const raw = {
      wisp: "0.1",
      name: "t",
      artboard: { width: 100, height: 100 },
      nodes: [rect()],
      bindings: [{ target: "n.x", expr: 'prop("n.fill")' }],
      machine: oneState,
    };
    expect(() => mk(raw)).toThrow(/E152/);
  });
});
