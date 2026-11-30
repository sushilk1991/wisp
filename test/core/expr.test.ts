import { describe, expect, it } from "vitest";
import { evalExpr, parseExpr, validateExprAst, type ExprEvalEnv } from "../../src/core/expr.ts";

function makeEnv(overrides?: Partial<ExprEvalEnv>): ExprEvalEnv {
  const inputs: Record<string, number> = { mood: 2, happy: 1, energy: 0.5 };
  return {
    time: 1.5,
    dt: 1 / 60,
    pointerX: 300,
    pointerY: 150,
    pointerPresent: true,
    pointerInside: true,
    pointerDown: false,
    pointerVx: 10,
    pointerVy: -20,
    pointerSpeed: Math.hypot(10, -20),
    pointerIdle: 0.2,
    stateTime: 0.8,
    stateLoops: 2,
    stateDone: false,
    getInput: (name) => inputs[name] ?? 0,
    isState: (l, s) => (l === "base" && s === "idle" ? 1 : 0),
    mixState: (l, s) => (l === "base" && s === "idle" ? 0.75 : 0.25),
    wx: (id) => (id === "eye" ? 200 : 0),
    wy: (id) => (id === "eye" ? 150 : 0),
    rand: () => 0.42,
    ...overrides,
  };
}

describe("expr", () => {
  it("parses and evaluates arithmetic, precedence, comparisons, logic, and ternary", () => {
    const env = makeEnv();
    const cases: [string, number][] = [
      ["1 + 2 * 3", 7],
      ["(1 + 2) * 3", 9],
      ["-5 + +3", -2],
      ["10 % 3", 1],
      ["mood == 2 && energy > 0.2", 1],
      ["!pointer.down && pointer.inside", 1],
      ["pointer.present && pointer.inside", 1],
      ["happy ? 10 : 20", 10],
      ["false ? 1 : true ? 2 : 3", 2],
      ["true + true + false", 2],
    ];
    for (const [src, expected] of cases) {
      const p = parseExpr(src);
      expect(p.ok, src).toBe(true);
      if (!p.ok) continue;
      expect(evalExpr(p.ast, env)).toBeCloseTo(expected, 6);
    }
  });

  it("evaluates built-in math, state, world, and look functions", () => {
    const env = makeEnv();
    const run = (src: string) => {
      const p = parseExpr(src);
      expect(p.ok, src).toBe(true);
      if (!p.ok) throw new Error(p.error.message);
      return evalExpr(p.ast, env);
    };

    expect(run("clamp(15, 0, 10)")).toBe(10);
    expect(run("min(5, 2, 9)")).toBe(2);
    expect(run("max(5, 2, 9)")).toBe(9);
    expect(run("lerp(10, 20, 0.25)")).toBeCloseTo(12.5, 6);
    expect(run("map(150, 100, 200, -10, 10)")).toBeCloseTo(0, 6);
    expect(run("map(999, 100, 200, -10, 10)")).toBeCloseTo(10, 6);
    expect(run("smoothstep(0, 10, 5)")).toBeCloseTo(0.5, 6);
    expect(run("step(5, 4)")).toBe(0);
    expect(run("step(5, 5)")).toBe(1);
    expect(run("dist(0, 0, 3, 4)")).toBeCloseTo(5, 6);
    expect(run("deg(rad(45))")).toBeCloseTo(45, 6);
    expect(run('is("base", "idle")')).toBe(1);
    expect(run('mix("base", "idle")')).toBeCloseTo(0.75, 6);
    expect(run('wx("eye")')).toBe(200);
    expect(run('wy("eye")')).toBe(150);
    // pointer is at (300, 150), eye is at (200, 150) -> dx = +100, dy = 0, dist = 100
    // falloff 100 => smoothstep(0, 100, 100) = 1 => lookX = +12, lookY = 0
    expect(run('lookX("eye", 12, 100)')).toBeCloseTo(12, 6);
    expect(run('lookY("eye", 12, 100)')).toBeCloseTo(0, 6);
    expect(run('aimX("eye", pointer.x, pointer.y, 12, 100)')).toBe(run('lookX("eye", 12, 100)'));
    expect(run('aimY("eye", pointer.x, pointer.y, 12, 100)')).toBe(run('lookY("eye", 12, 100)'));
    expect(run('aimX("eye", 200, 250, 10, 100)')).toBeCloseTo(0, 6);
    expect(run('aimY("eye", 200, 250, 10, 100)')).toBeCloseTo(10, 6);
    expect(run("rand()")).toBeCloseTo(0.42, 6);
    const n = run("noise(1.25)");
    expect(n).toBeGreaterThanOrEqual(-1);
    expect(n).toBeLessThanOrEqual(1);
  });

  it("reports E150 with column on syntax errors", () => {
    const p = parseExpr("1 + * 2");
    expect(p.ok).toBe(false);
    if (!p.ok) {
      expect(p.error.code).toBe("E150");
      expect(p.error.column).toBe(5);
    }
  });

  it("reports E151 for rand() outside actions and E152 with close matches for unknown names", () => {
    const p1 = parseExpr("rand()");
    expect(p1.ok).toBe(true);
    if (p1.ok) {
      const errs = validateExprAst(p1.ast, { inputs: [], allowRand: false });
      expect(errs[0]?.code).toBe("E151");
      const okErrs = validateExprAst(p1.ast, { inputs: [], allowRand: true });
      expect(okErrs).toHaveLength(0);
    }

    const p2 = parseExpr("poiner.x + clmp(1, 0, 2)");
    expect(p2.ok).toBe(true);
    if (p2.ok) {
      const errs = validateExprAst(p2.ast, { inputs: ["energy"] });
      expect(errs).toHaveLength(2);
      expect(errs[0].code).toBe("E152");
      expect(errs[0].hint).toContain("pointer.x");
      expect(errs[1].code).toBe("E152");
      expect(errs[1].hint).toContain("clamp()");
    }
  });

  it("pins cubic smoothstep value noise for noise(0.25), noise(1.5), noise(7.75) (SPEC §4/§6)", () => {
    const evalNoise = (x: number, noiseSeed: number) => {
      const p = parseExpr(`noise(${x})`);
      expect(p.ok).toBe(true);
      return evalExpr(p.ok ? p.ast : { kind: "num", value: 0, pos: 0 }, makeEnv({ noiseSeed }));
    };

    // Seed 1 (default document seed)
    expect(evalNoise(0.25, 1)).toBeCloseTo(0.5039168024532071, 12);
    expect(evalNoise(1.5, 1)).toBeCloseTo(0.6425732436223359, 12);
    expect(evalNoise(7.75, 1)).toBeCloseTo(0.48827425497893107, 12);

    // Seed 0
    expect(evalNoise(0.25, 0)).toBeCloseTo(-0.8412111059218206, 12);
    expect(evalNoise(1.5, 0)).toBeCloseTo(-0.47561135806041105, 12);
    expect(evalNoise(7.75, 0)).toBeCloseTo(-0.2823880916769589, 12);

    // Directly verify cubic smoothstep 3t² - 2t³ (not quintic 6t⁵ - 15t⁴ + 10t³)
    const v0 = evalNoise(0, 1);
    const v1 = evalNoise(1, 1);
    expect(evalNoise(0.25, 1)).toBeCloseTo(v0 + (v1 - v0) * (5 / 32), 12);
    const v7 = evalNoise(7, 1);
    const v8 = evalNoise(8, 1);
    expect(evalNoise(7.75, 1)).toBeCloseTo(v7 + (v8 - v7) * (27 / 32), 12);
  });
});
