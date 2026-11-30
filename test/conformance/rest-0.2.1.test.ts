/**
 * Conformance: SPEC §19 — Rest detection (0.2.1).
 *
 * Written strictly from docs/SPEC.md §19 using only the black-box public API:
 * - Before the first advance (`settled === false`, `awake()` non-empty)
 * - `advance(0)` leaves `settled` unchanged
 * - Each of the 7 conditions failing on its own (a document failing only that condition)
 * - Every state-changing host call clearing `settled` immediately before the next advance
 * - No-op `setInput` (same value) leaving `settled` true
 * - Springs (binding spring, lag binding, smoothed input) crossing the 1e-3 threshold
 * - Particles dying out after emission stops
 * - Clock & pointer-velocity readers (`time`, `dt`, `noise()`, `pointer.idle`, `pointer.vx/vy/speed`)
 * - The guarantee: 30 more steps after `settled` change no display-list number by > 1e-3,
 *   emit no events, and change no states
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, it, expect, mk, rect, step, events, layer, DT } from "./helpers.ts";
import type { DisplayList, WispInstance } from "./helpers.ts";

const FONT_B64 = readFileSync(
  fileURLToPath(new URL("../fixtures/fonts/WispTestSans-Regular.ttf", import.meta.url)),
).toString("base64");

function maxDisplayListDelta(a: DisplayList, b: DisplayList): number {
  let maxDelta = 0;
  function visit(left: unknown, right: unknown): void {
    if (left === right) return;
    if (typeof left === "number" && typeof right === "number") {
      maxDelta = Math.max(maxDelta, Math.abs(left - right));
      return;
    }
    if (Array.isArray(left) && Array.isArray(right)) {
      expect(left.length).toBe(right.length);
      for (let i = 0; i < left.length; i++) visit(left[i], right[i]);
      return;
    }
    if (left && right && typeof left === "object" && typeof right === "object") {
      const l = left as Record<string, unknown>;
      const r = right as Record<string, unknown>;
      const keys = new Set([...Object.keys(l), ...Object.keys(r)]);
      for (const k of keys) visit(l[k], r[k]);
      return;
    }
    expect(left).toEqual(right);
  }
  visit(a, b);
  return maxDelta;
}

/** Assert the SPEC §19 guarantee: 30 more steps after settled change nothing > 1e-3, emit nothing, change no state. */
function assertRestGuarantee(inst: WispInstance, extraSteps = 30): void {
  expect(inst.settled).toBe(true);
  expect(inst.awake()).toEqual([]);
  const baselineDl = structuredClone(inst.displayList());
  const baselineStates = inst.states();
  const evs = events(inst);
  for (let s = 0; s < extraSteps; s++) {
    inst.advance(DT);
    expect(inst.settled).toBe(true);
    expect(inst.awake()).toEqual([]);
    expect(inst.states()).toEqual(baselineStates);
    expect(evs).toEqual([]);
    expect(maxDisplayListDelta(baselineDl, inst.displayList())).toBeLessThanOrEqual(1e-3);
  }
}

describe("§19 rest detection: lifecycle, advance(0), and host calls", () => {
  it("§19: settled is false before the first advance, and advance(0) leaves it unchanged", () => {
    const inst = mk({ nodes: [rect()] });
    expect(inst.settled).toBe(false);
    expect(inst.awake().length).toBeGreaterThan(0);

    // advance(0) before first advance leaves settled false
    inst.advance(0);
    expect(inst.settled).toBe(false);
    expect(inst.awake().length).toBeGreaterThan(0);

    // First positive advance on a static document settles
    inst.advance(DT);
    expect(inst.settled).toBe(true);
    expect(inst.awake()).toEqual([]);

    // advance(0) while settled leaves settled true
    inst.advance(0);
    expect(inst.settled).toBe(true);
    expect(inst.awake()).toEqual([]);

    assertRestGuarantee(inst);
  });

  it("§19: every state-changing call clears settled at once; no-op setInput does not", () => {
    const makeInteractive = () =>
      mk({
        nodes: [rect()],
        machine: {
          inputs: {
            flag: { type: "bool", default: false },
            level: { type: "number", default: 1, min: 0, max: 10 },
            label: { type: "string", default: "ok" },
            ping: { type: "trigger" },
          },
          layers: [layer({ a: {}, b: {} })],
        },
      });

    // No-op setInput (same value) must NOT clear settled
    {
      const inst = makeInteractive();
      inst.advance(DT);
      expect(inst.settled).toBe(true);
      inst.setInput("flag", false);
      inst.setInput("level", 1);
      inst.setInput("label", "ok");
      expect(inst.settled).toBe(true);
    }

    // Each state-changing call clears settled immediately (before the next advance)
    const calls: [string, (i: WispInstance) => void][] = [
      ["setInput(bool)", (i) => i.setInput("flag", true)],
      ["setInput(number)", (i) => i.setInput("level", 2)],
      ["setInput(string)", (i) => i.setInput("label", "changed")],
      ["fire(trigger)", (i) => i.fire("ping")],
      ["pointerMove", (i) => i.pointerMove(100, 100)],
      ["pointerDown", (i) => i.pointerDown(100, 100)],
      ["pointerUp", (i) => i.pointerUp(100, 100)],
      ["pointerLeave", (i) => i.pointerLeave()],
      ["pointerCancel", (i) => i.pointerCancel()],
      ["forceState", (i) => i.forceState("l", "b")],
    ];

    for (const [label, fn] of calls) {
      const inst = makeInteractive();
      inst.advance(DT);
      expect(inst.settled, `${label}: initially settled`).toBe(true);

      fn(inst);
      expect(inst.settled, `${label}: cleared immediately`).toBe(false);
      expect(inst.awake().length, `${label}: awake() non-empty`).toBeGreaterThan(0);

      // advance(0) keeps it false (unchanged)
      inst.advance(0);
      expect(inst.settled, `${label}: advance(0) preserves false`).toBe(false);

      // First advance after call is non-quiet (condition 1 fails)
      inst.advance(DT);
      expect(inst.settled, `${label}: step after host call is not quiet`).toBe(false);

      // Next quiet step settles again
      inst.advance(DT);
      expect(inst.settled, `${label}: subsequent quiet step settles`).toBe(true);
      assertRestGuarantee(inst);
    }
  });
});

describe("§19 rest detection: each of the 7 conditions individually", () => {
  it("§19 cond 1: quiet step fails when trigger pending, state changed, action ran, or event emitted", () => {
    const inst = mk({
      nodes: [rect()],
      clips: {
        ping: {
          duration: 0.1,
          loop: "once",
          tracks: { "n.x": [{ t: 0, v: 0 }, { t: 0.1, v: 10 }] },
          events: [{ t: 0.1, name: "done" }],
        },
      },
      machine: {
        inputs: { go: { type: "trigger" } },
        layers: [
          layer(
            { idle: {}, play: { clip: "ping", onEnter: [{ emit: "entered" }] } },
            { transitions: [{ from: "idle", to: "play", when: "go", duration: 0 }] },
          ),
        ],
      },
    });
    inst.advance(DT);
    expect(inst.settled).toBe(true);

    // Fire trigger -> cleared immediately
    const evs = events(inst);
    inst.fire("go");
    expect(inst.settled).toBe(false);

    // Step 1: trigger consumed, state changed, onEnter action ran, event emitted
    inst.advance(DT);
    expect(inst.states().l).toBe("play");
    expect(inst.settled).toBe(false);

    // Advance until the clip event at t=0.1 fires; on that step cond 1 fails even though clip reached end
    evs.length = 0;
    for (let k = 0; k < 10 && !evs.some((e) => e.type === "event" && e.name === "done"); k++) {
      inst.advance(DT);
    }
    expect(evs.some((e) => e.type === "event" && e.name === "done")).toBe(true);
    expect(inst.settled).toBe(false);

    // Next quiet step after event emitted -> settles!
    inst.advance(DT);
    expect(inst.settled).toBe(true);
    assertRestGuarantee(inst);
  });

  it("§19 cond 2: active crossfade transition keeps instance awake until finished", () => {
    const inst = mk({
      nodes: [rect()],
      poses: { shifted: { "n.x": 50 } },
      machine: {
        inputs: { go: { type: "bool", default: false } },
        layers: [
          layer(
            { a: {}, b: { pose: "shifted" } },
            { transitions: [{ from: "a", to: "b", when: "go", duration: 0.25 }] },
          ),
        ],
      },
    });
    inst.advance(DT);
    expect(inst.settled).toBe(true);

    inst.setInput("go", true);
    inst.advance(DT); // transition starts (elapsed = 0)
    expect(inst.states().l).toBe("b");
    expect(inst.settled).toBe(false);

    // Midway through crossfade (t = 0.1s < 0.25s) -> still in transition
    step(inst, 6);
    expect(inst.settled).toBe(false);
    expect(inst.awake().some((r) => /transition/i.test(r))).toBe(true);

    // Finish crossfade (16/60 = 0.267s > 0.25s)
    step(inst, 10);
    expect(inst.layer("l")?.transition).toBeUndefined();
    expect(inst.settled).toBe(true);
    assertRestGuarantee(inst);
  });

  it("§19 cond 3: looping clip, unfinished once clip, oscillator, and blend clips", () => {
    // 3a: looping clip never settles
    const loopInst = mk({
      nodes: [rect()],
      clips: { bob: { duration: 0.5, loop: "loop", tracks: { "n.y": [{ t: 0, v: 0 }, { t: 0.5, v: 0 }] } } },
      machine: { layers: [layer({ a: { clip: "bob" } })] },
    });
    step(loopInst, 60);
    expect(loopInst.settled).toBe(false);
    expect(loopInst.awake().some((r) => /loop/i.test(r))).toBe(true);

    // 3b: pingpong clip never settles
    const ppInst = mk({
      nodes: [rect()],
      clips: { pp: { duration: 0.5, loop: "pingpong", tracks: { "n.y": [{ t: 0, v: 0 }, { t: 0.5, v: 10 }] } } },
      machine: { layers: [layer({ a: { clip: "pp" } })] },
    });
    step(ppInst, 60);
    expect(ppInst.settled).toBe(false);

    // 3c: once clip with oscillator never settles even after duration
    const oscInst = mk({
      nodes: [rect()],
      clips: {
        shimmer: {
          duration: 0.2,
          loop: "once",
          tracks: { "n.x": 0 },
          osc: { "n.y": { amp: 2, freq: 1 } },
        },
      },
      machine: { layers: [layer({ a: { clip: "shimmer" } })] },
    });
    step(oscInst, 30);
    expect(oscInst.settled).toBe(false);
    expect(oscInst.awake().some((r) => /osc/i.test(r))).toBe(true);

    // 3d: plain once clip settles once stateTime >= duration
    const onceInst = mk({
      nodes: [rect()],
      clips: { slide: { duration: 0.25, loop: "once", tracks: { "n.x": [{ t: 0, v: 0 }, { t: 0.25, v: 40 }] } } },
      machine: { layers: [layer({ a: { clip: "slide" } })] },
    });
    step(onceInst, 10); // 0.167s < 0.25s
    expect(onceInst.settled).toBe(false);
    step(onceInst, 6); // 0.267s >= 0.25s
    expect(onceInst.settled).toBe(true);
    assertRestGuarantee(onceInst);

    // 3e: blend state settles only when ALL blended clips are once, finished, and oscillator-free
    const blendInst = mk({
      nodes: [rect()],
      clips: {
        short: { duration: 0.1, loop: "once", tracks: { "n.x": [{ t: 0, v: 0 }, { t: 0.1, v: 10 }] } },
        long: { duration: 0.3, loop: "once", tracks: { "n.x": [{ t: 0, v: 0 }, { t: 0.3, v: 20 }] } },
      },
      machine: {
        inputs: { w: { type: "number", default: 0 } },
        layers: [layer({ b: { blend: { input: "w", clips: [{ clip: "short", at: 0 }, { clip: "long", at: 1 }] } } })],
      },
    });
    step(blendInst, 10); // 0.167s: short ended, long still playing
    expect(blendInst.settled).toBe(false);
    step(blendInst, 10); // 0.333s: both ended
    expect(blendInst.settled).toBe(true);
    assertRestGuarantee(blendInst);
  });

  it("§19 cond 4: pending timed exit (`after`, including wildcard `*`) keeps instance awake", () => {
    const inst = mk({
      nodes: [rect()],
      machine: {
        inputs: { ready: { type: "bool", default: false } },
        layers: [
          layer(
            { a: {}, b: {} },
            { transitions: [{ from: "*", to: "b", after: 0.3, when: "ready" }] },
          ),
        ],
      },
    });
    // At t = 0.1s (< 0.3s): timed exit is still pending even though `ready` is false
    step(inst, 6);
    expect(inst.settled).toBe(false);
    expect(inst.awake().some((r) => /timed|after|transition/i.test(r))).toBe(true);

    // Once stateTime >= 0.3s (19 steps = 0.317s) and `ready` is false, timed exit is no longer pending
    step(inst, 13);
    expect(inst.states().l).toBe("a");
    expect(inst.settled).toBe(true);
    assertRestGuarantee(inst);
  });

  it("§19 cond 5: binding spring, lag binding, and smoothed input settle once within 1e-3", () => {
    // 5a: binding smooth spring
    const springInst = mk({
      nodes: [rect()],
      machine: {
        inputs: { target: { type: "number", default: 0 } },
        layers: [layer({ a: {} })],
      },
      bindings: [{ target: "n.x", expr: "target", spring: { smooth: 0.08 } }],
    });
    springInst.advance(DT);
    expect(springInst.settled).toBe(true);

    springInst.setInput("target", 50);
    expect(springInst.settled).toBe(false);
    step(springInst, 5);
    expect(springInst.settled).toBe(false);
    expect(springInst.awake().some((r) => /spring/i.test(r))).toBe(true);

    // Advance until settled (critically damped smooth=0.08 settles well within 2s)
    for (let i = 0; i < 180 && !springInst.settled; i++) springInst.advance(DT);
    expect(springInst.settled).toBe(true);
    assertRestGuarantee(springInst);

    // 5b: lag output binding
    const lagInst = mk({
      nodes: [rect()],
      machine: {
        inputs: { target: { type: "number", default: 0 } },
        layers: [layer({ a: {} })],
      },
      bindings: [
        { target: "n.rotation", expr: "target", spring: { stiffness: 140, damping: 20 }, output: "lag", gain: 1 },
      ],
    });
    lagInst.advance(DT);
    expect(lagInst.settled).toBe(true);

    lagInst.setInput("target", 20);
    step(lagInst, 5);
    expect(lagInst.settled).toBe(false);
    for (let i = 0; i < 240 && !lagInst.settled; i++) lagInst.advance(DT);
    expect(lagInst.settled).toBe(true);
    assertRestGuarantee(lagInst);

    // 5c: smoothed number input
    const smInst = mk({
      nodes: [rect()],
      machine: {
        inputs: { v: { type: "number", default: 0, smooth: 0.08 } },
        layers: [layer({ a: {} })],
      },
      bindings: [{ target: "n.x", expr: "v" }],
    });
    smInst.advance(DT);
    expect(smInst.settled).toBe(true);

    smInst.setInput("v", 20);
    step(smInst, 5);
    expect(smInst.settled).toBe(false);
    expect(smInst.awake().some((r) => /smooth|v/i.test(r))).toBe(true);
    for (let i = 0; i < 180 && !smInst.settled; i++) smInst.advance(DT);
    expect(smInst.settled).toBe(true);
    assertRestGuarantee(smInst);
  });

  it("§19 cond 6: emitter stays awake while emitting and until all live particles die out", () => {
    const inst = mk({
      nodes: [
        {
          id: "sparks",
          type: "emitter",
          x: 200,
          y: 150,
          rate: 0,
          max: 20,
          life: 0.25,
          speed: 40,
          particle: { type: "ellipse", rx: 3, ry: 3, fill: "#ff0" },
        },
      ],
      poses: { burst: { "sparks.rate": 40 } },
      machine: {
        inputs: { on: { type: "bool", default: false } },
        layers: [
          layer(
            { off: {}, on: { pose: "burst" } },
            {
              transitions: [
                { from: "off", to: "on", when: "on", duration: 0 },
                { from: "on", to: "off", when: "!on", duration: 0 },
              ],
            },
          ),
        ],
      },
    });
    inst.advance(DT);
    expect(inst.settled).toBe(true);

    // Turn on emission -> awake while emitting
    inst.setInput("on", true);
    step(inst, 6);
    expect(inst.settled).toBe(false);
    expect(inst.displayList().ops.length).toBeGreaterThan(0);

    // Turn off emission -> still awake while particles live (< 0.25s)
    inst.setInput("on", false);
    step(inst, 3);
    expect(inst.settled).toBe(false);
    expect(inst.displayList().ops.length).toBeGreaterThan(0);

    // Advance past max particle life (0.25s = 15 frames) -> particles die out and instance settles
    step(inst, 20);
    expect(inst.displayList().ops.length).toBe(0);
    expect(inst.settled).toBe(true);
    assertRestGuarantee(inst);
  });

  it("§19 cond 7: clock readers (time, dt, noise, pointer.idle) never settle; pointer velocity settles once decayed", () => {
    // Clock readers in binding expr
    for (const expr of ["time", "dt * 10", "noise(1)", "pointer.idle"]) {
      const inst = mk({
        nodes: [rect()],
        bindings: [{ target: "n.x", expr }],
      });
      step(inst, 10);
      expect(inst.settled, `binding expr "${expr}" must never settle`).toBe(false);
      expect(inst.awake().length).toBeGreaterThan(0);
    }

    // Clock reader in text template
    const txtInst = mk({
      fonts: { ui: { data: FONT_B64 } },
      nodes: [{ id: "t", type: "text", text: "t=${time:1}", font: "ui", size: 20, fill: "#fff" }],
    });
    step(txtInst, 10);
    expect(txtInst.settled).toBe(false);

    // Clock reader in transition leaving current state vs non-current state
    const trInst = mk({
      nodes: [rect()],
      machine: {
        inputs: { go: { type: "bool", default: false } },
        layers: [
          layer(
            { a: {}, b: {} },
            {
              transitions: [
                { from: "a", to: "b", when: "go", duration: 0 },
                { from: "a", to: "b", when: "pointer.idle > 9999999999", duration: 0 },
              ],
            },
          ),
        ],
      },
    });
    step(trInst, 5);
    expect(trInst.settled).toBe(false); // in state a, outgoing transition reads pointer.idle

    trInst.setInput("go", true);
    step(trInst, 2); // moves to state b; no outgoing transition from b reads pointer.idle
    expect(trInst.states().l).toBe("b");
    expect(trInst.settled).toBe(true);
    assertRestGuarantee(trInst);

    // pointer.vx / pointer.vy / pointer.speed: awake while moving, settles once decayed <= 1e-3
    const velInst = mk({
      nodes: [rect()],
      bindings: [{ target: "n.x", expr: "pointer.speed * 0.01" }],
    });
    velInst.advance(DT);
    expect(velInst.settled).toBe(true); // initially speed === 0

    velInst.pointerMove(10, 10);
    velInst.advance(DT);
    velInst.pointerMove(110, 10);
    velInst.advance(DT);
    expect(velInst.settled).toBe(false);

    // Let exponential smoothing decay velocity below 1e-3 (~2s)
    for (let i = 0; i < 200 && !velInst.settled; i++) velInst.advance(DT);
    expect(velInst.settled).toBe(true);
    assertRestGuarantee(velInst);

    // Per-reader pointer velocity: reading only pointer.vx settles after vertical-only motion
    const vxInst = mk({
      nodes: [rect()],
      bindings: [{ target: "n.x", expr: "pointer.vx * 0.01" }],
    });
    vxInst.advance(DT);
    expect(vxInst.settled).toBe(true);
    vxInst.pointerMove(200, 100);
    vxInst.advance(DT);
    vxInst.pointerMove(200, 220); // purely vertical -> vx === 0, vy != 0
    vxInst.advance(DT);
    expect(vxInst.settled).toBe(false); // host call step
    vxInst.advance(DT); // quiet step, vx === 0
    expect(vxInst.settled).toBe(true);
    assertRestGuarantee(vxInst);

    // state.time in a transition leaving the current state keeps instance awake
    const stInst = mk({
      nodes: [rect()],
      machine: {
        layers: [
          layer(
            { a: {}, b: {} },
            { transitions: [{ from: "a", to: "b", when: "state.time > 1", duration: 0 }] },
          ),
        ],
      },
    });
    step(stInst, 5);
    expect(stInst.settled).toBe(false);
    expect(stInst.awake().some((r) => r.includes("state.time"))).toBe(true);
  });

  it("§19 cond 8: binding feeding on previous frame (wx/prop) stays awake until converged within 1e-9", () => {
    const inst = mk({
      nodes: [rect({ cx: 0, cy: 0, width: 20, height: 20 })],
      bindings: [{ target: "n.x", expr: "0.5 * wx('n') + 1", mode: "set" }],
    });
    // First advance moves n.x from 1 -> 1.5, so binding output changed -> not settled
    inst.advance(DT);
    expect(inst.settled).toBe(false);
    expect(inst.awake().some((r) => /moving/i.test(r))).toBe(true);

    // Converges geometrically to 2.0 within ~40 steps
    for (let i = 0; i < 80 && !inst.settled; i++) inst.advance(DT);
    expect(inst.settled).toBe(true);
    assertRestGuarantee(inst);
  });
});
