/**
 * Conformance: SPEC §20 — String inputs (0.2.1).
 *
 * Written strictly from docs/SPEC.md §20 using only the black-box public API:
 * - Declaring string inputs with defaults & maxLength (1..4096)
 * - Setting via host setInput(), getInput(), and `input` events (only on change)
 * - Cutting at maxLength on a Unicode code-point boundary (preserving multi-byte / surrogate pairs)
 * - Removing control characters while keeping `\n`
 * - `${name}` template substitution in text nodes, literal `$${name}` escape, missing glyphs -> glyph 0
 * - `E182` when a string input is used inside any numeric expression
 * - `name == "text"` / `name != "text"`: the one comparison a string input takes part in
 * - `set` actions with literal string values (visible on next step, emitted `input` event)
 * - Changing a string input clears `settled` (§19)
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, it, expect, mk, expectCode, step, events, layer, DT } from "./helpers.ts";
import { parse, lint } from "../../src/core/index.ts";

const FONT_B64 = readFileSync(
  fileURLToPath(new URL("../fixtures/fonts/WispTestSans-Regular.ttf", import.meta.url)),
).toString("base64");

function docWithText(
  text: string,
  inputs: Record<string, unknown> = { title: { type: "string", default: "Welcome", maxLength: 64 } },
  extra: Record<string, unknown> = {},
) {
  return {
    fonts: { ui: { data: FONT_B64 } },
    nodes: [
      {
        id: "headline",
        type: "text",
        text,
        font: "ui",
        size: 28,
        at: [20, 60],
        fill: "#ffffff",
      },
    ],
    machine: {
      inputs,
      layers: [layer({ idle: {} })],
      ...((extra.machine as Record<string, unknown>) ?? {}),
    },
    ...Object.fromEntries(Object.entries(extra).filter(([k]) => k !== "machine")),
  };
}

describe("§20 string inputs: defaults, setInput, events, templates", () => {
  it("§20: default value renders in ${name}, getInput returns string, and input events fire only on change", () => {
    const inst = mk(docWithText("Hi, ${title}! $${title}"));
    expect(inst.getInput("title")).toBe("Welcome");
    expect(inst.value("headline.text")).toBe("Hi, Welcome! ${title}");

    const evs = events(inst);
    // Setting to same value emits no input event
    inst.setInput("title", "Welcome");
    expect(evs).toEqual([]);

    // Setting to a different value updates getInput immediately, emits input event, and renders on advance
    inst.setInput("title", "Wisp");
    expect(inst.getInput("title")).toBe("Wisp");
    expect(evs).toEqual([{ type: "input", name: "title", value: "Wisp", time: 0 }]);

    inst.advance(DT);
    expect(inst.value("headline.text")).toBe("Hi, Wisp! ${title}");

    // Empty default when omitted
    const emptyInst = mk(docWithText("[${title}]", { title: { type: "string" } }));
    expect(emptyInst.getInput("title")).toBe("");
    expect(emptyInst.value("headline.text")).toBe("[]");
  });

  it("§20: cuts at maxLength on a Unicode code-point boundary and removes control chars while keeping newline", () => {
    const inst = mk(
      docWithText("${s}", { s: { type: "string", default: "", maxLength: 5 } }),
    );

    // Multi-byte / astral code points (each emoji is 1 code point, 2 UTF-16 code units)
    inst.setInput("s", "A😀B🚀C🎉D");
    expect(inst.getInput("s")).toBe("A😀B🚀C");
    inst.advance(DT);
    expect(inst.value("headline.text")).toBe("A😀B🚀C");

    // Control characters removed (\x00, \t, \r, \x1b, \x7f, C1 \u0085), \n kept
    const inst2 = mk(
      docWithText("${s}", { s: { type: "string", default: "", maxLength: 32 } }),
    );
    inst2.setInput("s", "\x00Hi\tthere\r\nLine2\x1b\x7f\u0085!");
    expect(inst2.getInput("s")).toBe("Hithere\nLine2!");
    inst2.advance(DT);
    expect(inst2.value("headline.text")).toBe("Hithere\nLine2!");

    // Two lines produce taller bounds than one line
    const twoLineBounds = inst2.worldBounds("headline")!;
    inst2.setInput("s", "Hithere");
    inst2.advance(DT);
    const oneLineBounds = inst2.worldBounds("headline")!;
    expect(twoLineBounds.height).toBeGreaterThan(oneLineBounds.height + 20);

    // No-op when sanitized/cut result equals existing value
    const evs = events(inst);
    inst.setInput("s", "\x00A😀B🚀C🎉ignored");
    expect(evs).toEqual([]);
  });

  it("§20: missing glyphs in a string input render glyph 0 without throwing", () => {
    const inst = mk(docWithText("${title}"));
    // "Ω" is not in WispTestSans-Regular.ttf; should fall back to glyph 0 cleanly
    inst.setInput("title", "Ω");
    inst.advance(DT);
    expect(inst.value("headline.text")).toBe("Ω");
    const op = inst.displayList().ops.find((o) => o.op === "path" && o.id === "headline");
    expect(op).toBeDefined();
  });

  it("§20: set action assigns literal string value, emits input event, and is visible on the next step", () => {
    const inst = mk({
      fonts: { ui: { data: FONT_B64 } },
      nodes: [{ id: "lbl", type: "text", text: "${label}", font: "ui", size: 24, at: [10, 40], fill: "#fff" }],
      machine: {
        inputs: {
          go: { type: "trigger" },
          label: { type: "string", default: "Draft", maxLength: 16 },
        },
        layers: [
          layer(
            {
              draft: {},
              saved: { onEnter: [{ set: { label: "Saved + 1!" } }] },
            },
            { transitions: [{ from: "draft", to: "saved", when: "go", duration: 0 }] },
          ),
        ],
      },
    });
    inst.advance(DT);
    expect(inst.value("lbl.text")).toBe("Draft");
    expect(inst.settled).toBe(true);

    const evs = events(inst);
    inst.fire("go");
    inst.advance(DT); // enters saved, runs onEnter -> sets label = "Saved + 1!" (literal, NOT parsed as expr)
    expect(inst.getInput("label")).toBe("Saved + 1!");
    expect(evs.some((e) => e.type === "input" && e.name === "label" && e.value === "Saved + 1!")).toBe(true);
    // Action input change is visible to scene on next step (SPEC §5.1)
    expect(inst.settled).toBe(false);

    inst.advance(DT);
    expect(inst.value("lbl.text")).toBe("Saved + 1!");
    expect(inst.settled).toBe(true);
  });

  it("§20 & §19: changing a string input clears settled immediately", () => {
    const inst = mk(docWithText("${title}"));
    inst.advance(DT);
    expect(inst.settled).toBe(true);

    inst.setInput("title", "Updated");
    expect(inst.settled).toBe(false);

    inst.advance(DT);
    expect(inst.value("headline.text")).toBe("Updated");
    expect(inst.settled).toBe(false);

    inst.advance(DT);
    expect(inst.settled).toBe(true);
  });
});

describe("§20 string inputs: validation (E182, E144, E103, E170) and lint (L216)", () => {
  it("§20 E182: rejects string inputs used inside numeric expressions everywhere", () => {
    // Binding expression
    expectCode(
      {
        nodes: [{ id: "r", type: "rect", width: 20, height: 20, fill: "#fff" }],
        machine: { inputs: { s: { type: "string" } }, layers: [layer({ a: {} })] },
        bindings: [{ target: "r.x", expr: "s + 1" }],
      },
      "E182",
    );

    // Transition when expression
    expectCode(
      {
        machine: {
          inputs: { s: { type: "string" } },
          layers: [layer({ a: {}, b: {} }, { transitions: [{ from: "a", to: "b", when: "s" }] })],
        },
      },
      "E182",
    );

    // Text template with numeric format specifier on a string input
    expectCode(
      docWithText("${title:2}"),
      "E182",
    );

    // Text template with compound numeric expression referencing a string input
    expectCode(
      docWithText("${title + 1}"),
      "E182",
    );

    // Text template with whitespace inside ${ ... } is not an exact bare string input
    expectCode(
      docWithText("${ title }"),
      "E182",
    );
  });

  it("§20: rejects wrong action types (E144), invalid maxLength (E103/E170), and > 64 string inputs (E170)", () => {
    // set action with non-string value on a string input -> E144
    expectCode(
      {
        machine: {
          inputs: { s: { type: "string" } },
          layers: [layer({ a: { onEnter: [{ set: { s: 42 } }] } })],
        },
      },
      "E144",
    );

    // toggle on a string input -> E144
    expectCode(
      {
        machine: {
          inputs: { s: { type: "string" } },
          layers: [layer({ a: { onEnter: [{ toggle: "s" }] } })],
        },
      },
      "E144",
    );

    // maxLength < 1 -> E103
    expectCode(
      { machine: { inputs: { s: { type: "string", maxLength: 0 } }, layers: [layer({ a: {} })] } },
      "E103",
    );

    // maxLength > 4096 -> E170
    expectCode(
      { machine: { inputs: { s: { type: "string", maxLength: 4097 } }, layers: [layer({ a: {} })] } },
      "E170",
    );

    // > 64 string inputs -> E170
    const many: Record<string, unknown> = {};
    for (let i = 0; i < 65; i++) many[`s${i}`] = { type: "string" };
    expectCode(
      { machine: { inputs: many, layers: [layer({ a: {} })] } },
      "E170",
    );
  });

  it("§20 L216: full printable-ASCII font passes without L216", () => {
    const parsed = parse({
      wisp: "0.1",
      name: "ascii-ok",
      artboard: { width: 200, height: 100 },
      ...docWithText("${title}"),
    });
    expect(parsed.doc).toBeDefined();
    const diags = lint(parsed.doc!);
    expect(diags.some((d) => d.code === "L216")).toBe(false);
    expect(diags.some((d) => d.code === "L205" && d.path.includes("title"))).toBe(false);
  });
});

describe("§20 string inputs: comparison with a quoted literal", () => {
  const routed = (transitions: unknown[]) => ({
    machine: {
      inputs: { pose: { type: "string", default: "idle" } },
      layers: [layer({ idle: {}, wave: {}, other: {} }, { transitions })],
    },
  });

  it("§20: `pose == \"wave\"` routes a transition, in either order, and `!=` returns", () => {
    const inst = mk(
      routed([
        { from: "idle", to: "wave", when: 'pose == "wave"', duration: 0 },
        { from: "wave", to: "idle", when: "pose != 'wave'", duration: 0 },
      ]),
    );
    step(inst, 2);
    expect(inst.states()).toEqual({ l: "idle" });
    inst.setInput("pose", "wave");
    step(inst, 2);
    expect(inst.states()).toEqual({ l: "wave" });
    inst.setInput("pose", "Wave"); // exact, case-sensitive match
    step(inst, 2);
    expect(inst.states()).toEqual({ l: "idle" });

    const flipped = mk(routed([{ from: "idle", to: "other", when: "'other' == pose", duration: 0 }]));
    flipped.setInput("pose", "other");
    step(flipped, 2);
    expect(flipped.states()).toEqual({ l: "other" });
  });

  it("§20: compared strings work in bindings and weights as 1/0", () => {
    const inst = mk({
      nodes: [{ id: "r", type: "rect", width: 20, height: 20, fill: "#fff" }],
      machine: { inputs: { pose: { type: "string", default: "idle" } }, layers: [layer({ a: {} })] },
      bindings: [{ target: "r.x", expr: '(pose == "wave") * 10 + (pose != "idle") * 1', mode: "set" }],
    });
    step(inst);
    expect(inst.value("r.x")).toBe(0);
    inst.setInput("pose", "wave");
    step(inst);
    expect(inst.value("r.x")).toBe(11);
  });

  it("§20: any other use of a string input or literal is still an error", () => {
    expectCode(routed([{ from: "idle", to: "wave", when: "pose == 1" }]), "E182");
    expectCode(routed([{ from: "idle", to: "wave", when: 'pose < "wave"' }]), "E182");
    expectCode(routed([{ from: "idle", to: "wave", when: '"wave" == "wave"' }]), "E150");
    // A literal compared with a number input is not a string comparison.
    expectCode(
      {
        machine: {
          inputs: { n: { type: "number" } },
          layers: [layer({ a: {}, b: {} }, { transitions: [{ from: "a", to: "b", when: 'n == "1"' }] })],
        },
      },
      "E150",
    );
  });
});
