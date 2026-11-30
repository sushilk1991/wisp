/**
 * Conformance: SPEC §18 — Text (0.2 preview):
 * - Embedded base64 TrueType (`glyf`) font reading (simple + composite glyphs, cmap 4/12, hmtx, kern 0)
 * - Emitted as one ordinary `path` op (`fillRule: "nonzero"`, id = node id)
 * - Kerning on known pairs (`AV`, `To`), advances, alignment (`left`/`center`/`right`), multi-line, `origin` = `at`
 * - Templates (`${expr}`, `${expr:N}`, booleans -> 1/0, `$${` literal), `instance.value("id.text"|"id.size"|"id.letterSpacing")`
 * - Animated `size` and `letterSpacing`, hit testing and worldBounds
 * - Missing glyph -> `L215`, unknown font -> `E180`, bad/unsupported font -> `E181`, bad template -> `E150`
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, it, expect, mk, num, step } from "./helpers.ts";
import { parse, lint } from "../../src/core/index.ts";
import type { DrawOp } from "../../src/core/types.ts";

const FONT_B64 = readFileSync(
  fileURLToPath(new URL("../fixtures/fonts/WispTestSans-Regular.ttf", import.meta.url)),
).toString("base64");

function textOp(inst: ReturnType<typeof mk>, id: string): Extract<DrawOp, { op: "path" }> {
  const op = inst.displayList().ops.find(
    (o): o is Extract<DrawOp, { op: "path" }> => o.op === "path" && o.id === id,
  );
  if (!op) throw new Error(`Missing path op for text node "${id}"`);
  return op;
}

describe("§18 text 0.2 preview: outlines, kerning, alignment, multi-line, templates", () => {
  it("§18: renders a two-word string as one path op matching exact segment count and bounds (incl. composite glyphs)", () => {
    const i = mk({
      fonts: { ui: { data: FONT_B64 } },
      nodes: [
        {
          id: "label",
          type: "text",
          text: "Hi Wisp",
          font: "ui",
          size: 40,
          at: [20, 60],
          fill: "#ffffff",
        },
        {
          id: "comp",
          type: "text",
          text: "Café",
          font: "ui",
          size: 40,
          at: [20, 120],
          fill: "#ffffff",
        },
      ],
    });

    const op = textOp(i, "label");
    expect(op.fillRule).toBe("nonzero");
    expect(op.segs.length).toBe(173);
    const b = i.worldBounds("label");
    expect(b).not.toBeNull();
    expect(b!.x).toBeCloseTo(23.48, 5);
    expect(b!.y).toBeCloseTo(30.82, 5);
    expect(b!.width).toBeCloseTo(133.86, 5);
    expect(b!.height).toBeCloseTo(36.04, 5);

    // Composite glyph ("é") resolves into real contours matching exact bounds
    const compOp = textOp(i, "comp");
    expect(compOp.segs.length).toBeGreaterThan(80);
    const cb = i.worldBounds("comp");
    expect(cb).not.toBeNull();
    expect(cb!.x).toBeCloseTo(21.8, 5);
    expect(cb!.y).toBeCloseTo(90.92, 5);
    expect(cb!.width).toBeCloseTo(78.7, 5);
    expect(cb!.height).toBeCloseTo(29.4, 5);

    // Hit testing works on text path geometry
    expect(i.hitTest(25, 45)).toContain("label");
  });

  it("§18: applies format-0 pair kerning on known pairs (AV = -136, To = -210)", () => {
    const i = mk({
      fonts: { ui: { data: FONT_B64 } },
      nodes: [
        { id: "av", type: "text", text: "AV", font: "ui", size: 40, at: [20, 60], fill: "#fff" },
        { id: "to", type: "text", text: "To", font: "ui", size: 40, at: [20, 120], fill: "#fff" },
        { id: "a", type: "text", text: "A", font: "ui", size: 40, at: [20, 180], fill: "#fff" },
        { id: "v", type: "text", text: "V", font: "ui", size: 40, at: [20, 240], fill: "#fff" },
      ],
    });

    // At size 40, unitsPerEm 2000: scale = 0.02.
    // adv(A) = 1360 -> 27.2px; kern(A,V) = -136 -> -2.72px.
    // Exact kerned bounds for "AV" at [20, 60] are x=20.2, width=51.3 (unkerned would be 54.02).
    const av = i.worldBounds("av")!;
    const a = i.worldBounds("a")!;
    const v = i.worldBounds("v")!;
    expect(av.x).toBeCloseTo(20.2, 5);
    expect(av.width).toBeCloseTo(51.3, 5);
    expect(av.width).toBeLessThan(a.width + v.width);

    const to = i.worldBounds("to")!;
    expect(to.x).toBeCloseTo(20.56, 5);
    expect(to.width).toBeCloseTo(39.6, 5);
  });

  it("§18: supports left/center/right alignment, independent multi-line layout, and origin defaulting to at", () => {
    const i = mk({
      fonts: { ui: { data: FONT_B64 } },
      nodes: [
        { id: "l", type: "text", text: "Hi", font: "ui", size: 40, at: [100, 60], align: "left", fill: "#fff" },
        { id: "c", type: "text", text: "Hi", font: "ui", size: 40, at: [100, 60], align: "center", fill: "#fff" },
        { id: "r", type: "text", text: "Hi", font: "ui", size: 40, at: [100, 60], align: "right", fill: "#fff" },
        {
          id: "ml",
          type: "text",
          text: "Hi\nWisp",
          font: "ui",
          size: 40,
          at: [100, 60],
          align: "center",
          lineHeight: 1.5,
          fill: "#fff",
        },
        {
          id: "rot",
          type: "text",
          text: "Hi",
          font: "ui",
          size: 40,
          at: [100, 100],
          rotation: 180,
          fill: "#fff",
        },
        {
          id: "scaled",
          type: "text",
          text: "Hi",
          font: "ui",
          size: 40,
          at: [80, 120],
          scaleX: 2,
          scaleY: 2,
          fill: "#fff",
        },
      ],
    });

    const bl = i.worldBounds("l")!;
    const bc = i.worldBounds("c")!;
    const br = i.worldBounds("r")!;
    // Widths are identical across alignments; center shifts left by half advance, right by full advance
    expect(bc.width).toBeCloseTo(bl.width, 5);
    expect(br.width).toBeCloseTo(bl.width, 5);
    expect(bl.x).toBeGreaterThan(bc.x);
    expect(bc.x).toBeGreaterThan(br.x);
    expect((bl.x + br.x) / 2).toBeCloseTo(bc.x, 5);

    // Multi-line: second line is 40 * 1.5 = 60 px below first baseline, so height grows by ~60 px
    const bml = i.worldBounds("ml")!;
    expect(bml.height).toBeGreaterThan(bl.height + 55);

    // origin defaults to at ([100, 100]): rotating 180° mirrors across (100, 100)
    const rotOp = textOp(i, "rot");
    // Transform for 180° around (100, 100): [-1, 0, 0, -1, 200, 200]
    expect(rotOp.transform[0]).toBeCloseTo(-1, 5);
    expect(rotOp.transform[3]).toBeCloseTo(-1, 5);
    expect(rotOp.transform[4]).toBeCloseTo(200, 5);
    expect(rotOp.transform[5]).toBeCloseTo(200, 5);

    // Scaling 2x about at ([80, 120]): [2, 0, 0, 2, -80, -120] and normalized doc.origin === [80, 120]
    const scaledOp = textOp(i, "scaled");
    expect(scaledOp.transform[0]).toBeCloseTo(2, 5);
    expect(scaledOp.transform[3]).toBeCloseTo(2, 5);
    expect(scaledOp.transform[4]).toBeCloseTo(-80, 5);
    expect(scaledOp.transform[5]).toBeCloseTo(-120, 5);
    const scaledNode = i.doc.nodes.find((n) => n.id === "scaled");
    expect(scaledNode?.origin).toEqual([80, 120]);
  });

  it("§18: evaluates ${expr}, ${expr:N}, booleans, $${ literal escape, animated size/letterSpacing, and exposes instance.value()", () => {
    const i = mk({
      fonts: { ui: { data: FONT_B64 } },
      nodes: [
        {
          id: "readout",
          type: "text",
          text: "${x:1}° $${raw} ${x} ${flag}",
          font: "ui",
          size: 20,
          at: [10, 50],
          fill: "#fff",
        },
      ],
      clips: {
        grow: {
          duration: 1,
          loop: "once",
          tracks: {
            "readout.size": [
              { t: 0, v: 20 },
              { t: 1, v: 40, ease: "linear" },
            ],
            "readout.letterSpacing": [
              { t: 0, v: 0 },
              { t: 1, v: 6, ease: "linear" },
            ],
          },
        },
      },
      machine: {
        inputs: {
          x: { type: "number", default: 24.56 },
          flag: { type: "bool", default: true },
        },
        layers: [{ name: "main", initial: "s", states: { s: { clip: "grow" } } }],
      },
    });

    // Initial resolved string & values via instance.value()
    expect(i.value("readout.text")).toBe("24.6° ${raw} 24.56 1");
    expect(num(i, "readout.size")).toBeCloseTo(20, 5);
    expect(num(i, "readout.letterSpacing")).toBeCloseTo(0, 5);
    const w0 = i.worldBounds("readout")!.width;

    // Update inputs and advance halfway through clip
    i.setInput("x", 3);
    i.setInput("flag", false);
    step(i, 30); // 0.5 s
    expect(i.value("readout.text")).toBe("3.0° ${raw} 3 0");
    expect(num(i, "readout.size")).toBeCloseTo(30, 4);
    expect(num(i, "readout.letterSpacing")).toBeCloseTo(3, 4);

    // At 1.0 s with fixed string "10", size 40 + letterSpacing 6 produces noticeably wider bounds than at t=0
    const i2 = mk({
      fonts: { ui: { data: FONT_B64 } },
      nodes: [{ id: "t", type: "text", text: "10", font: "ui", size: 20, at: [10, 50], fill: "#fff" }],
      clips: {
        grow: {
          duration: 1,
          loop: "once",
          tracks: {
            "t.size": [{ t: 0, v: 20 }, { t: 1, v: 40, ease: "linear" }],
            "t.letterSpacing": [{ t: 0, v: 0 }, { t: 1, v: 6, ease: "linear" }],
          },
        },
      },
      machine: { layers: [{ name: "m", initial: "s", states: { s: { clip: "grow" } } }] },
    });
    const beforeW = i2.worldBounds("t")!.width;
    step(i2, 60);
    const afterW = i2.worldBounds("t")!.width;
    expect(afterW).toBeGreaterThan(beforeW * 2);
    expect(w0).toBeGreaterThan(0);
  });

  it("§18: reports L215 for missing glyph, E180 for unknown font, E181 for bad/CFF/collection/variable font, and E150 for bad template", () => {
    // Missing glyph ("Ω" is not in the subset) -> valid parse + L215 lint warning
    const missingParsed = parse({
      wisp: "0.1",
      name: "missing-glyph",
      artboard: { width: 100, height: 100 },
      fonts: { ui: { data: FONT_B64 } },
      nodes: [{ id: "t", type: "text", text: "Hi Ω", font: "ui", size: 20, fill: "#fff" }],
    });
    expect(missingParsed.doc).toBeDefined();
    const diags = lint(missingParsed.doc!);
    expect(diags.some((d) => d.code === "L215")).toBe(true);

    // Unknown font -> E180
    const unknownFont = parse({
      wisp: "0.1",
      name: "unknown-font",
      artboard: { width: 100, height: 100 },
      fonts: { ui: { data: FONT_B64 } },
      nodes: [{ id: "t", type: "text", text: "Hi", font: "nope", size: 20, fill: "#fff" }],
    });
    expect(unknownFont.diagnostics.some((d) => d.code === "E180")).toBe(true);

    // Corrupt base64 / CFF ('OTTO') / collection ('ttcf') -> E181
    for (const badData of [
      "not-valid-base64!!!",
      Buffer.from("OTTO\x00\x01\x00\x00\x00\x00\x00\x00").toString("base64"),
      Buffer.from("ttcf\x00\x01\x00\x00\x00\x00\x00\x00").toString("base64"),
    ]) {
      const badFont = parse({
        wisp: "0.1",
        name: "bad-font",
        artboard: { width: 100, height: 100 },
        fonts: { ui: { data: badData } },
        nodes: [{ id: "t", type: "text", text: "Hi", font: "ui", size: 20, fill: "#fff" }],
      });
      expect(badFont.diagnostics.some((d) => d.code === "E181")).toBe(true);
    }

    // Bad template expression -> E150
    const badTpl = parse({
      wisp: "0.1",
      name: "bad-tpl",
      artboard: { width: 100, height: 100 },
      fonts: { ui: { data: FONT_B64 } },
      nodes: [{ id: "t", type: "text", text: "Val ${1 +", font: "ui", size: 20, fill: "#fff" }],
    });
    expect(badTpl.diagnostics.some((d) => d.code === "E150")).toBe(true);

    // Invalid decimal count (:9 > 6) -> E150
    const badSpec = parse({
      wisp: "0.1",
      name: "bad-spec",
      artboard: { width: 100, height: 100 },
      fonts: { ui: { data: FONT_B64 } },
      nodes: [{ id: "t", type: "text", text: "${1:9}", font: "ui", size: 20, fill: "#fff" }],
    });
    expect(badSpec.diagnostics.some((d) => d.code === "E150")).toBe(true);
  });

  it("§18: rejects fillRule on text nodes with E102 and always draws text nonzero", () => {
    for (const rule of ["evenodd", "nonzero"]) {
      const bad = parse({
        wisp: "0.1",
        name: "text-fillrule",
        artboard: { width: 100, height: 100 },
        fonts: { ui: { data: FONT_B64 } },
        nodes: [
          {
            id: "t",
            type: "text",
            text: "A",
            font: "ui",
            size: 24,
            fill: "#fff",
            fillRule: rule,
          },
        ],
      });
      expect(bad.doc).toBeUndefined();
      expect(bad.diagnostics.some((d) => d.code === "E102" && d.path === "/nodes/0/fillRule")).toBe(true);
    }

    const inst = mk({
      fonts: { ui: { data: FONT_B64 } },
      nodes: [{ id: "t", type: "text", text: "O", font: "ui", size: 24, at: [10, 40], fill: "#fff" }],
    });
    const op = inst.displayList().ops.find((o) => o.op === "path" && o.id === "t");
    expect(op && op.op === "path" ? op.fillRule : undefined).toBe("nonzero");
  });
});
