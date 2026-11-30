/**
 * Conformance: SPEC §5.1 (per-step layer advance) and §5.2 (layer output and
 * composition). Finding numbers refer to the project's spec review notes (not part of this repository).
 */
import {
  describe,
  it,
  expect,
  expectCode,
  mk,
  step,
  events,
  eventNames,
  stateChanges,
  num,
  bool,
  pathOps,
  always,
  layer,
  rect,
  DT,
} from "./helpers.ts";

const threeStates = () =>
  layer({ a: {}, b: {}, c: {} }, { transitions: [always("a", "b"), always("a", "c")] });

describe("§5.1 transition selection", () => {
  it("§5.1: the first matching transition in array order fires", () => {
    const i = mk({ machine: { layers: [threeStates()] } });
    step(i, 1);
    expect(i.states().l).toBe("b");
  });

  it("§5.1: array order decides when two transitions both match", () => {
    const i = mk({
      machine: { layers: [layer({ a: {}, b: {}, c: {} }, { transitions: [always("a", "c"), always("a", "b")] })] },
    });
    step(i, 1);
    expect(i.states().l).toBe("c");
  });

  it("§5.1: a '*' transition fires from any state other than its target", () => {
    const i = mk({ machine: { layers: [layer({ a: {}, b: {} }, { initial: "a", transitions: [always("*", "b")] })] } });
    step(i, 1);
    expect(i.states().l).toBe("b");
  });

  it("§5.1: a '*' transition does not re-enter the state it is already in", () => {
    const i = mk({ machine: { layers: [layer({ a: {}, b: {} }, { initial: "b", transitions: [always("*", "b")] })] } });
    step(i, 10);
    expect(i.states().l).toBe("b");
    expect(stateChanges(events(i))).toEqual([]);
  });

  it("§5.1: a transition whose `from` does not include the current state does not fire", () => {
    const i = mk({ machine: { layers: [layer({ a: {}, b: {}, c: {} }, { initial: "b", transitions: [always("a", "c")] })] } });
    step(i, 10);
    expect(i.states().l).toBe("b");
  });

  it("§5.1: `from` accepts a list of states", () => {
    const i = mk({ machine: { layers: [layer({ a: {}, b: {}, c: {} }, { initial: "b", transitions: [always(["a", "b"], "c")] })] } });
    step(i, 1);
    expect(i.states().l).toBe("c");
  });
});

describe("§5.1 after / onDone", () => {
  it("§5.1: `after` in seconds gates the transition on state time", () => {
    const i = mk({
      machine: { layers: [layer({ a: {}, b: {} }, { transitions: [{ from: "a", to: "b", after: 0.5 }] })] },
    });
    step(i, 29); // 0.4833 s
    expect(i.states().l).toBe("a");
    step(i, 3); // 0.5333 s
    expect(i.states().l).toBe("b");
  });

  it("§5.1: `after` [min,max] always lands inside the range, and is seeded", () => {
    const delays: number[] = [];
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const i = mk(
        { machine: { layers: [layer({ a: {}, b: {} }, { transitions: [{ from: "a", to: "b", after: [0.1, 0.3] }] })] } },
        { seed },
      );
      let n = 0;
      while (i.states().l === "a" && n < 60) {
        i.advance(DT);
        n++;
      }
      const delay = n * DT;
      expect(delay).toBeGreaterThanOrEqual(0.1 - 1e-9);
      expect(delay).toBeLessThanOrEqual(0.3 + DT);
      delays.push(delay);
    }
    // A range must actually be sampled, not pinned to one end.
    expect(new Set(delays).size).toBeGreaterThan(1);
  });

  it("§5.1 F12: entering the from-state redraws the `after` delay and resets state time", () => {
    const i = mk({
      machine: { layers: [layer({ a: {}, b: {} }, { transitions: [{ from: "a", to: "b", after: 0.2 }] })] },
    });
    step(i, 14); // 0.2333 -> b
    expect(i.states().l).toBe("b");
    i.forceState("l", "a");
    expect(i.layer("l")!.time).toBeCloseTo(0, 6);
    step(i, 3);
    expect(i.states().l).toBe("a"); // the 0.2 s has to elapse again
    step(i, 12);
    expect(i.states().l).toBe("b");
  });

  it("§5.1: onDone fires when a `once` clip reaches its end", () => {
    const i = mk({
      clips: { c: { duration: 0.3, loop: "once", tracks: { "n.x": [{ t: 0, v: 0 }, { t: 0.3, v: 100 }] } } },
      nodes: [rect()],
      machine: { layers: [layer({ a: { clip: "c" }, b: {} }, { transitions: [{ from: "a", to: "b", onDone: true }] })] },
    });
    let n = 0;
    while (i.states().l === "a" && n < 120) {
      i.advance(DT);
      n++;
    }
    expect(i.states().l).toBe("b");
    expect(n * DT).toBeGreaterThanOrEqual(0.3 - 1e-9);
    expect(n * DT).toBeLessThanOrEqual(0.3 + 2 * DT);
  });

  it("§5.1: onDone on a looping clip is rejected with E147", () => {
    expectCode(
      {
        clips: { c: { duration: 0.2, loop: "loop", tracks: { "n.x": [{ t: 0, v: 0 }, { t: 0.2, v: 100 }] } } },
        nodes: [rect()],
        machine: { layers: [layer({ a: { clip: "c" }, b: {} }, { transitions: [{ from: "a", to: "b", onDone: true }] })] },
      },
      "E147",
    );
  });
});

describe("§5.1 transition loop (F7)", () => {
  it("§5.1 F7: a routing state resolves within one step and is never visible at a boundary", () => {
    const i = mk({
      machine: {
        layers: [layer({ route: {}, done: {} }, { initial: "route", transitions: [always("route", "done")] })],
      },
    });
    step(i, 1);
    expect(i.states().l).toBe("done");
  });

  it("§5.1 F7: a three-hop chain resolves in a single step", () => {
    const i = mk({
      machine: {
        layers: [layer({ a: {}, b: {}, c: {} }, { transitions: [always("a", "b"), always("b", "c")] })],
      },
    });
    const e = events(i);
    step(i, 1);
    expect(i.states().l).toBe("c");
    expect(stateChanges(e)).toEqual([
      ["a", "b"],
      ["b", "c"],
    ]);
  });

  it("§5.1 F7: the loop stops at 8 transitions and emits wisp:transition-loop", () => {
    const i = mk({
      machine: {
        layers: [layer({ a: {}, b: {} }, { transitions: [always("a", "b"), always("b", "a")] })],
      },
    });
    const e = events(i);
    step(i, 1);
    expect(stateChanges(e).length).toBe(8);
    expect(eventNames(e)).toContain("wisp:transition-loop");
    // Still exactly one entry per step: the next step runs at most 8 again.
    const before = stateChanges(e).length;
    step(i, 1);
    expect(stateChanges(e).length - before).toBe(8);
  });

  it("§5.1: a chain longer than the bound stops and reports instead of spinning", () => {
    const i = mk({
      machine: {
        layers: [layer({ a: {}, b: {} }, { transitions: [always("a", "b"), always("b", "a")] })],
      },
    });
    const e = events(i);
    step(i, 5);
    expect(stateChanges(e).length).toBe(40);
    expect(eventNames(e).filter((n) => n === "wisp:transition-loop").length).toBe(5);
  });
});

describe("§5.1 triggers", () => {
  const triggerDoc = (layers: unknown[]) => ({
    machine: {
      inputs: { go: { type: "trigger" as const }, t: { type: "trigger" as const } },
      layers,
    },
  });

  it("§5.1 F1: a trigger fired by onEnter is readable in the following step, not the same one", () => {
    const i = mk(
      triggerDoc([
        layer(
          { a: {}, b: { onEnter: [{ fire: "t" }] }, c: {} },
          { transitions: [{ from: "a", to: "b", when: "go" }, { from: "b", to: "c", when: "t" }] },
        ),
      ]),
    );
    i.fire("go");
    step(i, 1);
    expect(i.states().l).toBe("b"); // t was set during this step: not readable yet
    step(i, 1);
    expect(i.states().l).toBe("c");
  });

  it("§5.1 F1: fire() before the first advance is pending for that first step", () => {
    const i = mk(triggerDoc([layer({ a: {}, b: {} }, { transitions: [{ from: "a", to: "b", when: "t" }] })]));
    i.fire("t");
    step(i, 1);
    expect(i.states().l).toBe("b");
  });

  it("§5.1 F8: every layer sees the same trigger in the same step", () => {
    const i = mk(
      triggerDoc([
        layer({ a: {}, b: {} }, { name: "l1", transitions: [{ from: "a", to: "b", when: "t" }] }),
        layer({ x: {}, y: {} }, { name: "l2", transitions: [{ from: "x", to: "y", when: "t" }] }),
      ]),
    );
    i.fire("t");
    step(i, 1);
    expect(i.states()).toEqual({ l1: "b", l2: "y" });
  });

  it("§5.1 F8: within one layer a trigger satisfies at most one transition per step", () => {
    const i = mk(
      triggerDoc([layer({ a: {}, b: {}, c: {} }, { transitions: [{ from: "a", to: "b", when: "t" }, { from: "b", to: "c", when: "t" }] })]),
    );
    i.fire("t");
    step(i, 1);
    expect(i.states().l).toBe("b");
    step(i, 3);
    expect(i.states().l).toBe("b"); // and it does not fire in later steps either
  });

  it("§5.1: a pending trigger is cleared at the end of the step even if nothing consumed it", () => {
    const i = mk(
      triggerDoc([
        layer({ a: {}, b: {} }, { transitions: [{ from: "a", to: "b", when: "t", after: 0.1 }] }),
      ]),
    );
    i.fire("t"); // consumed/expired long before `after` elapses
    step(i, 30);
    expect(i.states().l).toBe("a");
  });
});

describe("§5.1 state entry, actions, forceState", () => {
  it("§5.1 F12: re-entering a state resets time, done and loops", () => {
    const i = mk({
      clips: { c: { duration: 0.5, loop: "once", tracks: { "n.x": [{ t: 0, v: 0 }, { t: 0.5, v: 100 }] } } },
      nodes: [rect()],
      machine: {
        inputs: { back: { type: "trigger" as const } },
        layers: [
          layer(
            { a: { clip: "c" }, b: {} },
            {
              transitions: [
                { from: "a", to: "b", onDone: true, duration: 0 },
                { from: "b", to: "a", when: "back", duration: 0 },
              ],
            },
          ),
        ],
      },
    });
    step(i, 32);
    expect(i.states().l).toBe("b");
    i.fire("back");
    step(i, 1);
    expect(i.states().l).toBe("a");
    expect(i.layer("l")!.time).toBeLessThan(2 * DT);
    expect(num(i, "n.x")).toBeLessThan(20); // clip restarted, not clamped at 100
    // `done` was reset too: an `onDone` transition cannot fire on the old flag.
    step(i, 5);
    expect(i.states().l).toBe("a");
  });

  it("§5.1: onExit actions run when the state is left", () => {
    const i = mk({
      machine: { layers: [layer({ a: { onExit: [{ emit: "bye" }] }, b: {} }, { transitions: [always("a", "b")] })] },
    });
    const e = events(i);
    step(i, 1);
    expect(eventNames(e)).toContain("bye");
  });

  it("§5.1: onEnter actions run on state entry and are visible from the next step", () => {
    const i = mk({
      machine: {
        inputs: { v: { type: "number" as const, default: 0 } },
        layers: [layer({ a: {}, b: { onEnter: [{ set: { v: 5 } }] } }, { transitions: [always("a", "b")] })],
      },
    });
    step(i, 1);
    expect(i.getInput("v")).toBe(5);
  });

  it("§5.1 F12: forceState enters the state with full weight and no snapshot", () => {
    const i = mk({
      clips: { c50: { duration: 1, tracks: { "n.x": [{ t: 0, v: 50 }] } } },
      nodes: [rect()],
      machine: {
        inputs: { v: { type: "number" as const, default: 0 } },
        layers: [layer({ a: {}, b: { clip: "c50", onEnter: [{ set: { v: 1 } }] } }, { transitions: [] })],
      },
    });
    i.forceState("l", "b");
    expect(i.states().l).toBe("b");
    expect(i.layer("l")!.transition).toBeUndefined();
    expect(i.getInput("v")).toBe(1);
    step(i, 1);
    expect(num(i, "n.x")).toBeCloseTo(50, 5);
  });
});

describe("§5.2 layer output", () => {
  const leakDoc = () =>
    mk({
      clips: { c10: { duration: 1, tracks: { "n.x": [{ t: 0, v: 10 }] } } },
      nodes: [rect()],
      machine: {
        inputs: { go: { type: "trigger" as const } },
        layers: [
          layer({ a: { clip: "c10" }, b: {} }, { transitions: [{ from: "a", to: "b", when: "go", duration: 0.2, ease: "linear" }] }),
        ],
      },
    });

  it("§5.2: a property the new state does not drive returns to the underlying value", () => {
    const i = leakDoc();
    step(i, 2);
    expect(num(i, "n.x")).toBeCloseTo(10, 5);
    i.fire("go");
    const seen: number[] = [];
    for (let k = 0; k < 14; k++) {
      step(i, 1);
      seen.push(num(i, "n.x"));
    }
    // Monotone towards rest, no overshoot, and exactly at rest once complete.
    for (let k = 1; k < seen.length; k++) expect(seen[k]!).toBeLessThanOrEqual(seen[k - 1]! + 1e-9);
    expect(seen.every((x) => x >= -1e-9)).toBe(true);
    expect(seen[seen.length - 1]!).toBeCloseTo(0, 5);
    // Mid-fade it really is halfway (linear ease).
    expect(seen[5]!).toBeGreaterThan(3);
    expect(seen[5]!).toBeLessThan(7);
  });

  it("§5.2: the crossfade starts from the current output, not from a rest value", () => {
    const i = leakDoc();
    step(i, 2);
    i.fire("go");
    step(i, 1);
    // §5.1 step 3 (settled in 0.1.3): the firing step applies the snapshot at
    // full weight, w = 0, so the numeric output is exactly what it was.
    expect(num(i, "n.x")).toBeCloseTo(10, 6);
    expect(i.layer("l")!.transition?.progress ?? 0).toBeCloseTo(0, 6);
    step(i, 1);
    expect(num(i, "n.x")).toBeCloseTo(10 * (1 - 1 / 12), 3);
    step(i, 5);
    expect(num(i, "n.x")).toBeLessThan(6);
  });

  it("§5.2: a property neither state drives is not written by the layer", () => {
    const i = mk({
      clips: {
        base: { duration: 1, tracks: { "n.x": [{ t: 0, v: 40 }] } },
        yonly: { duration: 1, tracks: { "n.y": [{ t: 0, v: 7 }] } },
      },
      nodes: [rect()],
      machine: {
        inputs: { later: { type: "trigger" as const } },
        layers: [
          layer({ run: { clip: "base" } }, { name: "l1", initial: "run" }),
          layer({ hold: { clip: "yonly" }, off: {} }, { name: "l2", initial: "hold", transitions: [{ from: "hold", to: "off", when: "later", duration: 0.2, ease: "linear" }] }),
        ],
      },
    });
    step(i, 2);
    expect(num(i, "n.x")).toBeCloseTo(40, 5);
    expect(num(i, "n.y")).toBeCloseTo(7, 5);
    i.fire("later");
    step(i, 14); // l2 fades out over 0.2 s
    expect(num(i, "n.x")).toBeCloseTo(40, 5); // untouched by l2's fade
    expect(num(i, "n.y")).toBeCloseTo(0, 5); // back to rest
  });

  it("§5.2: an interruption mid-crossfade is continuous and does not dip to the old state", () => {
    const i = mk({
      clips: {
        c0: { duration: 1, tracks: { "n.x": [{ t: 0, v: 0 }] } },
        c100: { duration: 1, tracks: { "n.x": [{ t: 0, v: 100 }] } },
      },
      nodes: [rect()],
      machine: {
        inputs: { go1: { type: "trigger" as const }, go2: { type: "trigger" as const } },
        layers: [
          layer(
            { a: { clip: "c0" }, b: { clip: "c100" }, c: { clip: "c100" } },
            {
              transitions: [
                { from: "a", to: "b", when: "go1", duration: 0.2, ease: "linear" },
                { from: "b", to: "c", when: "go2", duration: 0.2, ease: "linear" },
              ],
            },
          ),
        ],
      },
    });
    step(i, 2);
    i.fire("go1");
    step(i, 6); // ~half way: x ~ 50
    const beforeInterrupt = num(i, "n.x");
    i.fire("go2");
    const seen: number[] = [];
    for (let k = 0; k < 20; k++) {
      step(i, 1);
      seen.push(num(i, "n.x"));
    }
    expect(seen[0]!).toBeGreaterThanOrEqual(beforeInterrupt - 1);
    for (let k = 1; k < seen.length; k++) {
      expect(Math.abs(seen[k]! - seen[k - 1]!)).toBeLessThan(11);
    }
    expect(seen[seen.length - 1]!).toBeCloseTo(100, 4);
  });

  it("§5.2 F9: the underlying value is read live, not frozen with the snapshot", () => {
    const i = mk({
      clips: {
        ramp: { duration: 1, loop: "once", tracks: { "n.x": [{ t: 0, v: 0 }, { t: 1, v: 600, ease: "linear" }] } },
        c50: { duration: 1, tracks: { "n.x": [{ t: 0, v: 50 }] } },
      },
      nodes: [rect()],
      machine: {
        inputs: { go: { type: "trigger" as const } },
        layers: [
          layer({ run: { clip: "ramp" } }, { name: "base", initial: "run" }),
          layer(
            { hold: { clip: "c50" }, off: {} },
            { name: "top", initial: "hold", transitions: [{ from: "hold", to: "off", when: "go", duration: 0.2, ease: "linear" }] },
          ),
        ],
      },
    });
    step(i, 30); // t = 0.5 s, U = 300, out = 50
    expect(num(i, "n.x")).toBeCloseTo(50, 4);
    i.fire("go");
    let x = 0;
    let w = 0;
    for (let k = 0; k < 14; k++) {
      step(i, 1);
      x = num(i, "n.x");
      w = i.layer("top")!.transition?.progress ?? 1;
      if (w >= 0.5) break;
    }
    expect(w).toBeGreaterThanOrEqual(0.49);
    // live U at this step is 600 * time; a frozen U would be 300 and give 175.
    const liveU = 600 * i.time;
    const expected = 50 + (liveU - 50) * w;
    expect(x).toBeGreaterThan(190);
    expect(Math.abs(x - expected)).toBeLessThan(15);
  });

  it("§5.2: an add layer contributes offsets on top of the value underneath", () => {
    const i = mk({
      clips: {
        c20: { duration: 1, tracks: { "n.x": [{ t: 0, v: 20 }] } },
        c5: { duration: 1, tracks: { "n.x": [{ t: 0, v: 5 }] } },
      },
      nodes: [rect()],
      machine: {
        layers: [
          layer({ on: { clip: "c20" } }, { name: "base", initial: "on" }),
          layer({ sway: { clip: "c5" }, none: {} }, { name: "sway", initial: "sway", mode: "add" }),
        ],
      },
    });
    step(i, 2);
    expect(num(i, "n.x")).toBeCloseTo(25, 5);
  });

  it("§5.2: an add layer's offset fades to zero when it stops driving the property", () => {
    const i = mk({
      clips: {
        c20: { duration: 1, tracks: { "n.x": [{ t: 0, v: 20 }] } },
        c8: { duration: 1, tracks: { "n.x": [{ t: 0, v: 8 }] } },
      },
      nodes: [rect()],
      machine: {
        layers: [
          layer({ on: { clip: "c20" } }, { name: "base", initial: "on" }),
          layer(
            { sway: { clip: "c8" }, none: {} },
            { name: "sway", initial: "sway", mode: "add", transitions: [{ from: "sway", to: "none", when: "true", duration: 0.2, ease: "linear" }] },
          ),
        ],
      },
    });
    step(i, 1);
    expect(num(i, "n.x")).toBeGreaterThan(20);
    step(i, 14);
    expect(num(i, "n.x")).toBeCloseTo(20, 5);
  });

  it("§5.2 F13: stepped `visible` takes the destination value as soon as the transition fires", () => {
    const i = mk({
      clips: {
        hidden: { duration: 1, tracks: { "n.visible": [{ t: 0, v: false }] } },
        shown: { duration: 1, tracks: { "n.visible": [{ t: 0, v: true }] } },
      },
      nodes: [rect()],
      machine: {
        inputs: { go: { type: "trigger" as const } },
        layers: [
          layer(
            { a: { clip: "hidden" }, b: { clip: "shown" } },
            { transitions: [{ from: "a", to: "b", when: "go", duration: 0.2, ease: "linear" }] },
          ),
        ],
      },
    });
    step(i, 2);
    expect(bool(i, "n.visible")).toBe(false);
    expect(pathOps(i).length).toBe(0);
    i.fire("go");
    step(i, 1);
    // w is only 1/12 here; a mixed boolean would still be false.
    expect(bool(i, "n.visible")).toBe(true);
    expect(pathOps(i).length).toBe(1);
  });
});
