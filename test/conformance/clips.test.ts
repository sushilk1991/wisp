/**
 * Conformance: SPEC §4 (poses, clips, sampling boundaries, events, oscillators).
 * Finding numbers refer to the project's spec review notes (not part of this repository).
 *
 * Clip time is driven with `advance(0.25)` steps because 0.25 is exactly
 * representable: two steps land on t = 0.5 exactly, four on t = 1.0, so
 * boundary tests are not fighting floating point.
 */
import {
  describe,
  it,
  expect,
  mk,
  step,
  events,
  eventNames,
  num,
  rect,
  always,
  layer,
  DT,
} from "./helpers.ts";

const B = 0.25;

/** One state playing a clip, plus a sibling state so a transition can fire. */
function player(tracks: Record<string, unknown>, clipExtra: Record<string, unknown> = {}, docExtra: Record<string, unknown> = {}) {
  return mk({
    clips: { c: { duration: 1, tracks, ...clipExtra } },
    nodes: [rect()],
    machine: { layers: [layer({ play: { clip: "c" }, idle: {} }, { transitions: [] })] },
    ...docExtra,
  });
}

describe("§4 track sampling", () => {
  it("§4 F11: a keyframe at t is right-continuous — exactly t_k yields key k's value", () => {
    const i = player({ "n.x": [{ t: 0, v: 0 }, { t: 0.5, v: 100, ease: "linear" }] });
    i.advance(B);
    expect(num(i, "n.x")).toBeCloseTo(50, 4); // t = 0.25
    i.advance(B);
    expect(num(i, "n.x")).toBeCloseTo(100, 4); // t = 0.5 exactly
  });

  it("§4: linear ease interpolates linearly between keys", () => {
    const i = player({ "n.x": [{ t: 0, v: 0 }, { t: 1, v: 100, ease: "linear" }] });
    i.advance(B);
    expect(num(i, "n.x")).toBeCloseTo(25, 4);
    i.advance(B);
    expect(num(i, "n.x")).toBeCloseTo(50, 4);
    i.advance(B);
    expect(num(i, "n.x")).toBeCloseTo(75, 4);
  });

  it("§4: the default ease is symmetric, so the midpoint is halfway", () => {
    const i = player({ "n.x": [{ t: 0, v: 0 }, { t: 1, v: 100 }] });
    i.advance(B);
    i.advance(B);
    expect(num(i, "n.x")).toBeCloseTo(50, 1);
  });

  it("§4 F11: `hold` on key k yields key k-1's value over [t_{k-1}, t_k)", () => {
    const i = player({ "n.x": [{ t: 0, v: 0 }, { t: 0.5, v: 100, ease: "hold" }, { t: 1, v: 100 }] });
    i.advance(B);
    expect(num(i, "n.x")).toBeCloseTo(0, 6); // t = 0.25, still holding
    i.advance(B);
    expect(num(i, "n.x")).toBeCloseTo(100, 4); // t = 0.5, jumped at the key
  });

  it("§4 F11: before the first key the first value holds; after the last key the last value holds", () => {
    // duration 2 so sampling never reaches the loop wrap at t == duration.
    const i = player({ "n.x": [{ t: 0.5, v: 30, ease: "linear" }, { t: 1, v: 90, ease: "linear" }] }, { duration: 2 });
    i.advance(B);
    expect(num(i, "n.x")).toBeCloseTo(30, 4); // t = 0.25, before the first key
    i.advance(B);
    expect(num(i, "n.x")).toBeCloseTo(30, 4); // t = 0.50, on the first key
    i.advance(B);
    expect(num(i, "n.x")).toBeCloseTo(60, 4); // t = 0.75, between the keys
    i.advance(B);
    i.advance(B);
    expect(num(i, "n.x")).toBeCloseTo(90, 4); // t = 1.25, past the last key
    i.advance(B);
    expect(num(i, "n.x")).toBeCloseTo(90, 4); // t = 1.50, still past the last key
  });

  it("§4: a bare value is a constant track", () => {
    const i = player({ "n.x": 7 });
    i.advance(B);
    expect(num(i, "n.x")).toBeCloseTo(7, 6);
    i.advance(B);
    expect(num(i, "n.x")).toBeCloseTo(7, 6);
  });

  it("§4: several tracks on one clip drive different properties at once", () => {
    const i = player({
      "n.x": [{ t: 0, v: 0 }, { t: 1, v: 100, ease: "linear" }],
      "n.opacity": [{ t: 0, v: 1 }, { t: 1, v: 0, ease: "linear" }],
      "n.rotation": [{ t: 0, v: 0 }, { t: 1, v: 90, ease: "linear" }],
    });
    i.advance(B);
    i.advance(B);
    expect(num(i, "n.x")).toBeCloseTo(50, 4);
    expect(num(i, "n.opacity")).toBeCloseTo(0.5, 4);
    expect(num(i, "n.rotation")).toBeCloseTo(45, 4);
  });

  it("§4: the `scale` alias writes both scaleX and scaleY", () => {
    const i = player({ "n.scale": [{ t: 0, v: 1 }, { t: 1, v: 3, ease: "linear" }] });
    i.advance(B);
    i.advance(B);
    expect(num(i, "n.scaleX")).toBeCloseTo(2, 3);
    expect(num(i, "n.scaleY")).toBeCloseTo(2, 3);
  });
});

describe("§4 loop modes and boundaries", () => {
  it("§4: `loop` wraps clip time and keeps sampling from the start", () => {
    const i = player({ "n.x": [{ t: 0, v: 0 }, { t: 1, v: 100, ease: "linear" }] });
    i.advance(B);
    i.advance(B);
    i.advance(B);
    i.advance(B); // t = 1.0 exactly
    i.advance(B); // t = 1.25 -> wraps to 0.25
    expect(num(i, "n.x")).toBeCloseTo(25, 4);
  });

  it("§4 F11: at exactly t == duration a looping clip samples as t == 0", () => {
    const i = player({ "n.x": [{ t: 0, v: 0 }, { t: 1, v: 100, ease: "linear" }] });
    for (let k = 0; k < 4; k++) i.advance(B); // t = 1.0 exactly
    expect(num(i, "n.x")).toBeCloseTo(0, 4);
  });

  it("§4: `pingpong` reflects clip time", () => {
    const i = player({ "n.x": [{ t: 0, v: 0 }, { t: 1, v: 100, ease: "linear" }] }, { loop: "pingpong" });
    for (let k = 0; k < 5; k++) i.advance(B); // t = 1.25 -> 0.75
    expect(num(i, "n.x")).toBeCloseTo(75, 4);
    for (let k = 0; k < 2; k++) i.advance(B); // t = 1.75 -> 0.25
    expect(num(i, "n.x")).toBeCloseTo(25, 4);
  });

  it("§4: `once` clamps at duration and sets state.done", () => {
    // No transition: the clip keeps the property, so the clamp is observable.
    const held = mk({
      clips: { c: { duration: 0.5, loop: "once", tracks: { "n.x": [{ t: 0, v: 0 }, { t: 0.5, v: 100, ease: "linear" }] } } },
      nodes: [rect()],
      machine: { layers: [layer({ play: { clip: "c" } }, { transitions: [] })] },
    });
    for (let k = 0; k < 4; k++) held.advance(B); // t = 1.0, well past the end
    expect(num(held, "n.x")).toBeCloseTo(100, 4);
    // And state.done becomes true, observable through a transition on it.
    const i = mk({
      clips: { c: { duration: 0.5, loop: "once", tracks: { "n.x": [{ t: 0, v: 0 }, { t: 0.5, v: 100, ease: "linear" }] } } },
      nodes: [rect()],
      machine: { layers: [layer({ play: { clip: "c" }, idle: {} }, { transitions: [{ from: "play", to: "idle", when: "state.done" }] })] },
    });
    for (let k = 0; k < 3; k++) i.advance(B); // t = 0.75, past the end
    expect(i.states().l).toBe("idle");
  });

  it("§4: state.done stays false for a looping clip", () => {
    const i = mk({
      clips: { c: { duration: 0.25, loop: "loop", tracks: { "n.x": [{ t: 0, v: 0 }, { t: 0.25, v: 100 }] } } },
      nodes: [rect()],
      machine: { layers: [layer({ play: { clip: "c" }, idle: {} }, { transitions: [{ from: "play", to: "idle", when: "state.done" }] })] },
    });
    step(i, 60);
    expect(i.states().l).toBe("play");
  });

  it("§4: state.done stays false for a state with no clip", () => {
    const i = mk({
      machine: { layers: [layer({ rest: {}, idle: {} }, { transitions: [{ from: "rest", to: "idle", when: "state.done" }] })] },
    });
    step(i, 60);
    expect(i.states().l).toBe("rest");
  });

  it("§4: state.loops counts wraps of a looping clip", () => {
    const i = mk({
      clips: { c: { duration: 1, loop: "loop", tracks: { "n.x": 0 } } },
      nodes: [rect()],
      machine: {
        layers: [layer({ play: { clip: "c" }, two: {} }, { transitions: [{ from: "play", to: "two", when: "state.loops >= 2" }] })],
      },
    });
    for (let k = 0; k < 7; k++) i.advance(B); // t = 1.75, one wrap
    expect(i.states().l).toBe("play");
    for (let k = 0; k < 2; k++) i.advance(B); // t = 2.25, two wraps
    expect(i.states().l).toBe("two");
  });

  it("§4: clip time advances at dt · speed", () => {
    const i = mk({
      clips: { c: { duration: 1, tracks: { "n.x": [{ t: 0, v: 0 }, { t: 1, v: 100, ease: "linear" }] } } },
      nodes: [rect()],
      machine: { layers: [layer({ play: { clip: "c", speed: 2 }, idle: {} }, { transitions: [] })] },
    });
    i.advance(B); // 0.5 s of clip time
    expect(num(i, "n.x")).toBeCloseTo(50, 4);
  });
});

describe("§4 clip events", () => {
  const evDoc = (eventsInClip: unknown[], clipExtra: Record<string, unknown> = {}) =>
    mk({
      clips: { c: { duration: 1, tracks: { "n.x": 0 }, events: eventsInClip, ...clipExtra } },
      nodes: [rect()],
      machine: { layers: [layer({ play: { clip: "c" }, idle: {} }, { transitions: [] })] },
    });

  it("§4: an event fires on the step whose interval (t_prev, t_new] contains it, once", () => {
    const i = evDoc([{ t: 0.25, name: "beat" }]);
    const e = events(i);
    i.advance(B); // 0 -> 0.25, interval (0, 0.25] contains 0.25
    expect(eventNames(e)).toEqual(["beat"]);
    i.advance(B);
    i.advance(B);
    i.advance(B);
    expect(eventNames(e).filter((n) => n === "beat").length).toBe(1);
  });

  it("§4: an event at t = 0 fires on state entry", () => {
    const i = mk({
      clips: { c: { duration: 1, tracks: { "n.x": 0 }, events: [{ t: 0, name: "start" }] } },
      nodes: [rect()],
      machine: { layers: [layer({ play: { clip: "c" }, idle: {} }, { transitions: [] })] },
    });
    const e = events(i);
    i.forceState("l", "play");
    step(i, 1);
    expect(eventNames(e).filter((n) => n === "start").length).toBe(1);
  });

  it("§4: events cross a loop boundary exactly once per pass", () => {
    const i = evDoc([{ t: 0.25, name: "beat" }], { duration: 0.5 });
    const e = events(i);
    for (let k = 0; k < 8; k++) i.advance(B); // 2 s = four passes of 0.5 s
    expect(eventNames(e).filter((n) => n === "beat").length).toBe(4);
  });

  it("§4: an event fires at most once per step even when dt exceeds the clip", () => {
    const i = evDoc([{ t: 0.05, name: "beat" }], { duration: 0.1, loop: "loop" });
    const e = events(i);
    i.advance(B); // 0.25 s covers 2.5 passes
    expect(eventNames(e).filter((n) => n === "beat").length).toBeLessThanOrEqual(1);
  });

  it("§4: events keep their data", () => {
    const i = evDoc([{ t: 0.25, name: "beat", data: { loud: true } }]);
    const e = events(i);
    i.advance(B);
    const hit = e.find((x) => x.type === "event" && x.name === "beat") as { data?: unknown } | undefined;
    expect(hit).toBeDefined();
    expect(hit!.data).toEqual({ loud: true });
  });
});

describe("§4 oscillators", () => {
  const osc = (o: Record<string, unknown>, clipExtra: Record<string, unknown> = {}) =>
    mk({
      clips: { c: { duration: 1, tracks: { "n.x": 0 }, ...clipExtra, osc: { "n.x": o } } },
      nodes: [rect()],
      machine: { layers: [layer({ play: { clip: "c" }, idle: {} }, { transitions: [] })] },
    });

  it("§4: an oscillator is bias + amp·sin(2π(freq·τ+phase)) on state time", () => {
    const i = osc({ amp: 10, freq: 0.25, wave: "sine" });
    i.advance(B); // τ = 0.25
    expect(num(i, "n.x")).toBeCloseTo(10 * Math.sin(2 * Math.PI * 0.25 * 0.25), 3);
    i.advance(B); // τ = 0.5
    expect(num(i, "n.x")).toBeCloseTo(10 * Math.sin(2 * Math.PI * 0.25 * 0.5), 3);
  });

  it("§4: bias and phase shift the oscillator", () => {
    const i = osc({ amp: 4, freq: 0.5, bias: 100, phase: 0.25, wave: "sine" });
    i.advance(B);
    expect(num(i, "n.x")).toBeCloseTo(100 + 4 * Math.sin(2 * Math.PI * (0.5 * 0.25 + 0.25)), 3);
  });

  it("§4: τ is state time, so the oscillator has no seam at a loop boundary", () => {
    const i = osc({ amp: 10, freq: 0.25, wave: "sine" }, { duration: 0.5, loop: "loop" });
    i.advance(B);
    i.advance(B); // τ = 0.5: clip wrapped, τ did not
    expect(num(i, "n.x")).toBeCloseTo(10 * Math.sin(2 * Math.PI * 0.25 * 0.5), 3);
    i.advance(B); // τ = 0.75
    expect(num(i, "n.x")).toBeCloseTo(10 * Math.sin(2 * Math.PI * 0.25 * 0.75), 3);
  });

  it("§4: oscillators add on top of the track value", () => {
    const i = mk({
      clips: {
        c: { duration: 1, tracks: { "n.x": [{ t: 0, v: 50 }] }, osc: { "n.x": { amp: 10, freq: 0.25, wave: "sine" } } },
      },
      nodes: [rect()],
      machine: { layers: [layer({ play: { clip: "c" }, idle: {} }, { transitions: [] })] },
    });
    i.advance(B);
    i.advance(B);
    expect(num(i, "n.x")).toBeCloseTo(50 + 10 * Math.sin(2 * Math.PI * 0.25 * 0.5), 3);
  });

  it("§4: oscEnvelope.in ramps the amplitude in from zero at state entry", () => {
    const i = mk({
      clips: {
        c: {
          duration: 1,
          tracks: { "n.x": 0 },
          osc: { "n.x": { amp: 10, freq: 0.25, wave: "sine" } },
          oscEnvelope: { in: 0.5 },
        },
      },
      nodes: [rect()],
      machine: { layers: [layer({ play: { clip: "c" }, idle: {} }, { transitions: [] })] },
    });
    i.advance(B);
    i.advance(B); // τ = 0.5, envelope fully in
    expect(num(i, "n.x")).toBeCloseTo(10 * Math.sin(2 * Math.PI * 0.25 * 0.5), 3);
    // At entry the amplitude is ~0, so a fresh instance barely moves.
    const fresh = mk({
      clips: {
        c: {
          duration: 1,
          tracks: { "n.x": 0 },
          osc: { "n.x": { amp: 10, freq: 0.25, wave: "sine" } },
          oscEnvelope: { in: 0.5 },
        },
      },
      nodes: [rect()],
      machine: { layers: [layer({ play: { clip: "c" }, idle: {} }, { transitions: [] })] },
    });
    fresh.advance(0.02); // τ = 0.02
    expect(Math.abs(num(fresh, "n.x"))).toBeLessThan(1);
  });

  it("§4: oscEnvelope.out ramps a `once` clip's amplitude to zero at the end", () => {
    const i = mk({
      clips: {
        c: {
          duration: 1,
          loop: "once",
          tracks: { "n.x": 0 },
          osc: { "n.x": { amp: 10, freq: 0.25, wave: "sine" } },
          oscEnvelope: { out: 0.5 },
        },
      },
      nodes: [rect()],
      machine: { layers: [layer({ play: { clip: "c" }, idle: {} }, { transitions: [] })] },
    });
    for (let k = 0; k < 4; k++) i.advance(B); // clip time 1.0: at the end
    expect(Math.abs(num(i, "n.x"))).toBeLessThan(1);
    // Before the ramp starts the amplitude is full (τ = 0.5 here).
    const mid = mk({
      clips: {
        c: {
          duration: 1,
          loop: "once",
          tracks: { "n.x": 0 },
          osc: { "n.x": { amp: 10, freq: 0.25, wave: "sine" } },
          oscEnvelope: { out: 0.5 },
        },
      },
      nodes: [rect()],
      machine: { layers: [layer({ play: { clip: "c" }, idle: {} }, { transitions: [] })] },
    });
    mid.advance(B);
    mid.advance(B);
    expect(num(mid, "n.x")).toBeCloseTo(10 * Math.sin(2 * Math.PI * 0.25 * 0.5), 3);
  });
});

describe("§4 poses", () => {
  it("§4: pose keys expand to keyframes for every property the pose names", () => {
    const i = mk({
      poses: { wide: { "n.x": 100 }, narrow: { "n.x": 0 } },
      clips: { c: { duration: 1, poses: [{ t: 0, pose: "wide" }, { t: 1, pose: "narrow", ease: "linear" }] } },
      nodes: [rect()],
      machine: { layers: [layer({ play: { clip: "c" }, idle: {} }, { transitions: [] })] },
    });
    i.advance(B);
    i.advance(B);
    expect(num(i, "n.x")).toBeCloseTo(50, 3);
  });

  it("§4: an explicit track wins over a pose naming the same property", () => {
    const i = mk({
      poses: { wide: { "n.x": 100 } },
      clips: {
        c: { duration: 1, tracks: { "n.x": [{ t: 0, v: 7 }] }, poses: [{ t: 0, pose: "wide" }] },
      },
      nodes: [rect()],
      machine: { layers: [layer({ play: { clip: "c" }, idle: {} }, { transitions: [] })] },
    });
    i.advance(B);
    expect(num(i, "n.x")).toBeCloseTo(7, 6);
  });

  it("§4: a pose may $extends another and override single properties", () => {
    const i = mk({
      poses: { base: { "n.x": 100, "n.y": 0 }, derived: { $extends: "base", "n.y": 50 } },
      clips: { c: { duration: 1, poses: [{ t: 0, pose: "derived" }] } },
      nodes: [rect()],
      machine: { layers: [layer({ play: { clip: "c" }, idle: {} }, { transitions: [] })] },
    });
    i.advance(DT);
    expect(num(i, "n.x")).toBeCloseTo(100, 4);
    expect(num(i, "n.y")).toBeCloseTo(50, 4);
  });

  it("§4: a state may hold a pose with no clip", () => {
    const i = mk({
      poses: { far: { "n.x": 30 } },
      nodes: [rect()],
      machine: { layers: [layer({ play: { pose: "far" }, idle: {} }, { transitions: [] })] },
    });
    step(i, 2);
    expect(num(i, "n.x")).toBeCloseTo(30, 4);
  });
});

describe("§4.1 blend of clips (1D)", () => {
  it("§4: a 1D blend picks the clip value by the number input", () => {
    const i = mk({
      clips: {
        lo: { duration: 1, tracks: { "n.x": [{ t: 0, v: 0 }] } },
        hi: { duration: 1, tracks: { "n.x": [{ t: 0, v: 100 }] } },
      },
      nodes: [rect()],
      machine: {
        inputs: { w: { type: "number" as const, default: 0 } },
        layers: [
          layer({ blend: { blend: { input: "w", clips: [{ clip: "lo", at: 0 }, { clip: "hi", at: 1 }] } }, idle: {} }, { transitions: [] }),
        ],
      },
    });
    i.setInput("w", 0.5);
    step(i, 1);
    expect(num(i, "n.x")).toBeCloseTo(50, 1);
    i.setInput("w", 1);
    step(i, 1);
    expect(num(i, "n.x")).toBeCloseTo(100, 4);
  });
});
