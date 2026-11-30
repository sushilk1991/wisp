import { describe, expect, it } from "vitest";
import { formatColor, lerpColor, parseColor } from "../../src/core/color.ts";

describe("color", () => {
  it("parses #rgb, #rrggbb, #rrggbbaa", () => {
    const r3 = parseColor("#f08");
    expect(r3.ok).toBe(true);
    if (r3.ok) {
      expect(r3.color[0]).toBeCloseTo(1, 5);
      expect(r3.color[1]).toBeCloseTo(0, 5);
      expect(r3.color[2]).toBeCloseTo(0x88 / 255, 5);
      expect(r3.color[3]).toBe(1);
    }

    const r6 = parseColor("#112233");
    expect(r6.ok).toBe(true);
    if (r6.ok) {
      expect(r6.color).toEqual([0x11 / 255, 0x22 / 255, 0x33 / 255, 1]);
    }

    const r8 = parseColor("#ff800080");
    expect(r8.ok).toBe(true);
    if (r8.ok) {
      expect(r8.color[0]).toBeCloseTo(1, 5);
      expect(r8.color[1]).toBeCloseTo(128 / 255, 5);
      expect(r8.color[2]).toBe(0);
      expect(r8.color[3]).toBeCloseTo(128 / 255, 5);
    }
  });

  it("parses rgb() and rgba()", () => {
    const r = parseColor("rgb(255, 128, 0)");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.color[0]).toBeCloseTo(1, 5);
      expect(r.color[1]).toBeCloseTo(128 / 255, 5);
      expect(r.color[2]).toBe(0);
      expect(r.color[3]).toBe(1);
    }

    const ra = parseColor("rgba(0, 255, 51, 0.25)");
    expect(ra.ok).toBe(true);
    if (ra.ok) {
      expect(ra.color[0]).toBe(0);
      expect(ra.color[1]).toBe(1);
      expect(ra.color[2]).toBeCloseTo(0.2, 5);
      expect(ra.color[3]).toBeCloseTo(0.25, 5);
    }

    const pct = parseColor("rgba(100%, 50%, 0%, 50%)");
    expect(pct.ok).toBe(true);
    if (pct.ok) {
      expect(pct.color).toEqual([1, 0.5, 0, 0.5]);
    }
  });

  it("resolves palette references and reports E113 on missing", () => {
    const palette = { skin: "#ffd7c2", cheek: "$skin" };
    const r = parseColor("$cheek", palette);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.color[0]).toBeCloseTo(1, 5);
      expect(r.color[1]).toBeCloseTo(0xd7 / 255, 5);
      expect(r.color[2]).toBeCloseTo(0xc2 / 255, 5);
    }

    const miss = parseColor("$skn", palette);
    expect(miss.ok).toBe(false);
    if (!miss.ok) {
      expect(miss.code).toBe("E113");
      expect(miss.hint).toContain("$skin");
    }

    const cycle = parseColor("$a", { a: "$b", b: "$a" });
    expect(cycle.ok).toBe(false);
    if (!cycle.ok) {
      expect(cycle.code).toBe("E114");
    }
  });

  it("rejects malformed colors with E114", () => {
    for (const bad of ["", "#12", "#1234", "#gggggg", "red", "rgb(1,2)", "rgba(1,2,3)", "hsl(0,100%,50%)"]) {
      const r = parseColor(bad);
      expect(r.ok, `expected "${bad}" to fail`).toBe(false);
      if (!r.ok) {
        expect(r.code).toBe("E114");
        expect(r.hint.length).toBeGreaterThan(0);
      }
    }
  });

  it("lerps colors linearly in sRGB with straight alpha and formats back", () => {
    const a = [1, 0, 0, 1] as [number, number, number, number];
    const b = [0, 1, 0, 0] as [number, number, number, number];
    const mid = lerpColor(a, b, 0.5);
    expect(mid).toEqual([0.5, 0.5, 0, 0.5]);
    expect(formatColor([1, 0, 0.5, 1])).toBe("#ff0080");
    expect(formatColor([1, 0, 0, 0.5])).toBe("#ff000080");
  });
});
