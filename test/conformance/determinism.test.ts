/**
 * Conformance: SPEC §1 rule 4 (determinism per step sequence) and finding F6
 * (independent random streams).
 */
import { describe, it, expect, mk, step, pathOpsWithPrefix, events, stateChanges, DT } from "./helpers.ts";
import type { WispInstance } from "./helpers.ts";

const emitter = (id: string, x: number) => ({
  id,
  type: "emitter" as const,
  x,
  particle: { type: "path" as const, d: "M-1 -1 L1 -1 L1 1 Z", fill: "#ffffff" },
  rate: 20,
  max: 100,
  life: 10,
  speed: [20, 60],
  angle: [0, 360],
});

/** A document with an emitter and a layer that draws a seeded `after` delay. */
const detDoc = (nodes: unknown[] = [emitter("e1", 100)], layers?: unknown[]) => ({
  nodes,
  machine: {
    layers: layers ?? [
      {
        name: "mood",
        initial: "idle",
        states: { idle: {}, restless: {} },
        transitions: [{ from: "idle", to: "restless", after: [0.1, 0.5] }],
      },
    ],
  },
});

function run(i: WispInstance, steps = 60): string {
  for (let k = 0; k < steps; k++) {
    if (k === 10) i.pointerMove(220, 140);
    i.advance(DT);
  }
  return JSON.stringify(i.displayList());
}

function exitDelay(i: WispInstance): number {
  const e = events(i);
  let n = 0;
  while (i.states().mood === "idle" && n < 120) {
    i.advance(DT);
    n++;
  }
  expect(stateChanges(e).length).toBe(1);
  return n * DT;
}

function particles(i: WispInstance, id: string): string {
  return JSON.stringify(pathOpsWithPrefix(i, `${id}#`).map((o) => [o.id, o.transform, o.opacity]));
}

describe("§1.4 determinism", () => {
  it("§1.4: same document, seed and call sequence give deep-equal display lists", () => {
    const a = mk(detDoc(), { seed: 7 });
    const b = mk(detDoc(), { seed: 7 });
    expect(run(a, 90)).toBe(run(b, 90));
  });

  it("§1.4: the default seed is stable", () => {
    const a = mk(detDoc());
    const b = mk(detDoc());
    expect(run(a, 45)).toBe(run(b, 45));
  });

  it("§1.4: a different seed changes emitter particles", () => {
    const a = mk(detDoc(), { seed: 1 });
    const b = mk(detDoc(), { seed: 2 });
    run(a, 30);
    run(b, 30);
    expect(particles(a, "e1")).not.toBe(particles(b, "e1"));
  });

  it("§1.4: a different seed changes `after` range draws", () => {
    const delays = [1, 2, 3, 4, 5, 6].map((seed) => exitDelay(mk(detDoc([], undefined), { seed })));
    expect(new Set(delays).size).toBeGreaterThan(1);
    for (const d of delays) {
      expect(d).toBeGreaterThanOrEqual(0.1 - 1e-9);
      expect(d).toBeLessThanOrEqual(0.5 + DT);
    }
  });

  it("§1.4 F6: adding an unrelated emitter does not change another emitter's particles", () => {
    const a = mk(detDoc([emitter("e1", 100)]), { seed: 3 });
    const b = mk(detDoc([emitter("e1", 100), emitter("e2", 300)]), { seed: 3 });
    run(a, 40);
    run(b, 40);
    expect(particles(b, "e1")).toBe(particles(a, "e1"));
  });

  it("§1.4 F6: adding an unrelated layer does not change another layer's `after` delay", () => {
    const solo = detDoc([], [
      {
        name: "mood",
        initial: "idle",
        states: { idle: {}, restless: {} },
        transitions: [{ from: "idle", to: "restless", after: [0.1, 0.5] }],
      },
    ]);
    const withExtra = detDoc([], [
      {
        name: "mood",
        initial: "idle",
        states: { idle: {}, restless: {} },
        transitions: [{ from: "idle", to: "restless", after: [0.1, 0.5] }],
      },
      {
        name: "sway",
        initial: "s0",
        states: { s0: {}, s1: {} },
        transitions: [{ from: "s0", to: "s1", after: [0.05, 0.4] }],
      },
    ]);
    expect(exitDelay(mk(withExtra, { seed: 11 }))).toBe(exitDelay(mk(solo, { seed: 11 })));
  });

  it("§1.4: two instances stay independent (advancing one does not disturb the other)", () => {
    const a = mk(detDoc(), { seed: 5 });
    const b = mk(detDoc(), { seed: 5 });
    step(a, 30);
    const afterA = JSON.stringify(a.displayList());
    step(b, 30);
    expect(JSON.stringify(a.displayList())).toBe(afterA);
    expect(JSON.stringify(b.displayList())).toBe(afterA);
  });

  it("§1.4: identical step and input sequences reproduce a full run bit for bit", () => {
    const script = (i: WispInstance) => {
      const out: string[] = [];
      for (let k = 0; k < 40; k++) {
        if (k % 7 === 0) i.pointerMove(50 + k * 3, 60 + k);
        if (k % 11 === 0) i.pointerDown(50 + k * 3, 60 + k);
        if (k % 11 === 5) i.pointerUp(50 + k * 3, 60 + k);
        i.advance(DT);
        out.push(JSON.stringify(i.displayList().ops));
      }
      return out.join("|");
    };
    expect(script(mk(detDoc(), { seed: 42 }))).toBe(script(mk(detDoc(), { seed: 42 })));
  });
});
