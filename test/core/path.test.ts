import { describe, expect, it } from "vitest";
import {
  arePathsMorphCompatible,
  ellipseToPath,
  flattenPath,
  formatPath,
  lerpPath,
  parsePath,
  pathBounds,
  pathStructure,
  pointInPath,
  rectToPath,
} from "../../src/core/path.ts";
import { translate } from "../../src/core/mat.ts";

describe("path", () => {
  it("parses all SVG path commands into absolute M/L/C/Z", () => {
    const res = parsePath("M 10 20 l 10 0 h 5 v 10 H 0 V 0 Z");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.segs).toEqual([
      ["M", 10, 20],
      ["L", 20, 20],
      ["L", 25, 20],
      ["L", 25, 30],
      ["L", 0, 30],
      ["L", 0, 0],
      ["Z"],
    ]);
  });

  it("handles compact SVG numbers, implicit linetos after M, S/s, Q/q, T/t", () => {
    const res = parsePath("M0,0 10-5 Q20,0 30,10 T50,10 C60,20 70,20 80,10 S100,0 110,10");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(pathStructure(res.segs)).toBe("MLCCCC");
    // Implicit L after M
    expect(res.segs[1]).toEqual(["L", 10, -5]);
    // Check final endpoint
    const last = res.segs[res.segs.length - 1];
    expect(last[0]).toBe("C");
    if (last[0] === "C") {
      expect(last[5]).toBeCloseTo(110, 5);
      expect(last[6]).toBeCloseTo(10, 5);
    }
  });

  it("converts elliptical arcs (including compact flags) to cubics accurately", () => {
    // Semicircle from (0, 50) to (100, 50) radius 50, passing through (50, 0)
    const res = parsePath("M 0 50 A 50 50 0 01100 50");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.segs[0]).toEqual(["M", 0, 50]);
    expect(res.segs.slice(1).every((s) => s[0] === "C")).toBe(true);

    const b = pathBounds(res.segs);
    expect(b).not.toBeNull();
    expect(b!.x).toBeCloseTo(0, 2);
    expect(b!.y).toBeCloseTo(0, 2);
    expect(b!.width).toBeCloseTo(100, 2);
    expect(b!.height).toBeCloseTo(50, 2);
  });

  it("reports accurate character offsets on invalid path data", () => {
    const badStart = parsePath("L 10 20");
    expect(badStart.ok).toBe(false);
    if (!badStart.ok) expect(badStart.offset).toBe(0);

    const badChar = parsePath("M 0 0 X 10 10");
    expect(badChar.ok).toBe(false);
    if (!badChar.ok) expect(badChar.offset).toBe(6);

    const badArcFlag = parsePath("M 0 0 A 10 10 0 2 1 20 20");
    expect(badArcFlag.ok).toBe(false);
    if (!badArcFlag.ok) expect(badArcFlag.offset).toBe(16);

    const truncated = parsePath("M 0 0 C 1 2 3");
    expect(truncated.ok).toBe(false);
    if (!truncated.ok) expect(truncated.offset).toBe(13);
  });

  it("checks morph compatibility and interpolates paths", () => {
    const a = parsePath("M 0 0 Q 10 20 20 0");
    const b = parsePath("M 0 10 C 5 0 15 0 20 10");
    const c = parsePath("M 0 0 L 10 10 L 20 0");
    expect(a.ok && b.ok && c.ok).toBe(true);
    if (!a.ok || !b.ok || !c.ok) return;

    // Q normalizes to C, so a and b both have structure "MC"
    expect(arePathsMorphCompatible(a.segs, b.segs)).toBe(true);
    expect(arePathsMorphCompatible(a.segs, c.segs)).toBe(false);

    const mid = lerpPath(a.segs, b.segs, 0.5);
    expect(mid[0]).toEqual(["M", 0, 5]);
    expect(formatPath(mid)).toContain("M 0 5 C");
  });

  it("generates ellipse and rect paths with exact bounds", () => {
    const el = ellipseToPath(50, 60, 20, 10);
    const eb = pathBounds(el);
    expect(eb!.x).toBeCloseTo(30, 3);
    expect(eb!.y).toBeCloseTo(50, 3);
    expect(eb!.width).toBeCloseTo(40, 3);
    expect(eb!.height).toBeCloseTo(20, 3);

    const r = rectToPath(100, 100, 40, 20, 5);
    const rb = pathBounds(r, translate(10, -10));
    expect(rb!.x).toBeCloseTo(90, 3);
    expect(rb!.y).toBeCloseTo(80, 3);
    expect(rb!.width).toBeCloseTo(40, 3);
    expect(rb!.height).toBeCloseTo(20, 3);
  });

  it("flattens curves within tolerance and tests point-in-path for nonzero and evenodd", () => {
    const circle = ellipseToPath(0, 0, 50, 50);
    const subpaths = flattenPath(circle, 0.5);
    expect(subpaths.length).toBe(1);
    const pts = subpaths[0].points;
    // Every flattened vertex lies on radius 50
    for (let i = 0; i < pts.length; i += 2) {
      const dist = Math.hypot(pts[i], pts[i + 1]);
      expect(dist).toBeGreaterThan(49.4);
      expect(dist).toBeLessThan(50.6);
    }

    expect(pointInPath(0, 0, circle, "nonzero")).toBe(true);
    expect(pointInPath(49, 0, circle, "nonzero")).toBe(true);
    expect(pointInPath(51, 0, circle, "nonzero")).toBe(false);

    // Nested same-winding squares: inner point is inside for nonzero, outside for evenodd
    const nested = parsePath("M 0 0 L 100 0 L 100 100 L 0 100 Z M 25 25 L 75 25 L 75 75 L 25 75 Z");
    expect(nested.ok).toBe(true);
    if (!nested.ok) return;
    expect(pointInPath(50, 50, nested.segs, "nonzero")).toBe(true);
    expect(pointInPath(50, 50, nested.segs, "evenodd")).toBe(false);
    expect(pointInPath(10, 10, nested.segs, "evenodd")).toBe(true);
    expect(pointInPath(110, 50, nested.segs, "nonzero")).toBe(false);
  });
});
