import { describe, expect, it } from "vitest";
import { cubicBezier, NAMED_EASING_LIST, parseEase } from "../../src/core/ease.ts";
import { mixInternalValue } from "../../src/core/compile.ts";
import type { PathSeg, RGBA } from "../../src/core/types.ts";

describe("ease", () => {
  it("supports all 26 named easings with exact endpoints 0 and 1", () => {
    // linear + hold + 3 * 8 = 26
    expect(NAMED_EASING_LIST.length).toBe(26);
    for (const name of NAMED_EASING_LIST) {
      const res = parseEase(name);
      expect(res.ok, name).toBe(true);
      if (!res.ok) continue;
      expect(res.fn(0)).toBeCloseTo(0, 6);
      expect(res.fn(1)).toBeCloseTo(1, 6);
      const mid = res.fn(0.5);
      expect(Number.isFinite(mid)).toBe(true);
    }
  });

  it("handles hold by staying at 0 until t >= 1", () => {
    const r = parseEase("hold");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.fn(0)).toBe(0);
    expect(r.fn(0.5)).toBe(0);
    expect(r.fn(0.999)).toBe(0);
    expect(r.fn(1)).toBe(1);
  });

  it("evaluates cubic-bezier accurately including overshoot", () => {
    const easeInOut = cubicBezier(0.42, 0, 0.58, 1);
    expect(easeInOut(0)).toBe(0);
    expect(easeInOut(0.5)).toBeCloseTo(0.5, 4);
    expect(easeInOut(1)).toBe(1);
    expect(easeInOut(0.25)).toBeLessThan(0.25);
    expect(easeInOut(0.75)).toBeGreaterThan(0.75);

    const overshoot = cubicBezier(0.34, 1.56, 0.64, 1);
    expect(overshoot(0.5)).toBeGreaterThan(1);
  });

  it("rejects unknown easing names with suggestions and invalid bezier x bounds", () => {
    const badName = parseEase("inOutSin");
    expect(badName.ok).toBe(false);
    if (!badName.ok) expect(badName.hint).toContain("inOutSine");

    const badBez = parseEase([-0.1, 0, 0.5, 1]);
    expect(badBez.ok).toBe(false);
  });

  it("extrapolates numbers and paths for eased factors outside 0..1 while clamping color channels", () => {
    expect(mixInternalValue("number", 0, 100, 1.2)).toBeCloseTo(120, 6);
    expect(mixInternalValue("number", 0, 100, -0.15)).toBeCloseTo(-15, 6);

    const p0: PathSeg[] = [["M", 0, 0], ["L", 10, 0]];
    const p1: PathSeg[] = [["M", 0, 0], ["L", 20, 0]];
    const pOver = mixInternalValue("path", p0, p1, 1.5) as PathSeg[];
    expect((pOver[1] as ["L", number, number])[1]).toBeCloseTo(25, 6);

    const cOver = mixInternalValue("color", [0.1, 0.8, 0.5, 1] as RGBA, [0.9, 0.2, 0.5, 1] as RGBA, 1.5) as RGBA;
    expect(cOver[0]).toBe(1);
    expect(cOver[1]).toBe(0);
    expect(cOver[2]).toBeCloseTo(0.5, 6);
    expect(cOver[3]).toBe(1);
  });
});
