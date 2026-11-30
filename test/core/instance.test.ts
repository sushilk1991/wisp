import { describe, expect, it } from "vitest";
import fixtureJson from "./fixtures/creature.wisp.json";
import { createInstance, parse } from "../../src/core/index.ts";
import type { WispDoc, WispEvent } from "../../src/core/types.ts";

function loadFixture(): WispDoc {
  const res = parse(fixtureJson);
  expect(res.diagnostics).toEqual([]);
  expect(res.doc).toBeDefined();
  return res.doc!;
}

function parseDoc(raw: unknown): WispDoc {
  const res = parse(raw);
  expect(res.diagnostics, JSON.stringify(res.diagnostics)).toEqual([]);
  return res.doc!;
}

describe("WispInstance — core scenarios (SPEC §§3-8)", () => {
  it("no leaks: property not driven by new state returns to underlying value over crossfade", () => {
    const doc = parseDoc({
      wisp: "0.1",
      name: "no-leak",
      artboard: { width: 200, height: 200 },
      nodes: [{ id: "box", type: "rect", cx: 100, cy: 100, width: 40, height: 40, fill: "#000" }],
      poses: { tilted: { "box.rotation": 40, "box.x": 50 } },
      machine: {
        inputs: { go: { type: "trigger" } },
        layers: [
          {
            name: "base",
            initial: "tilted",
            states: {
              tilted: { pose: "tilted" },
              rest: {}, // drives nothing
            },
            transitions: [{ from: "tilted", to: "rest", when: "go", duration: 0.4, ease: "linear" }],
          },
        ],
      },
    });

    const inst = createInstance(doc);
    expect(inst.value("box.rotation")).toBeCloseTo(40, 5);
    expect(inst.value("box.x")).toBeCloseTo(50, 5);

    inst.fire("go");
    inst.advance(0.0); // advance(0) does not rotate triggers or fire transitions (SPEC §7 Rev 0.1.2)
    expect(inst.states().base).toBe("tilted");
    expect(inst.value("box.rotation")).toBeCloseTo(40, 5);

    inst.advance(0.01); // fires transition, elapsed = 0 -> snapshot still at 40 (no pop)
    expect(inst.states().base).toBe("rest");
    expect(inst.value("box.rotation")).toBeCloseTo(40, 5);

    inst.advance(0.2); // halfway through 0.4s linear crossfade
    expect(inst.value("box.rotation")).toBeCloseTo(20, 4);
    expect(inst.value("box.x")).toBeCloseTo(25, 4);

    inst.advance(0.2); // complete -> back to rest (0) with no leak!
    expect(inst.value("box.rotation")).toBeCloseTo(0, 5);
    expect(inst.value("box.x")).toBeCloseTo(0, 5);
    expect(inst.layer("base")?.transition).toBeUndefined();
  });

  it("no pops: interrupting a crossfade midway never jumps by more than one frame of motion", () => {
    const doc = parseDoc({
      wisp: "0.1",
      name: "interrupt",
      artboard: { width: 200, height: 200 },
      nodes: [{ id: "n", type: "rect", cx: 100, cy: 100, width: 20, height: 20, fill: "#000" }],
      poses: {
        a: { "n.x": 0 },
        b: { "n.x": 100 },
        c: { "n.x": -100 },
      },
      machine: {
        inputs: {
          toB: { type: "trigger" },
          toC: { type: "trigger" },
        },
        layers: [
          {
            name: "main",
            initial: "a",
            states: { a: { pose: "a" }, b: { pose: "b" }, c: { pose: "c" } },
            transitions: [
              { from: "a", to: "b", when: "toB", duration: 0.5, ease: "inOutSine" },
              { from: "*", to: "c", when: "toC", duration: 0.5, ease: "inOutSine" },
            ],
          },
        ],
      },
    });

    const inst = createInstance(doc);
    const dt = 1 / 60;
    const xs: number[] = [inst.value("n.x") as number];

    inst.fire("toB");
    for (let i = 0; i < 15; i++) {
      // 0.25s = halfway through A -> B
      inst.advance(dt);
      xs.push(inst.value("n.x") as number);
    }
    expect(inst.layer("main")?.state).toBe("b");
    expect(inst.layer("main")?.transition).toBeDefined();

    // Interrupt mid-crossfade to C!
    inst.fire("toC");
    for (let i = 0; i < 40; i++) {
      inst.advance(dt);
      xs.push(inst.value("n.x") as number);
    }

    // Max single-frame delta across the entire trajectory (max slope of inOutSine over 150px in 0.5s is ~7.8 px/frame)
    let maxStep = 0;
    for (let i = 1; i < xs.length; i++) {
      const diff = Math.abs(xs[i] - xs[i - 1]);
      if (diff > maxStep) maxStep = diff;
    }
    expect(maxStep).toBeLessThan(10);
    expect(xs[xs.length - 1]).toBeCloseTo(-100, 4);
  });

  it("triggers are visible for exactly one step to every layer, then cleared", () => {
    const doc = loadFixture();
    const inst = createInstance(doc);

    // "cry" triggers BOTH layer "mood" (idle -> cry) and layer "gesture" (none -> nodding)
    inst.fire("cry");
    inst.advance(1 / 60);
    expect(inst.states()).toEqual({ mood: "cry", gesture: "nodding" });

    // Force back to initial states without firing again -> trigger must already be cleared!
    inst.forceState("mood", "idle");
    inst.forceState("gesture", "none");
    inst.advance(1 / 60);
    expect(inst.states()).toEqual({ mood: "idle", gesture: "none" });
  });

  it("add layers offset the layer below; override layers replace it", () => {
    const doc = parseDoc({
      wisp: "0.1",
      name: "layers",
      artboard: { width: 200, height: 200 },
      nodes: [{ id: "n", type: "rect", cx: 100, cy: 100, width: 20, height: 20, fill: "#000" }],
      poses: {
        basePose: { "n.x": 10, "n.y": 20 },
        overPose: { "n.x": 100 }, // overrides x only; y stays 20
        addPose: { "n.x": 5, "n.y": -7 },
      },
      machine: {
        layers: [
          { name: "l0", mode: "override", initial: "s", states: { s: { pose: "basePose" } } },
          { name: "l1", mode: "override", initial: "s", states: { s: { pose: "overPose" } } },
          { name: "l2", mode: "add", initial: "s", states: { s: { pose: "addPose" } } },
        ],
      },
    });

    const inst = createInstance(doc);
    expect(inst.value("n.x")).toBeCloseTo(105, 5); // 100 + 5
    expect(inst.value("n.y")).toBeCloseTo(13, 5); // 20 - 7
  });

  it("lookX/lookY, mix(), is(), wx/wy, and springs follow target with lag and settle", () => {
    const doc = loadFixture();
    const inst = createInstance(doc);

    // At rest, pointer is at artboard center (200, 200), pupil origin is (180, 190)
    // Spring starts at rest on its initial target value
    const initialPx = inst.value("pupil.x") as number;
    expect(initialPx).toBeGreaterThan(0); // center (200) is right of pupil (180)

    // Move pointer far right and down: (380, 390)
    inst.pointerMove(380, 390);
    inst.advance(1 / 60);
    const afterOneFrame = inst.value("pupil.x") as number;

    // Advance 1 second so springs settle
    for (let i = 0; i < 60; i++) inst.advance(1 / 60);
    const settledX = inst.value("pupil.x") as number;
    const settledY = inst.value("pupil.y") as number;

    // Lag: after 1 frame it moved toward target, but hasn't jumped straight to settledX
    expect(afterOneFrame).toBeGreaterThan(initialPx);
    expect(afterOneFrame).toBeLessThan(settledX - 0.5);

    // Direction from (180, 190) to (380, 390) is (+200, +200), unit = (1/sqrt2, 1/sqrt2), maxOffset = 8
    expect(settledX).toBeCloseTo(8 / Math.SQRT2, 1);
    expect(settledY).toBeCloseTo(8 / Math.SQRT2, 1);

    // Trigger cry: weight = 1 - 0.5 * mix("mood", "cry") should halve pupil.x once crossfade & spring settle
    inst.fire("cry");
    for (let i = 0; i < 30; i++) inst.advance(1 / 60); // 0.5s into 1s cry clip
    expect(inst.states().mood).toBe("cry");
    const halfX = inst.value("pupil.x") as number;
    expect(halfX).toBeLessThan(settledX * 0.65);
    expect(halfX).toBeGreaterThan(settledX * 0.35);
  });

  it("emitters are deterministic for a seed, respect max, and keep particles alive after rate returns to 0", () => {
    const doc = loadFixture();
    const a = createInstance(doc, { seed: 42 });
    const b = createInstance(doc, { seed: 42 });
    const c = createInstance(doc, { seed: 99 });

    a.fire("cry");
    b.fire("cry");
    c.fire("cry");

    for (let i = 0; i < 45; i++) {
      a.advance(1 / 60);
      b.advance(1 / 60);
      c.advance(1 / 60);
    }

    const opsA = a.displayList().ops.filter((o) => o.op === "path" && o.id.startsWith("tears#"));
    const opsB = b.displayList().ops.filter((o) => o.op === "path" && o.id.startsWith("tears#"));
    const opsC = c.displayList().ops.filter((o) => o.op === "path" && o.id.startsWith("tears#"));

    expect(opsA.length).toBeGreaterThan(0);
    expect(opsA.length).toBeLessThanOrEqual(8); // max: 8
    expect(opsA).toEqual(opsB); // same seed -> identical
    expect(opsA).not.toEqual(opsC); // different seed -> different

    // Force back to idle (rate -> 0) and advance a little: existing particles keep living!
    a.forceState("mood", "idle");
    a.advance(0.05);
    const stillAlive = a.displayList().ops.filter((o) => o.op === "path" && o.id.startsWith("tears#"));
    expect(stillAlive.length).toBeGreaterThan(0);

    // After > max life (0.8s), all particles expire
    for (let i = 0; i < 60; i++) a.advance(1 / 60);
    const afterExpire = a.displayList().ops.filter((o) => o.op === "path" && o.id.startsWith("tears#"));
    expect(afterExpire.length).toBe(0);
  });

  it("emits clip events once per pass, statechange events, and onEnter/onExit events", () => {
    const doc = loadFixture();
    const inst = createInstance(doc);
    const events: WispEvent[] = [];
    const unsub = inst.on("*", (e) => events.push(e));

    inst.fire("cry");
    for (let i = 0; i < 80; i++) inst.advance(1 / 60); // > 1.0s so cry finishes and returns to idle
    unsub();

    const names = events.filter((e) => e.type === "event").map((e) => e.name);
    expect(names).toEqual(["entered_cry", "sob", "exited_cry"]);

    const changes = events
      .filter((e) => e.type === "statechange" && e.layer === "mood")
      .map((e) => `${(e as { from: string }).from}->${(e as { to: string }).to}`);
    expect(changes).toEqual(["idle->cry", "cry->idle"]);
  });

  it("handles pointer listeners (enter, leave, click), hitTest, worldBounds, and clip ops", () => {
    const doc = loadFixture();
    const inst = createInstance(doc);

    // Display list should contain save/clip/restore around pupil
    const dl = inst.displayList();
    expect(dl.ops.some((o) => o.op === "save")).toBe(true);
    expect(dl.ops.some((o) => o.op === "clip")).toBe(true);
    expect(dl.ops.some((o) => o.op === "restore")).toBe(true);

    // worldBounds of face: ellipse centered (200, 200) rx=70 ry=65
    const fb = inst.worldBounds("face");
    expect(fb).not.toBeNull();
    expect(fb!.x).toBeCloseTo(130, 1);
    expect(fb!.y).toBeCloseTo(135, 1);
    expect(fb!.width).toBeCloseTo(140, 1);
    expect(fb!.height).toBeCloseTo(130, 1);

    // hitTest at (180, 190): front-most is pupil, then eye_clip, then face
    const hits = inst.hitTest(180, 190);
    expect(hits[0]).toBe("pupil");
    expect(hits).toContain("eye_clip");
    expect(hits).toContain("face");

    // pointerenter sets alert=true, pointerleave sets alert=false
    inst.pointerMove(200, 200);
    inst.advance(1 / 60);
    expect(inst.getInput("alert")).toBe(true);

    inst.pointerMove(10, 10);
    inst.advance(1 / 60);
    expect(inst.getInput("alert")).toBe(false);

    // click on face fires "cheer" -> mood transitions to "happy"
    // And explicit track head.rotation (12) wins over super_happy pose (10), while head.scaleX/Y = 1.05 from $extends!
    inst.pointerDown(200, 200);
    inst.pointerUp(200, 200);
    for (let i = 0; i < 20; i++) inst.advance(1 / 60);
    expect(inst.states().mood).toBe("happy");
    expect(inst.value("head.rotation")).toBeCloseTo(12, 4);
    expect(inst.value("head.scaleX")).toBeCloseTo(1.05, 4);
    expect(inst.value("head.scaleY")).toBeCloseTo(1.05, 4);
  });

  it("supports 1D blend states, pingpong clips, oscEnvelope, after ranges, and rand() in actions", () => {
    const doc = parseDoc({
      wisp: "0.1",
      name: "advanced",
      artboard: { width: 200, height: 200 },
      nodes: [{ id: "dot", type: "ellipse", cx: 100, cy: 100, rx: 10, ry: 10, fill: "#000" }],
      clips: {
        low: { duration: 1, tracks: { "dot.x": 0 } },
        high: { duration: 1, tracks: { "dot.x": 100 } },
        bounce: {
          duration: 1,
          loop: "pingpong",
          tracks: {
            "dot.y": [
              { t: 0, v: 0, ease: "linear" },
              { t: 1, v: 50, ease: "linear" },
            ],
          },
        },
        shiver: {
          duration: 1,
          loop: "once",
          osc: { "dot.x": { wave: "square", amp: 10, freq: 1 } },
          oscEnvelope: { in: 0.2, out: 0.2 },
        },
      },
      machine: {
        inputs: {
          mixVal: { type: "number", default: 0.25, min: 0, max: 1 },
          rVal: { type: "number", default: 0 },
        },
        layers: [
          {
            name: "blendLayer",
            initial: "blending",
            states: {
              blending: {
                blend: {
                  input: "mixVal",
                  clips: [
                    { clip: "low", at: 0 },
                    { clip: "high", at: 1 },
                  ],
                },
              },
              next: {
                clip: "shiver",
                onEnter: [{ set: { rVal: "rand()" } }],
              },
            },
            transitions: [{ from: "blending", to: "next", after: [0.3, 0.5], duration: 0 }],
          },
          {
            name: "pp",
            mode: "add",
            initial: "go",
            states: { go: { clip: "bounce" } },
          },
        ],
      },
    });

    const inst = createInstance(doc, { seed: 7 });
    expect(inst.value("dot.x")).toBeCloseTo(25, 4);

    // Pingpong check: at t = 1.5s, pingpong reflects back to clipTime = 0.5 => dot.y = 25
    // And after [0.3, 0.5] transitions blendLayer to "next" and sets rVal via rand() on next step
    for (let i = 0; i < 90; i++) inst.advance(1 / 60); // 1.5s
    expect(inst.states().blendLayer).toBe("next");
    expect(inst.value("dot.y")).toBeCloseTo(25, 2);
    const rv = inst.getInput("rVal") as number;
    expect(rv).toBeGreaterThanOrEqual(0);
    expect(rv).toBeLessThan(1);
    expect(rv).not.toBe(0);
  });

  it("listener precedence (SPEC §5.3): child target beats ancestor group even when ancestor has a later sibling", () => {
    const doc = parseDoc({
      wisp: "0.1",
      name: "nested-click-repro",
      artboard: { width: 200, height: 200 },
      nodes: [
        {
          id: "head",
          type: "group",
          children: [
            { id: "headShape", type: "ellipse", cx: 100, cy: 100, rx: 60, ry: 60, fill: "#ffd0a0" },
            { id: "nose", type: "ellipse", cx: 100, cy: 100, rx: 15, ry: 12, fill: "#e09060" },
            { id: "mouth", type: "ellipse", cx: 100, cy: 130, rx: 20, ry: 8, fill: "#903030" },
          ],
        },
      ],
      machine: {
        inputs: { boop: { type: "trigger" }, pat: { type: "trigger" } },
        layers: [
          {
            name: "mood",
            initial: "idle",
            states: { idle: {}, surprise: {}, love: {} },
            transitions: [
              { from: "*", to: "surprise", when: "boop" },
              { from: "*", to: "love", when: "pat" },
            ],
          },
        ],
        listeners: [
          { on: "click", target: "head", do: [{ fire: "pat" }] },
          { on: "click", target: "nose", do: [{ fire: "boop" }] },
        ],
      },
    });

    const inst = createInstance(doc);
    // Click on nose (100, 100): nose beats ancestor head even though head is listed first and has later child mouth
    inst.pointerDown(100, 100);
    inst.pointerUp(100, 100);
    inst.advance(1 / 60); // processes click -> queues boop trigger
    inst.advance(1 / 60); // transitions on boop
    expect(inst.states().mood).toBe("surprise");

    // Click on cheek/forehead (100, 60): hits headShape only -> head listener fires pat -> love
    inst.pointerDown(100, 60);
    inst.pointerUp(100, 60);
    inst.advance(1 / 60);
    inst.advance(1 / 60);
    expect(inst.states().mood).toBe("love");
  });

  it("tracks pointer.present vs pointer.inside (SPEC §6 errata 0.1.4)", () => {
    const doc = parseDoc({
      wisp: "0.1",
      name: "pointer-present-inside",
      artboard: { width: 400, height: 300 },
      nodes: [
        { id: "p", type: "rect", cx: 10, cy: 10, width: 10, height: 10, fill: "#000" },
        { id: "i", type: "rect", cx: 10, cy: 10, width: 10, height: 10, fill: "#000" },
        { id: "pos", type: "rect", cx: 10, cy: 10, width: 10, height: 10, fill: "#000" },
        { id: "idl", type: "rect", cx: 10, cy: 10, width: 10, height: 10, fill: "#000" },
      ],
      bindings: [
        { target: "p.x", expr: "pointer.present ? 1 : 0", mode: "set" },
        { target: "i.x", expr: "pointer.inside ? 1 : 0", mode: "set" },
        { target: "pos.x", expr: "pointer.x", mode: "set" },
        { target: "pos.y", expr: "pointer.y", mode: "set" },
        { target: "idl.x", expr: "pointer.idle", mode: "set" },
      ],
    });

    const inst = createInstance(doc);
    // Initial: neither present nor inside; position at artboard center; idle large
    expect(inst.value("p.x")).toBe(0);
    expect(inst.value("i.x")).toBe(0);
    expect(inst.value("pos.x")).toBe(200);
    expect(inst.value("pos.y")).toBe(150);
    expect(inst.value("idl.x") as number).toBeGreaterThanOrEqual(1e8);

    // Move inside artboard
    inst.pointerMove(120, 80);
    inst.advance(1 / 60);
    expect(inst.value("p.x")).toBe(1);
    expect(inst.value("i.x")).toBe(1);
    expect(inst.value("pos.x")).toBe(120);
    expect(inst.value("pos.y")).toBe(80);
    expect(inst.value("idl.x")).toBe(0);

    // Move outside artboard (window tracking)
    inst.pointerMove(-40, 150);
    inst.advance(1 / 60);
    expect(inst.value("p.x")).toBe(1);
    expect(inst.value("i.x")).toBe(0);
    expect(inst.value("pos.x")).toBe(-40);
    expect(inst.value("pos.y")).toBe(150);

    // Leave: both false, x/y preserved, idle keeps counting
    inst.pointerLeave();
    inst.advance(0.1);
    expect(inst.value("p.x")).toBe(0);
    expect(inst.value("i.x")).toBe(0);
    expect(inst.value("pos.x")).toBe(-40);
    expect(inst.value("pos.y")).toBe(150);
    expect(inst.value("idl.x") as number).toBeCloseTo(0.1, 4);

    inst.advance(0.1);
    expect(inst.value("idl.x") as number).toBeCloseTo(0.2, 4);
  });
});
