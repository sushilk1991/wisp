import { describe, expect, it } from "vitest";
import {
  applyPoint,
  identity,
  invert,
  mul,
  nodeLocalMatrix,
  rotate,
  scale,
  skewX,
  translate,
} from "../../src/core/mat.ts";

describe("mat", () => {
  it("matches explicit matrix composition for nodeLocalMatrix (SPEC §2)", () => {
    const x = 15, y = -20, ox = 100, oy = 50, rot = 37, skew = 12, sx = 1.5, sy = 0.75;
    const fast = nodeLocalMatrix(x, y, ox, oy, rot, skew, sx, sy);

    // T(x,y) · T(ox,oy) · R(rot) · SkewX(skew) · S(sx,sy) · T(-ox,-oy)
    let explicit = translate(x, y);
    explicit = mul(explicit, translate(ox, oy));
    explicit = mul(explicit, rotate(rot));
    explicit = mul(explicit, skewX(skew));
    explicit = mul(explicit, scale(sx, sy));
    explicit = mul(explicit, translate(-ox, -oy));

    for (let i = 0; i < 6; i++) {
      expect(fast[i]).toBeCloseTo(explicit[i], 10);
    }
  });

  it("keeps the origin fixed under rotation/scale/skew and offsets by (x,y)", () => {
    const m = nodeLocalMatrix(10, -5, 40, 60, 90, 0, 2, 3);
    const [px, py] = applyPoint(m, 40, 60);
    expect(px).toBeCloseTo(50, 10);
    expect(py).toBeCloseTo(55, 10);
  });

  it("rotates clockwise on screen (y down): +90 deg maps (1,0) to (0,1)", () => {
    const m = rotate(90);
    const [x, y] = applyPoint(m, 1, 0);
    expect(x).toBeCloseTo(0, 10);
    expect(y).toBeCloseTo(1, 10);
  });

  it("inverts affine matrices accurately and returns null for singular matrices", () => {
    const m = nodeLocalMatrix(12, 34, 5, 6, 45, 10, 2, 0.5);
    const inv = invert(m);
    expect(inv).not.toBeNull();
    const prod = mul(m, inv!);
    const id = identity();
    for (let i = 0; i < 6; i++) {
      expect(prod[i]).toBeCloseTo(id[i], 10);
    }

    expect(invert([0, 0, 0, 0, 5, 5])).toBeNull();
  });
});
