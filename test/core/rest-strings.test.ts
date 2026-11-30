import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createInstance, lint, parse } from "../../src/core/index.ts";
import { sanitizeStringInput } from "../../src/core/limits.ts";
import { subsetFont } from "../../src/cli/font-embed.ts";

const FONT_PATH = fileURLToPath(new URL("../fixtures/fonts/WispTestSans-Regular.ttf", import.meta.url));
const FONT_B64 = readFileSync(FONT_PATH).toString("base64");

describe("0.2.1 unit tests: string sanitization, L216, and awake() ordering", () => {
  it("sanitizeStringInput cuts on code-point boundary and strips control chars except newline", () => {
    expect(sanitizeStringInput("hello\nworld", 20)).toBe("hello\nworld");
    expect(sanitizeStringInput("a\x00\x01\x09\x0d\x1f\x7f\u0080\u009fb", 20)).toBe("ab");
    expect(sanitizeStringInput("😀😁😂😃", 2)).toBe("😀😁");
    expect(sanitizeStringInput("\x00\x00abcd", 3)).toBe("abc");
  });

  it("L216 fires when a text node displays a string input with a font missing printable ASCII", () => {
    // Build a tiny subset font that only has "ABC" (missing most of printable ASCII)
    const tinyB64 = subsetFont(FONT_PATH, "ABC").bytes.toString("base64");
    const parsed = parse({
      wisp: "0.1",
      name: "l216-check",
      artboard: { width: 200, height: 100 },
      fonts: { tiny: { data: tinyB64 }, full: { data: FONT_B64 } },
      nodes: [
        { id: "bad", type: "text", text: "${title}", font: "tiny", size: 20, fill: "#fff" },
        { id: "ok", type: "text", text: "${title}", font: "full", size: 20, fill: "#fff" },
        { id: "num", type: "text", text: "A", font: "tiny", size: 20, fill: "#fff" },
      ],
      machine: {
        inputs: { title: { type: "string", default: "A" } },
        layers: [{ name: "m", initial: "a", states: { a: {} } }],
      },
    });
    expect(parsed.doc).toBeDefined();
    const diags = lint(parsed.doc!);
    const l216 = diags.filter((d) => d.code === "L216");
    expect(l216).toHaveLength(1);
    expect(l216[0]!.path).toBe("/nodes/0/font");
    expect(l216[0]!.hint).toContain("--range ascii");
  });

  it("awake() reports reasons in a deterministic order and matches !settled", () => {
    const parsed = parse({
      wisp: "0.1",
      name: "awake-order",
      artboard: { width: 200, height: 100 },
      nodes: [
        { id: "box", type: "rect", cx: 100, cy: 50, width: 20, height: 20, fill: "#fff" },
        {
          id: "em",
          type: "emitter",
          rate: 5,
          life: 1,
          particle: { type: "ellipse", rx: 2, ry: 2, fill: "#fff" },
        },
      ],
      clips: {
        loop: { duration: 1, loop: "loop", tracks: { "box.x": [{ t: 0, v: 0 }, { t: 1, v: 0 }] } },
      },
      machine: {
        inputs: { v: { type: "number", default: 0, smooth: 0.2 } },
        layers: [
          {
            name: "main",
            initial: "a",
            states: { a: { clip: "loop" }, b: {} },
            transitions: [{ from: "a", to: "b", after: 5 }],
          },
        ],
      },
      bindings: [
        { target: "box.y", expr: "time" },
        { target: "box.rotation", expr: "v", spring: { smooth: 0.2 } },
      ],
    });
    expect(parsed.doc).toBeDefined();
    const inst = createInstance(parsed.doc!);
    expect(inst.settled).toBe(false);
    expect(inst.awake()[0]).toBe("before first advance");

    inst.setInput("v", 10);
    inst.advance(1 / 60);
    const r1 = inst.awake();
    expect(inst.settled).toBe(false);
    expect(r1.length).toBeGreaterThanOrEqual(5);
    // Stable order: cond 1 -> cond 3 -> cond 4 -> cond 5 -> cond 6 -> cond 7
    const iLoop = r1.findIndex((s) => s.includes("looping clip"));
    const iTimed = r1.findIndex((s) => s.includes("timed transition"));
    const iSmooth = r1.findIndex((s) => s.includes("smoothed input"));
    const iEmitter = r1.findIndex((s) => s.includes("emitter em"));
    const iClock = r1.findIndex((s) => s.includes("reads time"));
    expect(iLoop).toBeGreaterThan(0);
    expect(iTimed).toBeGreaterThan(iLoop);
    expect(iSmooth).toBeGreaterThan(iTimed);
    expect(iEmitter).toBeGreaterThan(iSmooth);
    expect(iClock).toBeGreaterThan(iEmitter);
    // Repeated call yields identical order
    expect(inst.awake()).toEqual(r1);
  });
});
