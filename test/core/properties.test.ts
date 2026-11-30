import { describe, expect, it } from "vitest";
import fixtureJson from "./fixtures/creature.wisp.json";
import { createInstance, parse } from "../../src/core/index.ts";
import { SeededRng } from "../../src/core/prng.ts";

describe("property tests — determinism and continuity", () => {
  it("determinism: identical seed and input sequence produce deep-equal display lists across random runs", () => {
    const res = parse(fixtureJson);
    expect(res.doc).toBeDefined();
    const doc = res.doc!;

    for (const seed of [1, 7, 42, 1337]) {
      const a = createInstance(doc, { seed });
      const b = createInstance(doc, { seed });
      const driver = new SeededRng(seed * 997 + 13);

      for (let step = 0; step < 120; step++) {
        const roll = driver.next();
        if (roll < 0.15) {
          const px = driver.range(-50, 450);
          const py = driver.range(-50, 450);
          a.pointerMove(px, py);
          b.pointerMove(px, py);
        } else if (roll < 0.22) {
          const px = driver.range(140, 260);
          const py = driver.range(140, 260);
          a.pointerDown(px, py);
          b.pointerDown(px, py);
          a.pointerUp(px, py);
          b.pointerUp(px, py);
        } else if (roll < 0.28) {
          const trig = driver.next() < 0.5 ? "cry" : "nod";
          a.fire(trig);
          b.fire(trig);
        } else if (roll < 0.32) {
          a.pointerLeave();
          b.pointerLeave();
        }

        const dt = driver.range(1 / 120, 1 / 30);
        a.advance(dt);
        b.advance(dt);

        expect(a.states()).toEqual(b.states());
        expect(a.displayList()).toEqual(b.displayList());
      }
    }
  });

  it("continuity: randomized crossfade interruptions never produce single-frame jumps", () => {
    const parsed = parse({
      wisp: "0.1",
      name: "continuity-fuzz",
      artboard: { width: 400, height: 400 },
      nodes: [
        {
          id: "rig",
          type: "ellipse",
          cx: 200,
          cy: 200,
          rx: 30,
          ry: 30,
          fill: "#3366ff",
        },
      ],
      poses: {
        s0: { "rig.x": 0, "rig.y": 0, "rig.rotation": 0 },
        s1: { "rig.x": 40, "rig.y": -25, "rig.rotation": 25 },
        s2: { "rig.x": -35, "rig.y": 30, "rig.rotation": -20 },
        s3: { "rig.x": 15, "rig.y": 20, "rig.rotation": 15 },
      },
      machine: {
        inputs: {
          t0: { type: "trigger" },
          t1: { type: "trigger" },
          t2: { type: "trigger" },
          t3: { type: "trigger" },
        },
        layers: [
          {
            name: "main",
            initial: "s0",
            states: {
              s0: { pose: "s0" },
              s1: { pose: "s1" },
              s2: { pose: "s2" },
              s3: { pose: "s3" },
            },
            transitions: [
              { from: "*", to: "s0", when: "t0", duration: 0.3, ease: "inOutSine" },
              { from: "*", to: "s1", when: "t1", duration: 0.3, ease: "inOutSine" },
              { from: "*", to: "s2", when: "t2", duration: 0.3, ease: "inOutSine" },
              { from: "*", to: "s3", when: "t3", duration: 0.3, ease: "inOutSine" },
            ],
          },
        ],
      },
    });
    expect(parsed.diagnostics).toEqual([]);
    const inst = createInstance(parsed.doc!, { seed: 5 });
    const driver = new SeededRng(12345);
    const triggers = ["t0", "t1", "t2", "t3"];
    const dt = 1 / 60;

    let prevX = inst.value("rig.x") as number;
    let prevY = inst.value("rig.y") as number;
    let prevRot = inst.value("rig.rotation") as number;

    let maxDx = 0;
    let maxDy = 0;
    let maxDrot = 0;

    for (let f = 0; f < 300; f++) {
      // Interrupt frequently (every ~5-12 frames, well inside 0.3s = 18 frame crossfade!)
      if (driver.next() < 0.14) {
        const idx = Math.floor(driver.next() * triggers.length);
        inst.fire(triggers[idx]);
      }
      inst.advance(dt);
      const x = inst.value("rig.x") as number;
      const y = inst.value("rig.y") as number;
      const rot = inst.value("rig.rotation") as number;

      maxDx = Math.max(maxDx, Math.abs(x - prevX));
      maxDy = Math.max(maxDy, Math.abs(y - prevY));
      maxDrot = Math.max(maxDrot, Math.abs(rot - prevRot));

      prevX = x;
      prevY = y;
      prevRot = rot;
    }

    // Well under SPEC §11 L210 continuity limits (16 px, 14 deg per frame at 60 fps)
    expect(maxDx).toBeLessThan(10);
    expect(maxDy).toBeLessThan(10);
    expect(maxDrot).toBeLessThan(8);
  });
});
