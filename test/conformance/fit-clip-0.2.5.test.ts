/**
 * Conformance: SPEC Revision 0.2.5:
 * - §18 Text shrink-to-fit (`maxWidth`, `value("<id>.fitSize")`, multi-line, letterSpacing,
 *   empty/no-glyph, zero-fit, same-step refit on string input change, alignment anchoring,
 *   component instance inspection, and validation E103/E120/E152).
 * - §2 Clip shape clips by its geometry and world transform regardless of its own opacity or visibility.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, it, expect, mk, num, step, expectCode, ops, pathOps } from "./helpers.ts";
import type { DrawOp } from "./helpers.ts";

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

/**
 * Measure exact advance width of a single line from spec alignment semantics:
 * align="left" starts at atX, align="right" starts at atX - lineWidth, so
 * left.worldBounds.x - right.worldBounds.x === lineWidth regardless of side bearings.
 */
function measureAdvanceWidth(text: string, size: number, letterSpacing = 0): { advance: number; inkWidth: number } {
  const inst = mk({
    fonts: { ui: { data: FONT_B64 } },
    nodes: [
      { id: "l", type: "text", text, font: "ui", size, letterSpacing, at: [200, 100], align: "left", fill: "#fff" },
      { id: "r", type: "text", text, font: "ui", size, letterSpacing, at: [200, 100], align: "right", fill: "#fff" },
    ],
  });
  const bl = inst.worldBounds("l")!;
  const br = inst.worldBounds("r")!;
  return { advance: bl.x - br.x, inkWidth: bl.width };
}

describe("§18 text shrink-to-fit (0.2.5)", () => {
  it("leaves text untouched when it already fits or has no maxWidth", () => {
    const { advance } = measureAdvanceWidth("Hi Wisp", 40);
    const i = mk({
      fonts: { ui: { data: FONT_B64 } },
      nodes: [
        { id: "plain", type: "text", text: "Hi Wisp", font: "ui", size: 40, at: [20, 60], fill: "#fff" },
        {
          id: "generous",
          type: "text",
          text: "Hi Wisp",
          font: "ui",
          size: 40,
          maxWidth: advance + 20,
          at: [20, 60],
          fill: "#fff",
        },
        {
          id: "exact",
          type: "text",
          text: "Hi Wisp",
          font: "ui",
          size: 40,
          maxWidth: advance,
          at: [20, 60],
          fill: "#fff",
        },
      ],
    });

    expect(num(i, "plain.fitSize")).toBeCloseTo(40, 6);
    expect(num(i, "generous.fitSize")).toBeCloseTo(40, 6);
    expect(num(i, "exact.fitSize")).toBeCloseTo(40, 6);

    const bPlain = i.worldBounds("plain")!;
    const bGen = i.worldBounds("generous")!;
    const bExact = i.worldBounds("exact")!;
    expect(bGen.x).toBeCloseTo(bPlain.x, 6);
    expect(bGen.y).toBeCloseTo(bPlain.y, 6);
    expect(bGen.width).toBeCloseTo(bPlain.width, 6);
    expect(bGen.height).toBeCloseTo(bPlain.height, 6);
    expect(bExact.width).toBeCloseTo(bPlain.width, 5);
    expect(textOp(i, "generous").segs).toEqual(textOp(i, "plain").segs);
  });

  it("shrinks too-wide single-line text to exact fitSize = maxWidth / a (including kerning)", () => {
    const text = "AVAV To";
    const size = 40;
    const { advance, inkWidth } = measureAdvanceWidth(text, size);
    const a = advance / size;
    const maxWidth = 60;
    expect(advance).toBeGreaterThan(maxWidth);

    const expectedFit = maxWidth / a;
    const i = mk({
      fonts: { ui: { data: FONT_B64 } },
      nodes: [
        { id: "l", type: "text", text, font: "ui", size, maxWidth, at: [200, 100], align: "left", fill: "#fff" },
        { id: "r", type: "text", text, font: "ui", size, maxWidth, at: [200, 100], align: "right", fill: "#fff" },
      ],
    });

    expect(num(i, "l.fitSize")).toBeCloseTo(expectedFit, 6);
    expect(num(i, "l.size")).toBeCloseTo(size, 6);

    const bl = i.worldBounds("l")!;
    const br = i.worldBounds("r")!;
    // Fitted advance width lands exactly on maxWidth (within 1e-6)
    expect(bl.x - br.x).toBeCloseTo(maxWidth, 6);
    // Ink width scales linearly with fitSize / size (letterSpacing = 0)
    expect(bl.width).toBeCloseTo(inkWidth * (expectedFit / size), 6);
  });

  it("uses the widest line for multi-line text and scales lineHeight by fitSize", () => {
    const size = 40;
    const lineHeight = 1.5;
    const maxWidth = 80;
    const wideLine = "Wisp World";
    const { advance: wideAdv } = measureAdvanceWidth(wideLine, size);
    const { advance: shortAdv } = measureAdvanceWidth("Hi", size);
    expect(shortAdv).toBeLessThan(maxWidth);
    expect(wideAdv).toBeGreaterThan(maxWidth);
    const expectedFit = maxWidth / (wideAdv / size);

    const i = mk({
      fonts: { ui: { data: FONT_B64 } },
      nodes: [
        {
          id: "ml",
          type: "text",
          text: `Hi\n${wideLine}\n\nOk`,
          font: "ui",
          size,
          lineHeight,
          maxWidth,
          at: [20, 60],
          fill: "#fff",
        },
        // Same-glyph 2-line comparison to verify baseline advance scales by fitSize * lineHeight
        {
          id: "twoPlain",
          type: "text",
          text: "WWWW\nWWWW",
          font: "ui",
          size,
          lineHeight,
          at: [20, 60],
          fill: "#fff",
        },
        {
          id: "twoFit",
          type: "text",
          text: "WWWW\nWWWW",
          font: "ui",
          size,
          lineHeight,
          maxWidth: 60,
          at: [20, 60],
          fill: "#fff",
        },
      ],
    });

    expect(num(i, "ml.fitSize")).toBeCloseTo(expectedFit, 5);

    const twoFitSize = num(i, "twoFit.fitSize");
    expect(twoFitSize).toBeLessThan(size);
    const bPlain = i.worldBounds("twoPlain")!;
    const bFit = i.worldBounds("twoFit")!;
    // Both glyph height and line-to-line baseline distance scale by fitSize / size
    expect(bFit.height).toBeCloseTo(bPlain.height * (twoFitSize / size), 5);
  });

  it("accounts for letterSpacing in px while shrinking glyph scale", () => {
    const text = "Wisp"; // 4 glyphs -> 3 inter-glyph gaps
    const size = 40;
    const letterSpacing = 10;
    const maxWidth = 60;
    const { advance: baseAdv } = measureAdvanceWidth(text, size, 0);
    const a = baseAdv / size;
    const c = letterSpacing * (text.length - 1);
    const expectedFit = (maxWidth - c) / a;
    expect(expectedFit).toBeGreaterThan(0);
    expect(expectedFit).toBeLessThan(size);

    const i = mk({
      fonts: { ui: { data: FONT_B64 } },
      nodes: [
        {
          id: "l",
          type: "text",
          text,
          font: "ui",
          size,
          letterSpacing,
          maxWidth,
          at: [200, 100],
          align: "left",
          fill: "#fff",
        },
        {
          id: "r",
          type: "text",
          text,
          font: "ui",
          size,
          letterSpacing,
          maxWidth,
          at: [200, 100],
          align: "right",
          fill: "#fff",
        },
        // Negative letterSpacing also follows c = letterSpacing * (n - 1)
        {
          id: "neg",
          type: "text",
          text,
          font: "ui",
          size,
          letterSpacing: -2,
          maxWidth: 40,
          at: [20, 200],
          fill: "#fff",
        },
      ],
    });

    expect(num(i, "l.fitSize")).toBeCloseTo(expectedFit, 6);
    const bl = i.worldBounds("l")!;
    const br = i.worldBounds("r")!;
    expect(bl.x - br.x).toBeCloseTo(maxWidth, 6);

    const expectedNegFit = (40 - -2 * (text.length - 1)) / a;
    expect(num(i, "neg.fitSize")).toBeCloseTo(expectedNegFit, 6);
  });

  it("clamps fitSize to 0 and draws nothing when maxWidth <= letterSpacing * (n - 1)", () => {
    // "Wisp" has 4 glyphs -> c = 10 * 3 = 30 px
    const i = mk({
      fonts: { ui: { data: FONT_B64 } },
      nodes: [
        {
          id: "below",
          type: "text",
          text: "Wisp",
          font: "ui",
          size: 40,
          letterSpacing: 10,
          maxWidth: 20,
          at: [100, 100],
          fill: "#fff",
        },
        {
          id: "exactZero",
          type: "text",
          text: "Wisp",
          font: "ui",
          size: 40,
          letterSpacing: 10,
          maxWidth: 30,
          at: [100, 160],
          fill: "#fff",
        },
      ],
    });

    expect(num(i, "below.fitSize")).toBe(0);
    expect(i.worldBounds("below")).toBeNull();
    const belowOp = pathOps(i).find((o) => o.id === "below");
    expect(belowOp ? belowOp.segs.length : 0).toBe(0);
    expect(i.hitTest(100, 100)).toEqual([]);

    expect(num(i, "exactZero.fitSize")).toBe(0);
    expect(i.worldBounds("exactZero")).toBeNull();
    const zeroOp = pathOps(i).find((o) => o.id === "exactZero");
    expect(zeroOp ? zeroOp.segs.length : 0).toBe(0);
  });

  it("returns fitSize === size for empty or newline-only text", () => {
    const i = mk({
      fonts: { ui: { data: FONT_B64 } },
      nodes: [
        { id: "empty", type: "text", text: "", font: "ui", size: 32, maxWidth: 50, at: [20, 60], fill: "#fff" },
        { id: "nl", type: "text", text: "\n\n", font: "ui", size: 28, maxWidth: 50, at: [20, 100], fill: "#fff" },
      ],
    });

    expect(num(i, "empty.fitSize")).toBe(32);
    expect(i.worldBounds("empty")).toBeNull();
    expect(num(i, "nl.fitSize")).toBe(28);
    expect(i.worldBounds("nl")).toBeNull();
  });

  it("refits in the same step when a string input changes from short to long and back (no settling frame)", () => {
    const longText = "Wisp Animation";
    const size = 40;
    const maxWidth = 70;
    const { advance: longAdv } = measureAdvanceWidth(longText, size);
    const expectedLongFit = maxWidth / (longAdv / size);

    const i = mk({
      fonts: { ui: { data: FONT_B64 } },
      nodes: [
        {
          id: "lbl",
          type: "text",
          text: "${title}",
          font: "ui",
          size,
          maxWidth,
          at: [200, 100],
          align: "left",
          fill: "#fff",
        },
        {
          id: "lblR",
          type: "text",
          text: "${title}",
          font: "ui",
          size,
          maxWidth,
          at: [200, 100],
          align: "right",
          fill: "#fff",
        },
      ],
      machine: {
        inputs: { title: { type: "string", default: "Hi", maxLength: 64 } },
        layers: [{ name: "m", initial: "idle", states: { idle: {} } }],
      },
    });

    // Initial short string fits at full size
    step(i, 1);
    expect(i.value("lbl.text")).toBe("Hi");
    expect(num(i, "lbl.fitSize")).toBeCloseTo(size, 6);
    expect(i.settled).toBe(true);

    // Switch to a long string -> refits on the very next advance (same step)
    i.setInput("title", longText);
    step(i, 1);
    expect(i.value("lbl.text")).toBe(longText);
    const fitStep1 = num(i, "lbl.fitSize");
    expect(fitStep1).toBeCloseTo(expectedLongFit, 6);
    const boundsStep1 = i.worldBounds("lbl")!;
    const boundsRStep1 = i.worldBounds("lblR")!;
    expect(boundsStep1.x - boundsRStep1.x).toBeCloseTo(maxWidth, 6);

    // One more step changes nothing (no settling frame) and reaches rest
    step(i, 1);
    expect(num(i, "lbl.fitSize")).toBe(fitStep1);
    expect(i.worldBounds("lbl")).toEqual(boundsStep1);
    expect(i.settled).toBe(true);

    // Switch back to short string -> restores full size in the same step
    i.setInput("title", "Hi");
    step(i, 1);
    expect(num(i, "lbl.fitSize")).toBeCloseTo(size, 6);
  });

  it("keeps center and right alignment anchored at `at` after shrinking", () => {
    const text = "Wisp World";
    const size = 40;
    const maxWidth = 60;
    const anchorX = 200;
    const i = mk({
      fonts: { ui: { data: FONT_B64 } },
      nodes: [
        { id: "l", type: "text", text, font: "ui", size, maxWidth, at: [anchorX, 100], align: "left", fill: "#fff" },
        { id: "c", type: "text", text, font: "ui", size, maxWidth, at: [anchorX, 100], align: "center", fill: "#fff" },
        { id: "r", type: "text", text, font: "ui", size, maxWidth, at: [anchorX, 100], align: "right", fill: "#fff" },
      ],
    });

    const bl = i.worldBounds("l")!;
    const bc = i.worldBounds("c")!;
    const br = i.worldBounds("r")!;
    expect(bc.width).toBeCloseTo(bl.width, 5);
    expect(br.width).toBeCloseTo(bl.width, 5);
    // Exact advance width equals maxWidth and center is halfway between left and right
    expect(bl.x - br.x).toBeCloseTo(maxWidth, 5);
    expect((bl.x + br.x) / 2).toBeCloseTo(bc.x, 5);
    // Center straddles anchorX; right ends at/before anchorX; left starts at/after anchorX
    expect(bc.x).toBeLessThan(anchorX);
    expect(bc.x + bc.width).toBeGreaterThan(anchorX);
    expect(br.x + br.width).toBeLessThanOrEqual(anchorX + 1e-4);
    expect(bl.x).toBeGreaterThanOrEqual(anchorX - 1e-4);
  });

  it("exposes fitSize through component instance paths", () => {
    const i = mk({
      fonts: { ui: { data: FONT_B64 } },
      components: {
        pill: {
          nodes: [
            { id: "lbl", type: "text", text: "${label}", font: "ui", size: 36, maxWidth: 60, at: [0, 0], align: "center", fill: "#fff" },
          ],
          machine: {
            inputs: { label: { type: "string", default: "Wisp Animation" } },
            layers: [{ name: "m", initial: "s", states: { s: {} } }],
          },
        },
      },
      nodes: [{ id: "badge", type: "instance", of: "pill", x: 100, y: 100 }],
    });

    const fit = num(i, "badge/lbl.fitSize");
    expect(fit).toBeGreaterThan(0);
    expect(fit).toBeLessThan(36);
  });

  it("rejects maxWidth <= 0 (E103), targeting fitSize/maxWidth (E120), and prop(fitSize/maxWidth) (E152)", () => {
    for (const bad of [0, -10]) {
      expectCode(
        {
          fonts: { ui: { data: FONT_B64 } },
          nodes: [{ id: "t", type: "text", text: "Hi", font: "ui", size: 20, maxWidth: bad, fill: "#fff" }],
        },
        "E103",
      );
    }

    for (const roProp of ["t.fitSize", "t.maxWidth"]) {
      // Clip target -> E120
      expectCode(
        {
          fonts: { ui: { data: FONT_B64 } },
          nodes: [{ id: "t", type: "text", text: "Hi", font: "ui", size: 20, maxWidth: 80, fill: "#fff" }],
          clips: { c: { duration: 1, tracks: { [roProp]: [{ t: 0, v: 10 }] } } },
        },
        "E120",
      );

      // Pose target -> E120
      expectCode(
        {
          fonts: { ui: { data: FONT_B64 } },
          nodes: [{ id: "t", type: "text", text: "Hi", font: "ui", size: 20, maxWidth: 80, fill: "#fff" }],
          poses: { p: { [roProp]: 10 } },
        },
        "E120",
      );

      // Binding target -> E120
      expectCode(
        {
          fonts: { ui: { data: FONT_B64 } },
          nodes: [{ id: "t", type: "text", text: "Hi", font: "ui", size: 20, maxWidth: 80, fill: "#fff" }],
          bindings: [{ target: roProp, expr: "10" }],
        },
        "E120",
      );

      // prop() expression read -> E152
      expectCode(
        {
          fonts: { ui: { data: FONT_B64 } },
          nodes: [
            { id: "t", type: "text", text: "Hi", font: "ui", size: 20, maxWidth: 80, fill: "#fff" },
            { id: "r", type: "rect", cx: 50, cy: 50, width: 20, height: 20, fill: "#fff" },
          ],
          bindings: [{ target: "r.x", expr: `prop("${roProp}")` }],
        },
        "E152",
      );
    }
  });
});

describe("§2 clip mask geometry independent of opacity and visibility (0.2.5)", () => {
  it("clips with an opacity: 0 mask while drawing nothing for the mask itself", () => {
    const i = mk({
      nodes: [
        { id: "mask", type: "rect", cx: 200, cy: 150, width: 40, height: 40, opacity: 0, fill: "#00ff00" },
        { id: "target", type: "rect", cx: 200, cy: 150, width: 200, height: 200, clip: "mask", fill: "#ff0000" },
      ],
    });

    const dlOps = ops(i);
    expect(dlOps.some((o) => o.op === "clip")).toBe(true);
    expect(pathOps(i).map((o) => o.id)).toEqual(["target"]);

    // Inside mask -> hits target (not mask); outside mask but inside target -> clipped out
    expect(i.hitTest(200, 150)).toEqual(["target"]);
    expect(i.hitTest(120, 150)).toEqual([]);
  });

  it("clips with a visible: false mask using its world transform while drawing nothing for the mask", () => {
    const i = mk({
      nodes: [
        {
          id: "maskWrap",
          type: "group",
          x: 30,
          visible: false,
          children: [
            { id: "mask", type: "rect", cx: 200, cy: 150, width: 40, height: 40, visible: false, fill: "#00ff00" },
          ],
        },
        { id: "target", type: "rect", cx: 200, cy: 150, width: 200, height: 200, clip: "mask", fill: "#ff0000" },
      ],
    });

    const dlOps = ops(i);
    const clipOp = dlOps.find((o) => o.op === "clip");
    expect(clipOp).toBeDefined();
    if (clipOp && clipOp.op === "clip") {
      expect(clipOp.transform[4]).toBeCloseTo(30, 5);
    }
    expect(pathOps(i).map((o) => o.id)).toEqual(["target"]);

    // Mask is centered at (230, 150), spanning x in [210, 250]
    expect(i.hitTest(230, 150)).toEqual(["target"]);
    expect(i.hitTest(190, 150)).toEqual([]);
  });
});
