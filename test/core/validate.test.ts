import { describe, expect, it } from "vitest";
import { parse } from "../../src/core/validate.ts";
import type { WispDoc } from "../../src/core/types.ts";

function minimalDoc(): Record<string, unknown> {
  return {
    wisp: "0.1",
    name: "test-doc",
    artboard: { width: 400, height: 400, background: "#ffffff" },
    palette: { skin: "#ffd7c2", ink: "#222222" },
    nodes: [
      {
        id: "head",
        type: "group",
        origin: [200, 200],
        children: [
          {
            id: "face",
            type: "ellipse",
            cx: 200,
            cy: 200,
            rx: 80,
            ry: 80,
            fill: "$skin",
            stroke: { color: "$ink", width: 3 },
          },
          {
            id: "mouth",
            type: "path",
            d: "M 180 220 Q 200 235 220 220",
            stroke: { color: "$ink", width: 3 },
          },
        ],
      },
      {
        id: "tears",
        type: "emitter",
        life: [0.5, 1.0],
        rate: 0,
        particle: { type: "ellipse", rx: 3, ry: 4, fill: "#44aaff" },
      },
    ],
    poses: {
      smile: { "mouth.d": "M 180 220 Q 200 245 220 220" },
    },
    clips: {
      idle: {
        duration: 2,
        tracks: {
          "head.rotation": [
            { t: 0, v: -2 },
            { t: 1, v: 2 },
            { t: 2, v: -2 },
          ],
        },
        osc: {
          "head.y": { amp: 3, freq: 0.5 },
        },
      },
    },
    machine: {
      inputs: {
        cry: { type: "trigger" },
        happy: { type: "bool", default: true },
        energy: { type: "number", default: 0.5, min: 0, max: 1 },
      },
      layers: [
        {
          name: "base",
          initial: "idle",
          states: {
            idle: { clip: "idle" },
            smiling: { pose: "smile" },
          },
          transitions: [
            { from: "idle", to: "smiling", when: "cry" },
            { from: "smiling", to: "idle", after: 1 },
          ],
        },
      ],
      listeners: [
        { on: "click", target: "face", do: [{ fire: "cry" }] },
      ],
    },
    bindings: [
      {
        target: "head.rotation",
        expr: 'lookX("head", 12, 200)',
        spring: { smooth: 0.12 },
      },
    ],
  };
}

function expectCode(input: unknown, code: string, expectedPathPrefix?: string): void {
  const res = parse(input);
  expect(res.doc, `expected parse to fail with ${code}`).toBeUndefined();
  const hit = res.diagnostics.find((d) => d.code === code);
  expect(hit, `expected diagnostic ${code}, got: ${JSON.stringify(res.diagnostics)}`).toBeDefined();
  expect(hit!.severity).toBe("error");
  expect(typeof hit!.path).toBe("string");
  if (expectedPathPrefix !== undefined) {
    expect(hit!.path).toContain(expectedPathPrefix);
  }
  expect(hit!.hint && hit!.hint.trim().length > 0, `${code} must have a non-empty hint`).toBe(true);
}

describe("validate / parse()", () => {
  it("accepts a valid document and fills defaults while preserving palette references", () => {
    const raw = minimalDoc();
    const res = parse(JSON.stringify(raw));
    expect(res.diagnostics).toEqual([]);
    expect(res.doc).toBeDefined();
    const doc = res.doc as WispDoc;
    expect(doc.wisp).toBe("0.1");
    expect(doc.nodes[0].x).toBe(0);
    expect(doc.nodes[0].scaleX).toBe(1);
    const face = (doc.nodes[0] as { children: { fill?: unknown }[] }).children[0];
    expect(face.fill).toBe("$skin");
    expect(doc.machine!.layers[0].mode).toBe("override");
    expect(doc.machine!.layers[0].transitions![0].duration).toBe(0.2);
  });

  it("E100: invalid JSON or wrong root type", () => {
    expectCode("{ bad json", "E100", "");
    expectCode([], "E100", "");
    expectCode(null, "E100", "");
  });

  it("E101: missing or wrong wisp version", () => {
    const d = minimalDoc();
    d.wisp = "0.2";
    expectCode(d, "E101", "/wisp");

    const d2 = minimalDoc();
    delete d2.wisp;
    expectCode(d2, "E101", "/wisp");
  });

  it("E102: unknown key lists allowed keys and closest match", () => {
    const d = minimalDoc();
    (d as Record<string, unknown>).artbord = {};
    const res = parse(d);
    const diag = res.diagnostics.find((x) => x.code === "E102");
    expect(diag).toBeDefined();
    expect(diag!.path).toBe("/artbord");
    expect(diag!.hint).toContain("artboard");
    expect(diag!.hint).toContain("Allowed keys");
  });

  it("E103: wrong type", () => {
    const d = minimalDoc();
    (d.artboard as Record<string, unknown>).width = "400";
    expectCode(d, "E103", "/artboard/width");
  });

  it("E110: duplicate node id", () => {
    const d = minimalDoc();
    (d.nodes as Record<string, unknown>[]).push({ id: "face", type: "rect", width: 10, height: 10 });
    expectCode(d, "E110", "/nodes/2/id");
  });

  it("E111: invalid node id", () => {
    const d = minimalDoc();
    (d.nodes as Record<string, unknown>[]).push({ id: "9bad-id", type: "rect", width: 10, height: 10 });
    expectCode(d, "E111", "/nodes/2/id");
  });

  it("E112: unknown node id reference", () => {
    const d = minimalDoc();
    (d.nodes as Record<string, unknown>[])[0].clip = "ghost";
    expectCode(d, "E112", "/nodes/0/clip");
  });

  it("E113: unknown palette color", () => {
    const d = minimalDoc();
    (d.artboard as Record<string, unknown>).background = "$nope";
    expectCode(d, "E113", "/artboard/background");
  });

  it("E114: invalid color", () => {
    const d = minimalDoc();
    (d.artboard as Record<string, unknown>).background = "not-a-color";
    expectCode(d, "E114", "/artboard/background");
  });

  it("E115: invalid path data with offset", () => {
    const d = minimalDoc();
    const head = (d.nodes as Record<string, unknown>[])[0];
    const mouth = (head.children as Record<string, unknown>[])[1];
    mouth.d = "M 0 0 ? 10 10";
    const res = parse(d);
    const diag = res.diagnostics.find((x) => x.code === "E115");
    expect(diag).toBeDefined();
    expect(diag!.path).toBe("/nodes/0/children/1/d");
    expect(diag!.message).toContain("6");
    expect(diag!.hint!.length).toBeGreaterThan(0);
  });

  it("E120: unknown or static property in a path", () => {
    const d = minimalDoc();
    ((d.clips as Record<string, Record<string, unknown>>).idle.tracks as Record<string, unknown>)["head.origin"] = 5;
    expectCode(d, "E120", "/clips/idle/tracks/head.origin");
  });

  it("E121: value type does not match property", () => {
    const d = minimalDoc();
    ((d.clips as Record<string, Record<string, unknown>>).idle.tracks as Record<string, unknown>)["head.rotation"] = "ninety";
    expectCode(d, "E121", "/clips/idle/tracks/head.rotation");
  });

  it("E130: path morph structure mismatch inside a clip reports both structures", () => {
    const d = minimalDoc();
    ((d.clips as Record<string, Record<string, unknown>>).idle.tracks as Record<string, unknown>)["mouth.d"] = [
      { t: 0, v: "M 180 220 Q 200 235 220 220" },
      { t: 1, v: "M 0 0 L 10 10 L 20 0" },
    ];
    const res = parse(d);
    const diag = res.diagnostics.find((x) => x.code === "E130");
    expect(diag).toBeDefined();
    expect(diag!.path).toBe("/clips/idle/tracks/mouth.d/1/v");
    expect(diag!.message).toContain("MC");
    expect(diag!.message).toContain("MLL");
    expect(diag!.hint!.length).toBeGreaterThan(0);
  });

  it("E135: path morph structure mismatch across states joined by a transition", () => {
    const d = minimalDoc();
    (d.poses as Record<string, Record<string, unknown>>).smile["mouth.d"] = "M 0 0 L 10 10 L 20 0";
    const res = parse(d);
    const diag = res.diagnostics.find((x) => x.code === "E135");
    expect(diag).toBeDefined();
    expect(diag!.path).toBe("/machine/layers/0/transitions/0");
    expect(diag!.message).toContain("MC");
    expect(diag!.message).toContain("MLL");
    expect(diag!.hint!.length).toBeGreaterThan(0);
  });

  it("E136: clips of one blend drive different property sets (warning)", () => {
    const d = minimalDoc();
    (d.clips as Record<string, unknown>).a = { duration: 1, tracks: { "head.x": 0 } };
    (d.clips as Record<string, unknown>).b = { duration: 1, tracks: { "head.y": 0 } };
    const layers = (d.machine as Record<string, unknown>).layers as Record<string, unknown>[];
    (layers[0].states as Record<string, unknown>).blended = {
      blend: {
        input: "energy",
        clips: [
          { clip: "a", at: 0 },
          { clip: "b", at: 1 },
        ],
      },
    };
    const res = parse(d);
    expect(res.doc).toBeDefined(); // warning does not block parsing
    const diag = res.diagnostics.find((x) => x.code === "E136");
    expect(diag).toBeDefined();
    expect(diag!.severity).toBe("warning");
    expect(diag!.hint!.length).toBeGreaterThan(0);
  });

  it("E147: onDone where no from-state plays a once clip", () => {
    const d = minimalDoc();
    const layers = (d.machine as Record<string, unknown>).layers as Record<string, unknown>[];
    (layers[0].transitions as Record<string, unknown>[]).push({
      from: "idle",
      to: "smiling",
      onDone: true,
    });
    expectCode(d, "E147", "/machine/layers/0/transitions/2/onDone");
  });

  it("E148: listener target is an emitter", () => {
    const d = minimalDoc();
    const listeners = (d.machine as Record<string, unknown>).listeners as Record<string, unknown>[];
    listeners[0].target = "tears";
    expectCode(d, "E148", "/machine/listeners/0/target");
  });

  it("E131: keyframes out of order or outside 0..duration", () => {
    const d = minimalDoc();
    ((d.clips as Record<string, Record<string, unknown>>).idle.tracks as Record<string, unknown>)["head.rotation"] = [
      { t: 1, v: 0 },
      { t: 0.5, v: 10 },
    ];
    expectCode(d, "E131", "/clips/idle/tracks/head.rotation/1");

    const d2 = minimalDoc();
    ((d2.clips as Record<string, Record<string, unknown>>).idle.tracks as Record<string, unknown>)["head.rotation"] = [
      { t: 0, v: 0 },
      { t: 3, v: 10 },
    ];
    expectCode(d2, "E131", "/clips/idle/tracks/head.rotation/1");
  });

  it("E132: unknown easing", () => {
    const d = minimalDoc();
    ((d.clips as Record<string, Record<string, unknown>>).idle.tracks as Record<string, unknown>)["head.rotation"] = [
      { t: 0, v: 0 },
      { t: 1, v: 10, ease: "wiggly" },
    ];
    expectCode(d, "E132", "/clips/idle/tracks/head.rotation/1/ease");
  });

  it("E133: unknown pose", () => {
    const d = minimalDoc();
    const layers = (d.machine as Record<string, unknown>).layers as Record<string, unknown>[];
    ((layers[0].states as Record<string, Record<string, unknown>>).smiling).pose = "frown";
    expectCode(d, "E133", "/machine/layers/0/states/smiling/pose");
  });

  it("E140: unknown clip", () => {
    const d = minimalDoc();
    const layers = (d.machine as Record<string, unknown>).layers as Record<string, unknown>[];
    ((layers[0].states as Record<string, Record<string, unknown>>).idle).clip = "missing_clip";
    expectCode(d, "E140", "/machine/layers/0/states/idle/clip");
  });

  it("E141: unknown state", () => {
    const d = minimalDoc();
    const layers = (d.machine as Record<string, unknown>).layers as Record<string, unknown>[];
    layers[0].initial = "nonexistent";
    expectCode(d, "E141", "/machine/layers/0/initial");
  });

  it("E142: unknown layer in is()/mix()", () => {
    const d = minimalDoc();
    (d.bindings as Record<string, unknown>[])[0].weight = 'mix("nope", "idle")';
    expectCode(d, "E142", "/bindings/0/weight");
  });

  it("E143: unknown input in action", () => {
    const d = minimalDoc();
    const listeners = (d.machine as Record<string, unknown>).listeners as Record<string, unknown>[];
    listeners[0].do = [{ fire: "unknown_trigger" }];
    expectCode(d, "E143", "/machine/listeners/0/do/0/fire");
  });

  it("E144: wrong input type for action", () => {
    const d = minimalDoc();
    const listeners = (d.machine as Record<string, unknown>).listeners as Record<string, unknown>[];
    listeners[0].do = [{ fire: "happy" }];
    expectCode(d, "E144", "/machine/listeners/0/do/0/fire");

    const d2 = minimalDoc();
    const listeners2 = (d2.machine as Record<string, unknown>).listeners as Record<string, unknown>[];
    listeners2[0].do = [{ toggle: "energy" }];
    expectCode(d2, "E144", "/machine/listeners/0/do/0/toggle");
  });

  it("E145: transition with no condition", () => {
    const d = minimalDoc();
    const layers = (d.machine as Record<string, unknown>).layers as Record<string, unknown>[];
    (layers[0].transitions as Record<string, unknown>[]).push({ from: "idle", to: "smiling" });
    expectCode(d, "E145", "/machine/layers/0/transitions/2");
  });

  it("E146: non-numeric property in add layer or oscillator", () => {
    const d = minimalDoc();
    ((d.clips as Record<string, Record<string, unknown>>).idle.osc as Record<string, unknown>)["head.visible"] = {
      amp: 1,
      freq: 1,
    };
    expectCode(d, "E146", "/clips/idle/osc/head.visible");

    const d2 = minimalDoc();
    const layers = (d2.machine as Record<string, unknown>).layers as Record<string, unknown>[];
    layers.push({
      name: "overlay",
      mode: "add",
      initial: "s",
      states: { s: { pose: "smile" } }, // smile drives mouth.d (path)
    });
    expectCode(d2, "E146", "/machine/layers/1/states/s/pose");
  });

  it("E150, E151, E152: expression errors", () => {
    const d0 = minimalDoc();
    (d0.bindings as Record<string, unknown>[])[0].expr = "1 + (2 *";
    expectCode(d0, "E150", "/bindings/0/expr");

    const d1 = minimalDoc();
    (d1.bindings as Record<string, unknown>[])[0].expr = "rand() * 10";
    expectCode(d1, "E151", "/bindings/0/expr");

    const d2 = minimalDoc();
    (d2.bindings as Record<string, unknown>[])[0].expr = "enrgy * 10";
    const res = parse(d2);
    const diag = res.diagnostics.find((x) => x.code === "E152");
    expect(diag).toBeDefined();
    expect(diag!.hint).toContain("energy");
  });

  it("E160: binding target is not numeric", () => {
    const d = minimalDoc();
    (d.bindings as Record<string, unknown>[])[0].target = "head.visible";
    expectCode(d, "E160", "/bindings/0/target");
  });
});
