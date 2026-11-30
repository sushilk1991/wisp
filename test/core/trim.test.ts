import { describe, expect, it } from "vitest";
import { trimPathSegs } from "../../src/core/trim.ts";
import { lint, parse } from "../../src/core/index.ts";
import type { PathSeg } from "../../src/core/types.ts";

describe("stroke trim unit tests (SPEC §3.3)", () => {
  it("omits trimming when untrimmed and returns empty when span <= 0", () => {
    const line: PathSeg[] = [["M", 0, 0], ["L", 100, 0]];
    expect(trimPathSegs(line, 0, 1, 0)).toEqual({ kind: "untouched" });
    expect(trimPathSegs(line, 0.5, 0.5, 0)).toEqual({ kind: "empty" });
    expect(trimPathSegs(line, 0.8, 0.2, 0)).toEqual({ kind: "empty" });
    expect(trimPathSegs(line, 0, 1.5, 0)).toEqual({ kind: "untouched" });
  });

  it("handles multiple subpaths and negative trimOffset wrap-around", () => {
    // Two disjoint 100px horizontal segments => total length 200px
    const segs: PathSeg[] = [
      ["M", 0, 0], ["L", 100, 0],
      ["M", 0, 50], ["L", 100, 50],
    ];
    // Range [0.25, 0.75] spans 50..150 => second half of subpath 1 + first half of subpath 2
    const res = trimPathSegs(segs, 0.25, 0.75, 0);
    expect(res.kind).toBe("trimmed");
    if (res.kind === "trimmed") {
      expect(res.segs).toEqual([
        ["M", 50, 0], ["L", 100, 0],
        ["M", 0, 50], ["L", 50, 50],
      ]);
    }

    // Negative offset: trimStart=0, trimEnd=0.25, trimOffset=-0.1 => [0.9, 1.0] and [0, 0.15]
    const neg = trimPathSegs(segs, 0, 0.25, -0.1);
    expect(neg.kind).toBe("trimmed");
    if (neg.kind === "trimmed") {
      expect(neg.segs).toHaveLength(4);
      expect(neg.segs[0]).toEqual(["M", 80, 50]);
      expect(neg.segs[1]).toEqual(["L", 100, 50]);
      expect(neg.segs[2]).toEqual(["M", 0, 0]);
      expect(neg.segs[3]![0]).toBe("L");
      expect((neg.segs[3] as ["L", number, number])[1]).toBeCloseTo(30, 10);
      expect((neg.segs[3] as ["L", number, number])[2]).toBeCloseTo(0, 10);
    }
  });

  it("validates stroke trim & dashOffset numbers and lints L207 outside -1..2 (without false L201 on trimOffset 0->1)", () => {
    const bad = parse({
      wisp: "0.1",
      name: "bad-trim",
      artboard: { width: 100, height: 100 },
      nodes: [
        {
          id: "p",
          type: "path",
          d: "M 0 0 L 100 0",
          stroke: { color: "#000", width: 2, trimEnd: "half" as unknown as number },
        },
      ],
    });
    expect(bad.diagnostics.some((d) => d.code === "E103" && d.path.includes("trimEnd"))).toBe(true);

    const outOfRange = parse({
      wisp: "0.1",
      name: "lint-trim",
      artboard: { width: 100, height: 100 },
      nodes: [
        {
          id: "p",
          type: "path",
          d: "M 0 0 L 100 0",
          stroke: { color: "#000", width: 4, trimStart: 0, trimEnd: 0.3 },
        },
      ],
      clips: {
        spin: {
          duration: 1,
          loop: "loop",
          tracks: {
            "p.stroke.trimOffset": [{ t: 0, v: 0 }, { t: 1, v: 1, ease: "linear" }],
            "p.stroke.trimEnd": [{ t: 0, v: 0.3 }, { t: 0.5, v: 3.5 }, { t: 1, v: 0.3 }],
          },
        },
      },
      machine: {
        layers: [{ name: "main", initial: "spin", states: { spin: { clip: "spin" } } }],
      },
    });
    expect(outOfRange.doc).toBeDefined();
    const diags = lint(outOfRange.doc!);
    // trimEnd=3.5 triggers L207
    expect(diags.some((d) => d.code === "L207" && d.path.includes("trimEnd"))).toBe(true);
    // trimOffset 0 -> 1 wraps cleanly, so NO L201 seam warning!
    expect(diags.some((d) => d.code === "L201" && d.path.includes("trimOffset"))).toBe(false);
  });
});
