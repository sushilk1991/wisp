/**
 * Conformance: SPEC §12 validation error codes. One failing document per code.
 *
 * Every assertion checks the stable `code`, that `path` is a JSON pointer, and
 * that `hint` is non-empty (SPEC §1.5 "Errors teach").
 */
import { describe, it, expect, expectCode, diags, rect } from "./helpers.ts";
import type { Diagnostic } from "./helpers.ts";
import { parse } from "../../src/core/index.ts";

const state = (extra: Record<string, unknown> = {}) => ({ layers: [{ name: "l", initial: "a", states: { a: extra, b: {} } }] });

describe("§12 document and schema errors", () => {
  it("§12: a valid minimal document produces no errors", () => {
    const r = parse({ wisp: "0.1", name: "t", artboard: { width: 400, height: 300 }, nodes: [rect()] });
    expect(r.diagnostics.filter((d: Diagnostic) => d.severity === "error")).toEqual([]);
    expect(r.doc).toBeDefined();
  });

  it("§12 E100: not JSON / wrong root type", () => {
    const r = parse("this is not json");
    const hit = r.diagnostics.find((d: Diagnostic) => d.code === "E100");
    expect(hit).toBeDefined();
    expect((hit!.hint ?? "").length).toBeGreaterThan(0);
  });

  it("§12 E101: missing or wrong wisp version", () => {
    expectCode({ wisp: "9.9", name: "t", artboard: { width: 10, height: 10 }, nodes: [] }, "E101");
  });

  it("§12 E102: unknown key", () => {
    const hit = expectCode({ nodes: [], bogusRootKey: 1 }, "E102");
    expect(hit.hint ?? "").toMatch(/node|artboard|palette|wisp/i);
  });

  it("§12 E103: wrong type for a known key", () => {
    expectCode({ artboard: { width: "wide", height: 300 }, nodes: [] }, "E103");
  });

  it("§12 E110: duplicate node id", () => {
    expectCode({ nodes: [rect(), rect()] }, "E110");
  });

  it("§12 E111: invalid node id", () => {
    expectCode({ nodes: [rect({ id: "1bad" })] }, "E111");
  });

  it("§12 E112: unknown node id reference", () => {
    expectCode({ nodes: [rect({ clip: "nope" })] }, "E112");
  });

  it("§12 E113: unknown palette color", () => {
    expectCode({ palette: { brand: "#123456" }, nodes: [rect({ fill: "$missing" })] }, "E113");
  });

  it("§12 E114: invalid color literal", () => {
    expectCode({ nodes: [rect({ fill: "#zzzzzz" })] }, "E114");
  });

  it("§12 E115: invalid path data", () => {
    expectCode({ nodes: [{ id: "p", type: "path", d: "M0 0 L 1 1 K 2 2", fill: "#ff0000" }] }, "E115");
  });
});

describe("§12 animation errors", () => {
  it("§12 E120: unknown property in a track", () => {
    expectCode(
      {
        clips: { c: { duration: 1, tracks: { "n.bogus": [{ t: 0, v: 1 }] } } },
        nodes: [rect()],
        machine: state({ clip: "c" }),
      },
      "E120",
    );
  });

  it("§12 E120: a static property in a track (origin)", () => {
    expectCode(
      {
        clips: { c: { duration: 1, tracks: { "n.origin": [{ t: 0, v: [0, 0] }] } } },
        nodes: [rect()],
        machine: state({ clip: "c" }),
      },
      "E120",
    );
  });

  it("§12 E121: value type does not match the property", () => {
    expectCode(
      {
        clips: { c: { duration: 1, tracks: { "n.x": [{ t: 0, v: "wide" }] } } },
        nodes: [rect()],
        machine: state({ clip: "c" }),
      },
      "E121",
    );
  });

  it("§12 E130: path morph structure mismatch inside one clip", () => {
    const hit = expectCode(
      {
        clips: {
          c: {
            duration: 1,
            tracks: { "n.d": [{ t: 0, v: "M0 0 L1 1 Z" }, { t: 1, v: "M0 0 L1 1 L2 2 Z" }] },
          },
        },
        nodes: [{ id: "n", type: "path", d: "M0 0 L1 1 Z", fill: "#ff0000" }],
        machine: state({ clip: "c" }),
      },
      "E130",
    );
    expect(hit.message.length).toBeGreaterThan(0);
  });

  it("§12 E135: path morph structure mismatch between two states joined by a transition", () => {
    expectCode(
      {
        clips: {
          c1: { duration: 1, tracks: { "n.d": [{ t: 0, v: "M0 0 L1 1 Z" }] } },
          c2: { duration: 1, tracks: { "n.d": [{ t: 0, v: "M0 0 L1 1 L2 2 Z" }] } },
        },
        nodes: [{ id: "n", type: "path", d: "M0 0 L1 1 Z", fill: "#ff0000" }],
        machine: {
          inputs: { go: { type: "trigger" } },
          layers: [
            {
              name: "l",
              initial: "a",
              states: { a: { clip: "c1" }, b: { clip: "c2" } },
              transitions: [{ from: "a", to: "b", when: "go" }],
            },
          ],
        },
      },
      "E135",
    );
  });

  it("§12 E136: clips of one blend drive different property sets (warning)", () => {
    expectCode(
      {
        clips: {
          c1: { duration: 1, tracks: { "n.x": [{ t: 0, v: 0 }] } },
          c2: { duration: 1, tracks: { "n.y": [{ t: 0, v: 0 }] } },
        },
        nodes: [rect()],
        machine: {
          inputs: { w: { type: "number", default: 0 } },
          layers: [
            {
              name: "l",
              initial: "a",
              states: { a: { blend: { input: "w", clips: [{ clip: "c1", at: 0 }, { clip: "c2", at: 1 }] } } },
            },
          ],
        },
      },
      "E136",
      "warning",
    );
  });

  it("§12 E131: keyframes out of order", () => {
    expectCode(
      {
        clips: { c: { duration: 1, tracks: { "n.x": [{ t: 0.5, v: 0 }, { t: 0.2, v: 1 }] } } },
        nodes: [rect()],
        machine: state({ clip: "c" }),
      },
      "E131",
    );
  });

  it("§12 E131: keyframes outside 0..duration", () => {
    expectCode(
      {
        clips: { c: { duration: 1, tracks: { "n.x": [{ t: 0, v: 0 }, { t: 2, v: 1 }] } } },
        nodes: [rect()],
        machine: state({ clip: "c" }),
      },
      "E131",
    );
  });

  it("§12 E132: unknown easing", () => {
    expectCode(
      {
        clips: { c: { duration: 1, tracks: { "n.x": [{ t: 0, v: 0 }, { t: 1, v: 1, ease: "wobble" }] } } },
        nodes: [rect()],
        machine: state({ clip: "c" }),
      },
      "E132",
    );
  });

  it("§12 E133: unknown pose", () => {
    expectCode({ nodes: [rect()], machine: state({ pose: "nope" }) }, "E133");
  });
});

describe("§12 state machine errors", () => {
  it("§12 E140: unknown clip", () => {
    expectCode({ nodes: [rect()], machine: state({ clip: "nope" }) }, "E140");
  });

  it("§12 E141: unknown state in a transition", () => {
    expectCode(
      {
        machine: {
          layers: [
            { name: "l", initial: "a", states: { a: {} }, transitions: [{ from: "a", to: "nope", when: "true" }] },
          ],
        },
      },
      "E141",
    );
  });

  it("§12 E142: unknown layer", () => {
    expectCode(
      {
        machine: {
          layers: [{ name: "l", initial: "a", states: { a: {} }, transitions: [{ from: "a", to: "a", when: 'is("nolayer","x")' }] }],
        },
      },
      "E142",
    );
  });

  it("§12 E143: unknown input", () => {
    expectCode(
      { machine: { ...state({ onEnter: [{ set: { nope: 1 } }] }) } },
      "E143",
    );
  });

  it("§12 E144: wrong input type for an action", () => {
    expectCode(
      {
        machine: {
          inputs: { num: { type: "number", default: 0 } },
          layers: [{ name: "l", initial: "a", states: { a: { onEnter: [{ toggle: "num" }] } } }],
        },
      },
      "E144",
    );
  });

  it("§12 E145: transition with no condition", () => {
    expectCode(
      {
        machine: {
          layers: [{ name: "l", initial: "a", states: { a: {}, b: {} }, transitions: [{ from: "a", to: "b" }] }],
        },
      },
      "E145",
    );
  });

  it("§12 E146: non-numeric property in an add layer", () => {
    expectCode(
      {
        clips: { c: { duration: 1, tracks: { "n.fill": [{ t: 0, v: "#ff0000" }] } } },
        nodes: [rect()],
        machine: {
          layers: [{ name: "l", initial: "a", mode: "add", states: { a: { clip: "c" } } }],
        },
      },
      "E146",
    );
  });

  it("§12 E146: non-numeric property in an oscillator", () => {
    expectCode(
      {
        clips: { c: { duration: 1, tracks: { "n.x": 0 }, osc: { "n.fill": { amp: 1, freq: 1 } } } },
        nodes: [rect()],
        machine: state({ clip: "c" }),
      },
      "E146",
    );
  });

  it("§12 E147: onDone where no from-state plays a once clip", () => {
    expectCode(
      {
        clips: { c: { duration: 1, loop: "loop", tracks: { "n.x": [{ t: 0, v: 0 }] } } },
        nodes: [rect()],
        machine: {
          layers: [
            {
              name: "l",
              initial: "a",
              states: { a: { clip: "c" }, b: {} },
              transitions: [{ from: "a", to: "b", onDone: true }],
            },
          ],
        },
      },
      "E147",
    );
  });

  it("§12 E148: listener target is an emitter", () => {
    expectCode(
      {
        nodes: [
          {
            id: "e",
            type: "emitter",
            particle: { type: "path", d: "M0 0 L1 1 Z", fill: "#ffffff" },
            rate: 1,
            life: 1,
          },
        ],
        machine: {
          layers: [{ name: "l", initial: "a", states: { a: {} } }],
          listeners: [{ on: "click", target: "e", do: [{ emit: "x" }] }],
        },
      },
      "E148",
    );
  });
});

describe("§12 expression and binding errors", () => {
  it("§12 E150: expression parse error", () => {
    expectCode(
      {
        machine: {
          layers: [{ name: "l", initial: "a", states: { a: {}, b: {} }, transitions: [{ from: "a", to: "b", when: "1 +" }] }],
        },
      },
      "E150",
    );
  });

  it("§12 E151: rand() outside an action", () => {
    expectCode(
      {
        nodes: [rect()],
        bindings: [{ target: "n.x", expr: "rand()" }],
        machine: { layers: [{ name: "l", initial: "a", states: { a: {} } }] },
      },
      "E151",
    );
  });

  it("§12 E152: unknown name or function", () => {
    expectCode(
      {
        nodes: [rect()],
        bindings: [{ target: "n.x", expr: "bogusName + 1" }],
        machine: { layers: [{ name: "l", initial: "a", states: { a: {} } }] },
      },
      "E152",
    );
  });

  it("§12 E160: binding target is not numeric", () => {
    expectCode(
      {
        nodes: [rect()],
        bindings: [{ target: "n.fill", expr: "1" }],
        machine: { layers: [{ name: "l", initial: "a", states: { a: {} } }] },
      },
      "E160",
    );
  });
});

describe("§12 diagnostics shape", () => {
  it("§12: every diagnostic has a stable code, a JSON pointer and a hint", () => {
    const all = diags({
      nodes: [rect({ fill: "#zzz" }), rect()],
      bogusRootKey: true,
    });
    expect(all.length).toBeGreaterThan(1);
    for (const d of all) {
      expect(d.code).toMatch(/^[EL]\d{3}$/);
      expect(d.path.startsWith("/")).toBe(true);
      if (d.severity === "error") expect((d.hint ?? "").length).toBeGreaterThan(0);
    }
  });
});
