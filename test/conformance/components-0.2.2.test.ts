/**
 * Conformance: SPEC §21 — Components (0.2.2).
 *
 * Written strictly from docs/SPEC.md §21 using only the black-box public API:
 * - Component placement, namespace isolation, shared palette & fonts, parent-animatable instance transforms
 * - Private state per instance (state machine, springs, particles, seeded random streams)
 * - Nesting up to depth 4; cycles and depth > 4 rejected with E191; unknown component E190
 * - Expansion limits: > 1,000 instances and > 20,000 expanded nodes rejected with E170
 * - Input mappings: constants, parent expressions (same-step), rising-edge triggers, string templates; mapping wins over set
 * - Parent actions targeting `instance.input` (`fire`, `set`, `toggle`)
 * - Errors E192 (unknown/wrongly typed instance input) and E193 (reaching inside instance / unknown `instance.input`)
 * - Events with `source`, one-step delayed `on: "event"` listeners (`from` specific or omitted), parent-before-children host ordering
 * - Global hit testing, scope-aware precedence, `pass: true`, parent targeting instance, parent clipping instance
 * - Local pointer space (`pointer.x/y/vx/vy/speed`, `lookX/lookY`, shared `present/inside/down/idle`)
 * - External `/`-separated paths (`value`, `worldBounds`, `hitTest`, display list `id`s)
 * - Rest detection (§19) per instance & instance input mappings
 * - Lint L217 (unused component)
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  describe,
  it,
  expect,
  mk,
  expectCode,
  step,
  events,
  eventNames,
  num,
  pathOps,
  pathOp,
  layer,
  DT,
} from "./helpers.ts";
import { parse, lint } from "../../src/core/index.ts";

const FONT_B64 = readFileSync(
  fileURLToPath(new URL("../fixtures/fonts/WispTestSans-Regular.ttf", import.meta.url)),
).toString("base64");

function starComponent() {
  return {
    nodes: [
      {
        id: "shape",
        type: "rect",
        cx: 0,
        cy: 0,
        width: 30,
        height: 30,
        fill: "$off",
      },
    ],
    clips: {
      lit: {
        duration: 0.2,
        loop: "once",
        tracks: { "shape.fill": "$gold" },
      },
      pop: {
        duration: 0.2,
        loop: "once",
        tracks: {
          "shape.scale": [
            { t: 0, v: 1 },
            { t: 0.1, v: 1.4 },
            { t: 0.2, v: 1 },
          ],
        },
      },
    },
    machine: {
      inputs: {
        on: { type: "bool", default: false },
        pop: { type: "trigger" },
      },
      layers: [
        {
          name: "main",
          initial: "off",
          states: {
            off: {},
            on: { clip: "lit" },
          },
          transitions: [
            { from: "off", to: "on", when: "on", duration: 0 },
            { from: "on", to: "off", when: "!on", duration: 0 },
          ],
        },
        {
          name: "fx",
          initial: "rest",
          states: {
            rest: {},
            popping: { clip: "pop", onEnter: [{ emit: "popped" }] },
          },
          transitions: [
            { from: "rest", to: "popping", when: "pop", duration: 0 },
            { from: "popping", to: "rest", onDone: true, duration: 0 },
          ],
        },
      ],
    },
  };
}

describe("§21 components: placement, isolation, paths, palette & fonts", () => {
  it("§21: places multiple instances sharing palette, with /-paths in displayList, value, worldBounds, hitTest", () => {
    const inst = mk({
      palette: { off: "#3a3f4b", gold: "#ffd166" },
      components: { star: starComponent() },
      nodes: [
        { id: "s1", type: "instance", of: "star", x: 60, y: 100, inputs: { on: true } },
        { id: "s2", type: "instance", of: "star", x: 140, y: 100, inputs: { on: false } },
      ],
      clips: {
        shift: { duration: 0.2, loop: "once", tracks: { "s1.x": 80 } },
      },
      machine: {
        layers: [layer({ a: { clip: "shift" } })],
      },
    });

    step(inst, 2);

    const ids = pathOps(inst).map((o) => o.id);
    expect(ids).toEqual(["s1/shape", "s2/shape"]);
    expect(inst.value("s1.x")).toBe(80);
    expect(inst.value("s1/shape.fill")).toBe("#ffd166");
    expect(inst.value("s2/shape.fill")).toBe("#3a3f4b");

    const b1 = inst.worldBounds("s1/shape");
    const b1Inst = inst.worldBounds("s1");
    expect(b1).not.toBeNull();
    expect(b1!.x).toBeCloseTo(65, 3); // 80 - 15
    expect(b1!.y).toBeCloseTo(85, 3); // 100 - 15
    expect(b1Inst).toEqual(b1);

    expect(inst.hitTest(80, 100)).toEqual(["s1/shape"]);
    expect(inst.hitTest(140, 100)).toEqual(["s2/shape"]);
    expect(inst.hitTest(250, 100)).toEqual([]);
  });

  it("§21: instances keep private state, springs, emitters, and seeded PRNG streams", () => {
    const inst = mk(
      {
        components: {
          fountain: {
            nodes: [
              { id: "box", type: "rect", cx: 0, cy: 0, width: 10, height: 10, fill: "#ffffff" },
              {
                id: "em",
                type: "emitter",
                rate: 30,
                max: 8,
                life: 0.5,
                speed: [40, 120],
                angle: [0, 360],
                particle: { type: "ellipse", rx: 2, ry: 2, fill: "#ff0000" },
              },
            ],
            machine: {
              inputs: { target: { type: "number", default: 0 } },
              layers: [layer({ idle: {} })],
            },
            bindings: [
              { target: "box.x", expr: "target", mode: "set", spring: { smooth: 0.1 } },
            ],
          },
        },
        nodes: [
          { id: "f1", type: "instance", of: "fountain", x: 100, y: 150, inputs: { target: 40 } },
          { id: "f2", type: "instance", of: "fountain", x: 300, y: 150, inputs: { target: -20 } },
        ],
      },
      { seed: 7 },
    );

    step(inst, 10);

    // Private spring values
    expect(num(inst, "f1/box.x")).toBeCloseTo(40, 3);
    expect(num(inst, "f2/box.x")).toBeCloseTo(-20, 3);

    // Particle ids prefixed by instance path
    const p1 = pathOps(inst).filter((o) => o.id.startsWith("f1/em#"));
    const p2 = pathOps(inst).filter((o) => o.id.startsWith("f2/em#"));
    expect(p1.length).toBeGreaterThan(0);
    expect(p2.length).toBeGreaterThan(0);

    // Distinct PRNG streams between f1 and f2 (relative positions differ)
    const rel1x = p1[0].transform[4] - 100;
    const rel2x = p2[0].transform[4] - 300;
    expect(Math.abs(rel1x - rel2x)).toBeGreaterThan(1e-3);
  });
});

describe("§21 components: nesting depth, cycles, limits, errors & lint L217", () => {
  it("§21: allows nesting up to depth 4 and rejects depth 5 with E191", () => {
    const leaf = {
      nodes: [{ id: "dot", type: "rect", cx: 0, cy: 0, width: 20, height: 20, fill: "#00ff88" }],
    };
    const mkNest = (ofName: string, id: string) => ({
      nodes: [{ id, type: "instance", of: ofName, x: 10, y: 5 }],
    });

    // Depth 4: root -> a (1) -> b (2) -> c (3) -> d (4)
    const inst = mk({
      components: {
        c4: leaf,
        c3: mkNest("c4", "d"),
        c2: mkNest("c3", "c"),
        c1: mkNest("c2", "b"),
      },
      nodes: [{ id: "a", type: "instance", of: "c1", x: 10, y: 5 }],
    });
    step(inst, 1);
    expect(pathOp(inst, "a/b/c/d/dot").transform[4]).toBeCloseTo(40, 6);
    expect(pathOp(inst, "a/b/c/d/dot").transform[5]).toBeCloseTo(20, 6);
    expect(inst.hitTest(40, 20)).toEqual(["a/b/c/d/dot"]);
    expect(inst.worldBounds("a/b/c/d/dot")).not.toBeNull();
    expect(inst.value("a/b/c/d/dot.fill")).toBe("#00ff88");

    // Depth 5 -> E191
    expectCode(
      {
        components: {
          c5: leaf,
          c4: mkNest("c5", "e"),
          c3: mkNest("c4", "d"),
          c2: mkNest("c3", "c"),
          c1: mkNest("c2", "b"),
        },
        nodes: [{ id: "a", type: "instance", of: "c1" }],
      },
      "E191",
    );
  });

  it("§21: rejects component cycles (E191), unknown component (E190), and expansion limits (E170)", () => {
    // Self-cycle
    expectCode(
      {
        components: {
          self: { nodes: [{ id: "i", type: "instance", of: "self" }] },
        },
        nodes: [],
      },
      "E191",
    );

    // Mutual cycle
    expectCode(
      {
        components: {
          a: { nodes: [{ id: "ib", type: "instance", of: "b" }] },
          b: { nodes: [{ id: "ia", type: "instance", of: "a" }] },
        },
        nodes: [{ id: "rootA", type: "instance", of: "a" }],
      },
      "E191",
    );

    // Unknown component -> E190
    expectCode(
      {
        nodes: [{ id: "s1", type: "instance", of: "missing" }],
      },
      "E190",
    );

    // > 1,000 expanded instances via compact depth-3 DAG (11 * 11 * 10 = 1,210 > 1,000) -> E170
    const mkRow = (ofName: string, count: number) => ({
      nodes: Array.from({ length: count }, (_, i) => ({
        id: `n${i}`,
        type: "instance",
        of: ofName,
      })),
    });
    expectCode(
      {
        components: {
          leaf: { nodes: [{ id: "r", type: "rect", width: 2, height: 2, fill: "#fff" }] },
          row: mkRow("leaf", 11),
          grid: mkRow("row", 11),
        },
        nodes: Array.from({ length: 10 }, (_, i) => ({
          id: `g${i}`,
          type: "instance",
          of: "grid",
        })),
      },
      "E170",
    );

    // > 20,000 expanded nodes (250 instances × 100 nodes = 25,000 > 20,000) -> E170
    expectCode(
      {
        components: {
          heavy: {
            nodes: Array.from({ length: 100 }, (_, i) => ({
              id: `r${i}`,
              type: "rect",
              width: 2,
              height: 2,
              fill: "#fff",
            })),
          },
        },
        nodes: Array.from({ length: 250 }, (_, i) => ({
          id: `h${i}`,
          type: "instance",
          of: "heavy",
        })),
      },
      "E170",
    );
  });

  it("§21: E192 for unknown/wrongly typed instance inputs; E193 for targeting inside instance or unknown instance.input", () => {
    const base = {
      components: {
        box: {
          nodes: [{ id: "r", type: "rect", width: 10, height: 10, fill: "#fff" }],
          machine: {
            inputs: {
              n: { type: "number", default: 0 },
              b: { type: "bool", default: false },
              t: { type: "trigger" },
              s: { type: "string", default: "" },
            },
            layers: [layer({ idle: {} })],
          },
        },
      },
    };

    // Unknown input -> E192
    expectCode({ ...base, nodes: [{ id: "i", type: "instance", of: "box", inputs: { nope: 1 } }] }, "E192");
    // Wrong types -> E192
    expectCode({ ...base, nodes: [{ id: "i", type: "instance", of: "box", inputs: { n: true } }] }, "E192");
    expectCode({ ...base, nodes: [{ id: "i", type: "instance", of: "box", inputs: { b: 42 } }] }, "E192");
    expectCode({ ...base, nodes: [{ id: "i", type: "instance", of: "box", inputs: { t: true } }] }, "E192");
    expectCode({ ...base, nodes: [{ id: "i", type: "instance", of: "box", inputs: { s: 123 } }] }, "E192");

    // E193: clip / pose / binding / listener targeting inside instance
    expectCode(
      {
        ...base,
        nodes: [{ id: "i", type: "instance", of: "box" }],
        clips: { c: { duration: 1, tracks: { "i/r.x": 10 } } },
      },
      "E193",
    );
    expectCode(
      {
        ...base,
        nodes: [{ id: "i", type: "instance", of: "box" }],
        poses: { p: { "i/r.x": 10 } },
      },
      "E193",
    );
    expectCode(
      {
        ...base,
        nodes: [{ id: "i", type: "instance", of: "box" }],
        bindings: [{ target: "i/r.x", expr: "1" }],
      },
      "E193",
    );
    expectCode(
      {
        ...base,
        nodes: [{ id: "i", type: "instance", of: "box" }],
        machine: {
          layers: [layer({ a: {} })],
          listeners: [{ on: "click", target: "i/r", do: [{ emit: "x" }] }],
        },
      },
      "E193",
    );
    // E193: unknown instance.input in action
    expectCode(
      {
        ...base,
        nodes: [{ id: "i", type: "instance", of: "box" }],
        machine: {
          layers: [layer({ a: { onEnter: [{ set: { "i.missing": 1 } }] } })],
        },
      },
      "E193",
    );
    expectCode(
      {
        ...base,
        nodes: [{ id: "i", type: "instance", of: "box" }],
        machine: {
          layers: [layer({ a: { onEnter: [{ fire: "notAnInstance.t" }] } })],
        },
      },
      "E193",
    );
  });

  it("§21: lint L217 flags an unused component and clears once placed", () => {
    const parsedUnused = parse({
      wisp: "0.1",
      name: "unused-comp",
      artboard: { width: 200, height: 200 },
      components: {
        orphan: { nodes: [{ id: "r", type: "rect", width: 10, height: 10, fill: "#fff" }] },
      },
      nodes: [{ id: "bg", type: "rect", cx: 100, cy: 100, width: 50, height: 50, fill: "#222" }],
    });
    expect(parsedUnused.doc).toBeDefined();
    expect(lint(parsedUnused.doc!).some((d) => d.code === "L217")).toBe(true);

    const parsedUsed = parse({
      wisp: "0.1",
      name: "used-comp",
      artboard: { width: 200, height: 200 },
      components: {
        used: { nodes: [{ id: "r", type: "rect", width: 10, height: 10, fill: "#fff" }] },
      },
      nodes: [{ id: "u1", type: "instance", of: "used", x: 50, y: 50 }],
    });
    expect(parsedUsed.doc).toBeDefined();
    expect(lint(parsedUsed.doc!).some((d) => d.code === "L217")).toBe(false);
  });
});

describe("§21 components: inputs go down & parent actions", () => {
  it("§21: parent expressions, rising-edge triggers, and string templates update child on the same step", () => {
    const inst = mk({
      palette: { off: "#3a3f4b", gold: "#ffd166" },
      fonts: { ui: { data: FONT_B64 } },
      components: {
        badge: {
          nodes: [
            { id: "bg", type: "rect", cx: 0, cy: 0, width: 60, height: 30, fill: "$off" },
            { id: "lbl", type: "text", text: "${label}", font: "ui", size: 16, at: [0, 6], fill: "#ffffff" },
          ],
          clips: {
            lit: { duration: 0.1, loop: "once", tracks: { "bg.fill": "$gold" } },
            pulse: { duration: 0.1, loop: "once", tracks: { "bg.scale": 1.2 } },
          },
          machine: {
            inputs: {
              active: { type: "bool", default: false },
              bump: { type: "trigger" },
              label: { type: "string", default: "" },
            },
            layers: [
              {
                name: "main",
                initial: "off",
                states: { off: {}, on: { clip: "lit" } },
                transitions: [
                  { from: "off", to: "on", when: "active", duration: 0 },
                  { from: "on", to: "off", when: "!active", duration: 0 },
                ],
              },
              {
                name: "fx",
                initial: "rest",
                states: {
                  rest: {},
                  pulsing: { clip: "pulse", onEnter: [{ emit: "bumped" }] },
                },
                transitions: [
                  { from: "rest", to: "pulsing", when: "bump", duration: 0 },
                  { from: "pulsing", to: "rest", onDone: true, duration: 0 },
                ],
              },
            ],
          },
        },
      },
      nodes: [
        {
          id: "b1",
          type: "instance",
          of: "badge",
          x: 100,
          y: 100,
          inputs: {
            active: "count >= 2",
            bump: "count >= 3",
            label: "${prefix}: ${count:0}",
          },
        },
      ],
      machine: {
        inputs: {
          count: { type: "number", default: 0 },
          prefix: { type: "string", default: "Stars" },
        },
        layers: [layer({ idle: {} })],
      },
    });

    const evs = events(inst);
    expect(inst.value("b1/lbl.text")).toBe("Stars: 0");

    // Step 1: count = 2 -> active becomes true on the SAME step; bump still false
    inst.setInput("count", 2);
    step(inst, 1);
    expect(inst.value("b1/bg.fill")).toBe("#ffd166");
    expect(inst.value("b1/lbl.text")).toBe("Stars: 2");
    expect(eventNames(evs)).toEqual([]);

    // Step 2: count = 3 -> rising edge fires `bump` on the SAME step!
    inst.setInput("count", 3);
    inst.setInput("prefix", "Score");
    step(inst, 1);
    expect(inst.value("b1/lbl.text")).toBe("Score: 3");
    expect(eventNames(evs)).toEqual(["bumped"]);
    expect((evs.find((e) => e.type === "event") as Extract<typeof evs[number], { type: "event" }>).source).toBe("b1");

    // Staying at count = 3 (after pulse finishes) must NOT re-fire bump
    step(inst, 10);
    expect(eventNames(evs)).toEqual(["bumped"]);

    // Dropping below 3 and rising again DOES fire bump a second time
    inst.setInput("count", 1);
    step(inst, 1);
    expect(inst.value("b1/bg.fill")).toBe("#3a3f4b");
    inst.setInput("count", 4);
    step(inst, 1);
    expect(eventNames(evs)).toEqual(["bumped", "bumped"]);
  });

  it("§21: parent actions drive unmapped child inputs via instance.input, while mappings win over set", () => {
    const inst = mk({
      palette: { off: "#3a3f4b", gold: "#ffd166" },
      components: { star: starComponent() },
      nodes: [
        // s1 has NO mapping for `on` or `pop` -> driven by parent actions
        { id: "s1", type: "instance", of: "star", x: 60, y: 100 },
        // s2 has `on` mapped to false -> mapping wins over parent set
        { id: "s2", type: "instance", of: "star", x: 140, y: 100, inputs: { on: false } },
      ],
      machine: {
        inputs: { go: { type: "trigger" } },
        layers: [
          layer(
            {
              idle: {},
              active: {
                onEnter: [
                  { set: { "s1.on": true, "s2.on": true } },
                  { fire: "s1.pop" },
                ],
              },
            },
            {
              transitions: [{ from: "idle", to: "active", when: "go", duration: 0 }],
            },
          ),
        ],
      },
    });

    const evs = events(inst);
    inst.fire("go");
    // Step 1: parent enters `active` and runs onEnter actions (visible to s1/s2 on next step)
    step(inst, 1);
    // Step 2: s1 receives `on = true` and `pop`; s2's mapping `on: false` wins over `set`
    step(inst, 1);
    expect(inst.value("s1/shape.fill")).toBe("#ffd166");
    expect(inst.value("s2/shape.fill")).toBe("#3a3f4b");
    expect(eventNames(evs)).toEqual(["popped"]);
  });
});

describe("§21 components: events come up, one-step delay, host ordering", () => {
  it("§21: child events carry source, trigger parent on:event with 1-step delay, and host receives parent before children", () => {
    const inst = mk({
      components: {
        btn: {
          nodes: [{ id: "hit", type: "rect", cx: 0, cy: 0, width: 40, height: 40, fill: "#4488ff" }],
          machine: {
            inputs: { ping: { type: "trigger" } },
            layers: [
              layer(
                {
                  idle: {},
                  sent: { onEnter: [{ emit: "pressed" }] },
                },
                {
                  transitions: [
                    { from: "idle", to: "sent", when: "ping", duration: 0 },
                    { from: "sent", to: "idle", after: 0.5, duration: 0 },
                  ],
                },
              ),
            ],
            listeners: [{ on: "click", target: "hit", do: [{ emit: "clicked" }] }],
          },
        },
      },
      nodes: [
        { id: "b1", type: "instance", of: "btn", x: 80, y: 100, inputs: { ping: "go" } },
        { id: "b2", type: "instance", of: "btn", x: 180, y: 100, inputs: { ping: "go" } },
      ],
      machine: {
        inputs: {
          go: { type: "bool", default: false },
          fromB1: { type: "number", default: 0 },
          fromAny: { type: "number", default: 0 },
        },
        layers: [
          layer(
            {
              a: {},
              b: { onEnter: [{ emit: "parentEntered" }] },
            },
            {
              transitions: [{ from: "a", to: "b", when: "go", duration: 0 }],
            },
          ),
        ],
        listeners: [
          { on: "event", from: "b1", name: "clicked", do: [{ set: { fromB1: "fromB1 + 1" } }, { emit: "heardB1" }] },
          { on: "event", name: "clicked", do: [{ set: { fromAny: "fromAny + 1" } }] },
        ],
      },
    });

    const evs = events(inst);

    // Parent-before-children event order within one step (and children in document order)
    inst.setInput("go", true);
    step(inst, 1);
    const step1Events = evs.filter((e): e is Extract<typeof e, { type: "event" }> => e.type === "event");
    expect(step1Events.map((e) => [e.source ?? "root", e.name])).toEqual([
      ["root", "parentEntered"],
      ["b1", "pressed"],
      ["b2", "pressed"],
    ]);

    // Click b1 -> Step N emits b1's "clicked", parent does NOT handle it until Step N+1 (1-step delay!)
    evs.length = 0;
    inst.pointerDown(80, 100);
    inst.pointerUp(80, 100);
    step(inst, 1);
    expect(eventNames(evs)).toEqual(["clicked"]);
    expect(inst.getInput("fromB1")).toBe(0);
    expect(inst.getInput("fromAny")).toBe(0);

    // Next step: parent handles b1's "clicked"
    evs.length = 0;
    step(inst, 1);
    expect(inst.getInput("fromB1")).toBe(1);
    expect(inst.getInput("fromAny")).toBe(1);
    expect(eventNames(evs)).toEqual(["heardB1"]);

    // Click b2 -> only the omitted-`from` listener fires, NOT the `from: "b1"` listener
    evs.length = 0;
    inst.pointerDown(180, 100);
    inst.pointerUp(180, 100);
    step(inst, 1);
    expect(inst.getInput("fromAny")).toBe(1);
    step(inst, 1);
    expect(inst.getInput("fromB1")).toBe(1);
    expect(inst.getInput("fromAny")).toBe(2);
  });

  it("§21: nested instance emits event with /-path source (tabs/t2)", () => {
    const inst = mk({
      components: {
        tab: {
          nodes: [{ id: "bg", type: "rect", cx: 0, cy: 0, width: 30, height: 30, fill: "#666" }],
          machine: {
            layers: [layer({ a: {} })],
            listeners: [{ on: "click", target: "bg", do: [{ emit: "select" }] }],
          },
        },
        bar: {
          nodes: [{ id: "t2", type: "instance", of: "tab", x: 50, y: 0 }],
        },
      },
      nodes: [{ id: "tabs", type: "instance", of: "bar", x: 100, y: 100 }],
    });

    const evs = events(inst);
    inst.pointerDown(150, 100);
    inst.pointerUp(150, 100);
    step(inst, 1);
    const ev = evs.find((e): e is Extract<typeof e, { type: "event" }> => e.type === "event");
    expect(ev?.name).toBe("select");
    expect(ev?.source).toBe("tabs/t2");
  });
});

describe("§21 components: pointer precedence & local pointer space", () => {
  it("§21: inner scope listener blocks enclosing scope unless pass:true; parent target:s1 matches any child shape", () => {
    const mkDoc = (pass: boolean) =>
      mk({
        components: {
          card: {
            nodes: [{ id: "face", type: "rect", cx: 0, cy: 0, width: 60, height: 60, fill: "#334455" }],
            machine: {
              layers: [layer({ a: {} })],
              listeners: [{ on: "click", target: "face", pass, do: [{ emit: "innerClick" }] }],
            },
          },
        },
        nodes: [{ id: "s1", type: "instance", of: "card", x: 100, y: 100 }],
        machine: {
          layers: [layer({ a: {} })],
          listeners: [{ on: "click", target: "s1", do: [{ emit: "parentClick" }] }],
        },
      });

    // Without pass: only innerClick fires
    const i1 = mkDoc(false);
    const e1 = events(i1);
    i1.pointerDown(100, 100);
    i1.pointerUp(100, 100);
    step(i1, 1);
    expect(eventNames(e1)).toEqual(["innerClick"]);

    // With pass: true: innerClick runs first, then parentClick
    const i2 = mkDoc(true);
    const e2 = events(i2);
    i2.pointerDown(100, 100);
    i2.pointerUp(100, 100);
    step(i2, 1);
    expect(eventNames(e2)).toEqual(["innerClick", "parentClick"]);
  });

  it("§21: local pointer space maps position and velocity into translated, scaled, rotated instances", () => {
    const inst = mk({
      components: {
        probe: {
          nodes: [
            { id: "px", type: "rect", cx: 0, cy: 0, width: 10, height: 10, fill: "#fff" },
            { id: "vel", type: "rect", cx: 0, cy: 0, width: 10, height: 10, fill: "#fff" },
            { id: "meta", type: "rect", cx: 0, cy: 0, width: 10, height: 10, fill: "#fff" },
          ],
          bindings: [
            { target: "px.x", expr: "pointer.x", mode: "set" },
            { target: "px.y", expr: "pointer.y", mode: "set" },
            { target: "vel.x", expr: "pointer.vx", mode: "set" },
            { target: "vel.y", expr: "pointer.vy", mode: "set" },
            { target: "meta.x", expr: "pointer.present * 10 + pointer.inside * 2 + pointer.down", mode: "set" },
          ],
        },
      },
      // Translated to (200, 100), rotated 90 deg clockwise, scaled 2x:
      // world (x, y) = (200 - 2*ly, 100 + 2*lx)  =>  local lx = (wy - 100)/2, ly = (200 - wx)/2
      nodes: [{ id: "p", type: "instance", of: "probe", x: 200, y: 100, rotation: 90, scaleX: 2, scaleY: 2 }],
    });

    inst.pointerDown(180, 140); // wx=180, wy=140 => lx = (140-100)/2 = 20, ly = (200-180)/2 = 10
    step(inst, 1);
    expect(num(inst, "p/px.x")).toBeCloseTo(20, 4);
    expect(num(inst, "p/px.y")).toBeCloseTo(10, 4);
    // present=1, inside=1, down=1 => 10 + 2 + 1 = 13
    expect(num(inst, "p/meta.x")).toBe(13);

    // Move purely +y in artboard (+40 px) => purely +x in rotated local space (+20 local px)
    inst.pointerMove(180, 180);
    step(inst, 1);
    expect(num(inst, "p/vel.x")).toBeGreaterThan(50);
    expect(Math.abs(num(inst, "p/vel.y"))).toBeLessThan(1e-6);
  });

  it("§21: lookX/lookY inside a translated & rotated instance follows the artboard pointer in local space", () => {
    const inst = mk({
      components: {
        eye: {
          nodes: [{ id: "pupil", type: "ellipse", cx: 0, cy: 0, rx: 4, ry: 4, fill: "#111" }],
          bindings: [
            { target: "pupil.x", expr: "lookX('pupil', 10, 50)", mode: "set" },
            { target: "pupil.y", expr: "lookY('pupil', 10, 50)", mode: "set" },
          ],
        },
      },
      // Placed at (200, 150) rotated 90 deg clockwise: +y in artboard is +x in local eye space!
      nodes: [{ id: "e", type: "instance", of: "eye", x: 200, y: 150, rotation: 90 }],
    });

    // Pointer directly below eye at (200, 250) -> +100 in artboard y => +100 in local eye x!
    inst.pointerMove(200, 250);
    step(inst, 1);
    expect(num(inst, "e/pupil.x")).toBeCloseTo(10, 4);
    expect(num(inst, "e/pupil.y")).toBeCloseTo(0, 4);
    // World bounds of pupil should be shifted down (+y) around (200, 160)
    const b = inst.worldBounds("e/pupil")!;
    expect(b.x + b.width * 0.5).toBeCloseTo(200, 3);
    expect(b.y + b.height * 0.5).toBeCloseTo(160, 3);
  });

  it("§21: full event round trip (click child -> child emit -> parent on:event -> sibling mapped inputs) and grandchild isolation", () => {
    const inst = mk({
      palette: { off: "#3a3f4b", gold: "#ffd166" },
      components: {
        leaf: {
          nodes: [{ id: "hit", type: "rect", cx: 0, cy: 0, width: 30, height: 30, fill: "$off" }],
          clips: { on: { duration: 0.1, loop: "once", tracks: { "hit.fill": "$gold" } } },
          machine: {
            inputs: { active: { type: "bool", default: false } },
            layers: [
              layer(
                { off: {}, lit: { clip: "on" } },
                {
                  transitions: [
                    { from: "off", to: "lit", when: "active", duration: 0 },
                    { from: "lit", to: "off", when: "!active", duration: 0 },
                  ],
                },
              ),
            ],
            listeners: [{ on: "click", target: "hit", do: [{ emit: "pick" }] }],
          },
        },
        wrap: {
          nodes: [{ id: "inner", type: "instance", of: "leaf", x: 0, y: 0 }],
        },
      },
      nodes: [
        { id: "a", type: "instance", of: "leaf", x: 60, y: 100, inputs: { active: "picked >= 1" } },
        { id: "b", type: "instance", of: "leaf", x: 140, y: 100, inputs: { active: "picked >= 2" } },
        { id: "w", type: "instance", of: "wrap", x: 260, y: 100 },
      ],
      machine: {
        inputs: {
          picked: { type: "number", default: 0 },
          grandchildHeard: { type: "number", default: 0 },
        },
        layers: [layer({ idle: {} })],
        listeners: [
          { on: "event", from: "b", name: "pick", do: [{ set: { picked: 2 } }] },
          { on: "event", name: "pick", do: [{ set: { grandchildHeard: "grandchildHeard + 1" } }] },
        ],
      },
    });

    // Click grandchild w/inner -> emits "pick" with source "w/inner", but root's omitted-from listener ONLY hears direct children!
    const evs = events(inst);
    inst.pointerDown(260, 100);
    inst.pointerUp(260, 100);
    step(inst, 2);
    expect(evs.some((e) => e.type === "event" && e.name === "pick" && e.source === "w/inner")).toBe(true);
    expect(inst.getInput("grandchildHeard")).toBe(0);

    // Click direct child b -> step 1 emits "pick", step 2 root sets picked=2, step 3 mappings light both a and b!
    inst.pointerDown(140, 100);
    inst.pointerUp(140, 100);
    step(inst, 1); // b emits "pick"
    step(inst, 1); // root handles "pick", sets picked = 2 (visible next step)
    expect(inst.getInput("picked")).toBe(2);
    expect(inst.getInput("grandchildHeard")).toBe(1);
    step(inst, 1); // picked = 2 propagates to a and b
    expect(inst.value("a/hit.fill")).toBe("#ffd166");
    expect(inst.value("b/hit.fill")).toBe("#ffd166");
  });

  it("§21: parent toggle action drives child bool input, and advance(0) does not fire rising-edge triggers", () => {
    const inst = mk({
      palette: { off: "#3a3f4b", gold: "#ffd166" },
      components: { star: starComponent() },
      nodes: [
        { id: "s1", type: "instance", of: "star", x: 60, y: 100 },
        { id: "s2", type: "instance", of: "star", x: 140, y: 100, inputs: { pop: "arm" } },
      ],
      machine: {
        inputs: {
          flip: { type: "trigger" },
          arm: { type: "bool", default: false },
        },
        layers: [
          layer(
            {
              a: {},
              b: { onEnter: [{ toggle: "s1.on" }], onExit: [{ toggle: "s1.on" }] },
            },
            {
              transitions: [
                { from: "a", to: "b", when: "flip", duration: 0 },
                { from: "b", to: "a", when: "flip", duration: 0 },
              ],
            },
          ),
        ],
      },
    });

    const evs = events(inst);
    // Setting arm=true and calling advance(0) must NOT fire rising-edge trigger yet
    inst.setInput("arm", true);
    inst.advance(0);
    expect(eventNames(evs)).toEqual([]);
    // First positive advance DOES fire the rising-edge trigger
    step(inst, 1);
    expect(eventNames(evs)).toEqual(["popped"]);

    // Toggle s1.on from false -> true via parent action
    inst.fire("flip");
    step(inst, 2);
    expect(inst.value("s1/shape.fill")).toBe("#ffd166");
    // Toggle again true -> false
    inst.fire("flip");
    step(inst, 2);
    expect(inst.value("s1/shape.fill")).toBe("#3a3f4b");
  });

  it("§21: parent clip on an instance clips hit testing of shapes inside the instance", () => {
    const inst = mk({
      components: {
        wide: {
          nodes: [{ id: "bar", type: "rect", cx: 0, cy: 0, width: 100, height: 40, fill: "#0f0" }],
        },
      },
      nodes: [
        { id: "mask", type: "rect", cx: 100, cy: 100, width: 40, height: 40, fill: "#111" },
        { id: "w", type: "instance", of: "wide", x: 100, y: 100, clip: "mask" },
      ],
    });

    step(inst, 1);
    // Inside mask [80..120, 80..120] -> hits w/bar (and mask behind it)
    expect(inst.hitTest(100, 100)).toEqual(["w/bar", "mask"]);
    // Outside mask at x=135 (still inside unclipped bar [50..150]) -> clipped out!
    expect(inst.hitTest(135, 100)).toEqual([]);
  });
});

describe("§21 + §19 components: rest detection per instance", () => {
  it("§21 + §19: document stays awake while any instance is active or a mapping reads clock, and settles once all rest", () => {
    const inst = mk({
      palette: { off: "#3a3f4b", gold: "#ffd166" },
      components: { star: starComponent() },
      nodes: [
        { id: "s1", type: "instance", of: "star", x: 60, y: 100, inputs: { on: "rating >= 1", pop: "rating >= 1" } },
      ],
      machine: {
        inputs: { rating: { type: "number", default: 0 } },
        layers: [layer({ idle: {} })],
      },
    });

    expect(inst.settled).toBe(false);
    step(inst, 1);
    expect(inst.settled).toBe(true);
    expect(inst.awake()).toEqual([]);

    // Trigger pop inside s1 (duration 0.2s)
    inst.setInput("rating", 1);
    expect(inst.settled).toBe(false);
    step(inst, 2); // mid-pop
    expect(inst.settled).toBe(false);
    expect(inst.awake().some((r) => r.startsWith("s1:"))).toBe(true);

    // Step past pop duration (0.2s = 12 frames) + 2 quiet steps -> settles!
    step(inst, 20);
    expect(inst.settled).toBe(true);
    expect(inst.awake()).toEqual([]);

    // 30-step rest guarantee
    const snap = JSON.stringify(inst.displayList());
    const evs = events(inst);
    step(inst, 30);
    expect(inst.settled).toBe(true);
    expect(JSON.stringify(inst.displayList())).toBe(snap);
    expect(evs).toEqual([]);
  });

  it("§19 cond 7 + §21: an instance input mapping reading time keeps the document awake", () => {
    const inst = mk({
      components: {
        dot: {
          nodes: [{ id: "d", type: "rect", width: 10, height: 10, fill: "#fff" }],
          machine: {
            inputs: { x: { type: "number", default: 0 } },
            layers: [layer({ idle: {} })],
          },
          bindings: [{ target: "d.x", expr: "x", mode: "set" }],
        },
      },
      nodes: [{ id: "c", type: "instance", of: "dot", inputs: { x: "sin(time) * 10" } }],
    });

    step(inst, 10);
    expect(inst.settled).toBe(false);
    expect(inst.awake().length).toBeGreaterThan(0);
  });

  it("§11 L218: blend on a group emits L218 warning; blend on a shape inside does not", () => {
    const parsed = parse({
      wisp: "0.1",
      name: "l218-group",
      artboard: { width: 200, height: 200 },
      nodes: [
        {
          id: "g",
          type: "group",
          blend: "multiply",
          children: [{ id: "r", type: "rect", width: 10, height: 10, fill: "#fff", blend: "multiply" }],
        },
      ],
    });
    expect(parsed.doc).toBeDefined();
    const findings = lint(parsed.doc!).filter((f) => f.code === "L218");
    expect(findings.length).toBe(1);
    expect(findings[0].severity).toBe("warning");
    expect(findings[0].path).toBe("/nodes/0/blend");
  });

  it("§11 L218: blend on an instance emits L218 warning; blend on a shape inside does not", () => {
    const parsed = parse({
      wisp: "0.1",
      name: "l218-instance",
      artboard: { width: 200, height: 200 },
      components: {
        dot: {
          nodes: [{ id: "d", type: "rect", width: 10, height: 10, fill: "#fff", blend: "screen" }],
        },
      },
      nodes: [{ id: "c", type: "instance", of: "dot", blend: "screen" }],
    });
    expect(parsed.doc).toBeDefined();
    const findings = lint(parsed.doc!).filter((f) => f.code === "L218");
    expect(findings.length).toBe(1);
    expect(findings[0].severity).toBe("warning");
    expect(findings[0].path).toBe("/nodes/0/blend");
  });
});
