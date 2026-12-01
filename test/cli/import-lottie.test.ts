import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, it, expect, vi } from "vitest";
import { createInstance, parse } from "../../src/core/index.ts";
import { importLottie } from "../../src/cli/import-lottie.ts";
import { ImportContext } from "../../src/cli/lottie/source.ts";
import { run } from "../../src/cli/main.ts";

const prop = (k: unknown) => ({ a: 0, k });
const rect = (name = "tile") => ({ ty: "rc", nm: name, p: prop([20, 20]), s: prop([10, 12]), r: prop(3) });
const fill = (c: number[]) => ({ ty: "fl", c: prop(c), o: prop(100), r: 1 });
const layer = (ind: number, name: string, shapes: object[], rest = {}) => ({ ind, nm: name, ty: 4, shapes, ...rest });
const composition = (layers: unknown[], rest = {}) => JSON.stringify({ w: 80, h: 80, fr: 60, ip: 0, op: 60, layers, ...rest });

function converted(source: string) {
  const result = importLottie(source);
  expect(result.diagnostics).toEqual([]);
  expect(result.doc).toBeDefined();
  const checked = parse(result.doc);
  expect(checked.diagnostics).toEqual([]);
  return { ...result, doc: checked.doc! };
}

describe("Lottie import", () => {
  it("keeps layer slots independent of parenting and makes stable IDs", () => {
    const input = composition([
      layer(1, "Front layer", [rect("same"), fill([1, 0, 0])], { parent: 3 }),
      layer(2, "Middle", [{ ty: "el", nm: "same", p: prop([20, 20]), s: prop([12, 12]) }, fill([0, 1, 0])]),
      layer(3, "Parent", [rect("same"), fill([0, 0, 1])], { ks: { p: prop([2, 0]), o: prop(20) } }),
    ]);
    const { doc } = converted(input);
    expect(importLottie(input)).toEqual(importLottie(input));
    const instance = createInstance(doc);
    instance.advance(0);
    const paint = instance.displayList().ops.filter((op) => op.op === "path");
    expect(paint.map((op) => op.fill?.type === "solid" && op.fill.color)).toEqual([[0, 0, 1, 1], [0, 1, 0, 1], [1, 0, 0, 1]]);
    expect(paint.map((op) => op.opacity)).toEqual([0.2, 1, 1]);
    expect(paint.map((op) => op.transform[4])).toEqual([2, 0, 2]);
    expect(new Set(paint.map((op) => op.id)).size).toBe(3);
  });

  it("preserves separate nested paint scopes and reports a dropped feature with layer and pointer", () => {
    const { doc, warnings } = converted(composition([layer(1, "Outer", [
      { ty: "gr", nm: "Top", it: [rect(), fill([1, 0, 0]), { ty: "tr", p: prop([4, 0]) }] },
      { ty: "gr", nm: "Bottom", it: [rect(), fill([0, 0, 1])] },
      { ty: "rp", nm: "Repeater" },
    ])]));
    const instance = createInstance(doc);
    instance.advance(0);
    const paint = instance.displayList().ops.filter((op) => op.op === "path");
    expect(paint.map((op) => op.transform[4])).toEqual([0, 4]);
    expect(warnings).toMatchObject([{ code: "LOTTIE_SHAPE", category: "dropped", path: "/layers/0/shapes/2", layer: "Outer" }]);
  });

  it("reports an outer fill that reaches geometry two groups deep", () => {
    const input = readFileSync(new URL("../lottie/fixtures/declared-loss.json", import.meta.url), "utf8");
    const { warnings } = converted(input);
    expect(warnings.filter(({ code }) => code === "LOTTIE_PAINT_SCOPE")).toMatchObject([
      { path: "/layers/4/shapes/0/it/0/it", layer: "Outer fill", category: "dropped" },
    ]);
  });

  it("reports opacity on overlapping layer, group and precomp paint, but preserves a single draw", () => {
    const fixture = readFileSync(new URL("../lottie/fixtures/group-opacity.json", import.meta.url), "utf8");
    const { doc, warnings } = converted(fixture);
    expect(warnings.map(({ code, path, layer, category }) => [code, path, layer, category]).sort()).toEqual([
      ["LOTTIE_GROUP_OPACITY", "/layers/0/ks/o", "Two overlapping fills", "approximated"],
      ["LOTTIE_GROUP_OPACITY", "/layers/1/shapes/0/it/3/o", "Fill and stroke", "approximated"],
      ["LOTTIE_GROUP_OPACITY", "/layers/2/ks/o", "Precomp overlap", "approximated"],
    ]);
    expect(doc.nodes.find(({ id }) => id === "Single_draw")?.opacity).toBe(0.5);
    const animated = JSON.parse(fixture);
    animated.layers[0].ks.o = { a: 1, k: [{ t: 0, s: [100] }, { t: 60, s: [50] }] };
    expect(converted(JSON.stringify(animated)).warnings).toEqual(warnings);
  });

  it.each([
    ["{", ""], ["null", ""], [composition([], { w: 100_000 }), "/w"],
    [composition([null]), "/layers/0"], [composition([layer(1, "A", [], { parent: 1 })]), "/layers/0/parent"],
    [composition([layer(1, "A", [rect(), { ty: "fl", c: prop(null) }])]), "/layers/0/shapes/1/c/k"],
  ])("rejects malformed or invalid input %#", (source, path) => {
    const result = importLottie(source);
    expect(result.doc).toBeUndefined();
    expect(result.diagnostics).toMatchObject([{ code: "LOTTIE_INPUT", path, severity: "error" }]);
  });

  it("distinguishes an unexpected converter failure from bad input and leaves no output", async () => {
    expect(importLottie("{").diagnostics[0].code).toBe("LOTTIE_INPUT");
    const dir = mkdtempSync(join(tmpdir(), "wisp-lottie-internal-"));
    const input = join(dir, "valid.json"), output = join(dir, "out.wisp.json");
    const failing = vi.spyOn(ImportContext.prototype, "inspectExpressions").mockImplementationOnce(() => { throw new Error("simulated converter bug"); });
    try {
      writeFileSync(input, composition([layer(1, "Valid", [rect(), fill([1, 0, 0])])]));
      const lines: string[] = [];
      expect(await run(["import", "lottie", input, "-o", output, "--json"], (line) => lines.push(line))).toBe(1);
      expect(JSON.parse(lines[0])).toMatchObject({ ok: false, diagnostics: [{ severity: "error", code: "LOTTIE_INTERNAL" }] });
      expect(existsSync(output)).toBe(false);
    } finally {
      failing.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("treats a single missing spatial tangent as zero", () => {
    const source = (tangents: object) => composition([layer(1, "One tangent", [rect(), fill([1, 0, 0])], {
      ks: { p: { a: 1, k: [{ t: 0, s: [0, 0], ...tangents }, { t: 60, s: [32, 10] }] } },
    })]);
    for (const [missing, present] of [["ti", "to"], ["to", "ti"]] as const) {
      const tangent = { [present]: [12, 24] };
      expect(converted(source(tangent))).toEqual(converted(source({ ...tangent, [missing]: [0, 0] })));
    }
  });

  it("runs through the CLI with a report, and leaves a previous output intact after a bad import", async () => {
    const dir = mkdtempSync(join(tmpdir(), "wisp-lottie-cli-"));
    const input = join(dir, "source.json"), output = join(dir, "result.wisp.json"), report = join(dir, "report.json");
    try {
      const lines: string[] = [];
      const invoke = (target = output) => run(["import", "lottie", input, "-o", target, "--report", report, "--json"], (line) => lines.push(line));
      writeFileSync(input, composition([{ ind: 1, nm: "Photo", ty: 2 }]));
      expect(await invoke()).toBe(0);
      const valid = readFileSync(output, "utf8");
      expect(parse(valid).doc).toBeDefined();
      expect(JSON.parse(lines[0])).toEqual(JSON.parse(readFileSync(report, "utf8")));
      expect(JSON.parse(lines[0]).warnings).toMatchObject([{ layer: "Photo", code: "LOTTIE_IMAGE" }]);
      writeFileSync(input, "{");
      expect(await invoke()).toBe(1);
      expect(await invoke(join(dir, "absent.json"))).toBe(1);
      expect(existsSync(join(dir, "absent.json"))).toBe(false);
      expect(readFileSync(output, "utf8")).toBe(valid);
      expect(JSON.parse(lines[1]).diagnostics).toMatchObject([{ code: "LOTTIE_INPUT", path: "" }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Lottie timeline and transforms", () => {
  const playing = (name: string) => {
    const source = readFileSync(new URL(`../lottie/fixtures/${name}.json`, import.meta.url), "utf8");
    const { doc, warnings } = converted(source);
    expect(warnings).toEqual([]);
    const at = (t: number) => {
      const player = createInstance(doc);
      let remaining = t;
      while (remaining > 0.25) { player.advance(0.25); remaining -= 0.25; }
      player.advance(remaining);
      return player;
    };
    return { doc, at };
  };

  it("inherits animated parent transforms but keeps its opacity, lifetime and paint order separate", () => {
    const { at } = playing("painted-parent");
    const draws = (frame: number) => at(frame / 60).displayList().ops.filter((op) => op.op === "path");
    expect(draws(14).map((op) => op.id)).toEqual(["middle_path", "child_path"]);
    expect(draws(15).map((op) => op.id)).toEqual(["parent_path", "middle_path", "child_path"]);
    expect(draws(24).map((op) => op.opacity)).toEqual([0.25, 1, 1]);
    expect(draws(39.99).at(-1)?.transform).not.toEqual(draws(15).at(-1)?.transform);
    expect(draws(40.01).map((op) => op.id)).toEqual(["middle_path", "child_path"]);
  });

  it("keeps subframes, legacy terminal e, animated anchor, held endpoints and absolute layer gates", () => {
    const { doc, at } = playing("fractional-clock");
    const player = (frame: number) => at((frame - 11) / 29);
    expect(doc.clips!.playback.duration).toBe(25 / 29);
    expect(player(12.999).value("clock.visible")).toBe(false);
    expect(player(13).value("clock.visible")).toBe(true);
    expect(player(18.999).value("clock.y")).toBe(35);
    expect(player(19).value("clock.y")).toBe(55);
    expect(player(31).value("clock.visible")).toBe(false);
    expect(player(22.5).value("clock.x")).toBeCloseTo(50, 5);
    expect(player(22.5).value("clock_anchor.x")).toBeLessThan(0);
  });

  it("uses distinct receiving eases for dimensions and preserves authored overshoot", () => {
    const { doc } = converted(composition([layer(1, "moving", [rect(), fill([1, 0, 0])], { ks: { p: { a: 1, k: [
      { t: 0, s: [0, 0], o: { x: [0.2, 0.8], y: [1.8, 0] }, i: { x: [0.7, 0.9], y: [1.5, 1] } },
      { t: 50, s: [40, 60] },
    ] } } })]));
    const player = createInstance(doc);
    player.advance(0.25);
    player.advance(0.2);
    expect(player.value("moving.x")).toBeGreaterThan(40);
    expect(player.value("moving.y")).toBeLessThan(30);
  });
});

describe("Lottie contours and paints", () => {
  const contour = (x: number) => ({ c: false, v: [[x, 10], [60, 20]], i: [[0, 0], [-3, -2]], o: [[4, 2], [0, 0]] });
  const stroke = { ty: "st", c: prop([0.2, 0.35, 0.6]), w: prop(4), lc: 2, lj: 3, d: [
    { n: "d", v: prop(6) }, { n: "g", v: prop(4) }, { n: "o", v: prop(2) },
  ] };
  const strokes = (source: string, t = 0) => {
    const { doc } = converted(source);
    const player = createInstance(doc);
    player.advance(t);
    return player.displayList().ops.filter((op) => op.op === "path");
  };

  it("morphs compatible cubics, retaining dash, stroke and trim values", () => {
    const source = composition([layer(1, "Curved line", [
      { ty: "sh", ks: { a: 1, k: [{ t: 0, s: [contour(8)] }, { t: 20, s: [contour(20)] }] } },
      { ty: "tm", s: prop(10), e: prop(90), o: prop(45), m: 1 }, stroke,
    ])]);
    const [op] = strokes(source, 10 / 60);
    expect(op.segs).toEqual([["M", 14, 10], ["C", 18, 12, 57, 18, 60, 20]]);
    expect(op.stroke).toMatchObject({ width: 4, cap: "round", join: "bevel", dash: [6, 4], dashOffset: 2 });
    expect(op.strokeSegs).toBeDefined();
    expect(op.strokeSegs).not.toEqual(op.segs);
  });

  it("keeps compound fills as one draw and animates existing gradient stops", () => {
    const [op] = strokes(composition([layer(1, "Window", [rect("outer"), rect("inner"), {
      ty: "gf", t: 1, r: 2, s: prop([0, 0]), e: prop([80, 0]),
      g: { p: 2, k: { a: 1, k: [{ t: 0, s: [0, 1, 0, 0, 1, 0, 0, 1] }, { t: 20, s: [0, 0, 1, 0, 1, 0, 0, 1] }] } },
    }])]), 10 / 60);
    expect(op.fillRule).toBe("evenodd");
    expect(op.segs.filter((segment) => segment[0] === "M")).toHaveLength(2);
    expect(op.fill).toMatchObject({ type: "linear", stops: [{ offset: 0, color: [0.5, 0.5, 0, 1] }, { offset: 1, color: [0, 0, 1, 1] }] });
  });

  it("reports independent paint-component eases when Wisp needs one color ease", () => {
    const color = { a: 1, k: [
      { t: 0, s: [1, 0, 0], o: { x: [0.2, 0.5, 0.2], y: [0, 0, 0] }, i: { x: 0.8, y: 1 } },
      { t: 60, s: [0, 1, 0] },
    ] };
    const { warnings } = converted(composition([layer(1, "Paint", [rect(), { ...fill([0, 0, 0]), c: color }])]));
    expect(warnings).toMatchObject([{ code: "LOTTIE_PAINT_EASE", layer: "Paint", path: "/layers/0/shapes/1/c" }]);
  });

  it("reports unsupported gradient strokes and incompatible path topology", () => {
    const input = composition([layer(1, "Stroke layer", [
      { ty: "sh", ks: { a: 1, k: [{ t: 0, s: [contour(8)] }, { t: 20, s: [{ ...contour(8), c: true }] }] } },
      { ty: "gs" }, stroke,
    ])]);
    const { warnings } = converted(input);
    expect(warnings).toMatchObject([
      { code: "LOTTIE_GRADIENT_STROKE", layer: "Stroke layer" }, { code: "LOTTIE_PATH_TOPOLOGY", layer: "Stroke layer" },
    ]);
    expect(strokes(input)).toHaveLength(0);
  });
});

describe("bounded import sampling", () => {
  function atThirds(doc: ReturnType<typeof converted>["doc"], seconds: number) {
    const player = createInstance(doc);
    for (let i = 0; i < 5; i++) player.advance(seconds / 5);
    return player;
  }
  const keyed = (a: number, b: number) => ({ a: 1, k: [{ t: 0, s: [a] }, { t: 60, s: [b] }] });
  const star = (rotation: object, points = prop(5)) => ({ ty: "sr", nm: "star", sy: 1, d: 1, pt: points, p: prop([40, 40]), r: rotation, or: prop(30), ir: prop(14), os: prop(35), is: prop(25) });

  it("stays close to independently integrated arc-length position at off-grid points", () => {
    const input = composition([layer(1, "Curve", [rect(), fill([1, 0, 0])], { ks: { p: { a: 1, k: [
      { t: 0, s: [10, 50], to: [20, -65], ti: [-20, -55] }, { t: 60, s: [90, 50] },
    ] } } })]);
    const { doc, warnings } = converted(input);
    expect(warnings).toMatchObject([{ code: "LOTTIE_SPATIAL_SAMPLED", layer: "Curve" }]);
    const knots = doc.clips!.playback.tracks!["Curve.x"] as Array<{ t: number }>;
    expect(knots.length).toBeGreaterThan(8);
    expect(knots.length).toBeLessThan(120);
    const samples: [number, number, number][] = [[10, 50, 0]];
    for (let i = 1; i <= 8000; i++) {
      const u = i / 8000, v = 1 - u;
      const x = 10 * v ** 3 + 90 * u ** 3 + 90 * v ** 2 * u + 210 * v * u ** 2;
      const y = 50 * (v ** 3 + u ** 3) - 45 * v ** 2 * u - 15 * v * u ** 2;
      const [px, py, d] = samples.at(-1)!;
      samples.push([x, y, d + Math.hypot(x - px, y - py)]);
    }
    const length = samples.at(-1)![2];
    let worst = 0;
    for (let i = 1; i <= 79; i++) {
      const time = i / 80.17;
      const desired = length * time;
      const j = samples.findIndex((p) => p[2] >= desired);
      const [ax, ay, ad] = samples[j - 1], [bx, by, bd] = samples[j];
      const u = (desired - ad) / (bd - ad);
      const player = atThirds(doc, time);
      worst = Math.max(worst, Math.hypot(Number(player.value("Curve.x")) - (ax + (bx - ax) * u),
        Number(player.value("Curve.y")) - (ay + (by - ay) * u)));
    }
    expect(worst).toBeLessThan(0.16);
  });

  it("samples the rotating polystar through off-grid and extreme poses within its key budget", () => {
    const { doc, warnings } = converted(composition([layer(1, "Orbit", [star(keyed(0, 270)), fill([0.9, 0, 0.3])])]));
    expect(warnings).toMatchObject([{ code: "LOTTIE_POLYSTAR_SAMPLED", layer: "Orbit" }]);
    const keys = doc.clips!.playback.tracks!["star.d"] as Array<{ t: number }>;
    expect(keys.length).toBeGreaterThan(8);
    expect(keys.length).toBeLessThan(150);
    for (const time of [0, 0.017, 0.1319, 0.274, 0.4321, 0.678, 0.961, 1]) {
      const op = atThirds(doc, time).displayList().ops.find((op) => op.op === "path");
      expect(op?.segs[0]?.[0]).toBe("M");
      const heading = (270 * time - 90) * Math.PI / 180;
      expect(Math.hypot(Number(op?.segs[0]?.[1]) - (40 + 30 * Math.cos(heading)), Number(op?.segs[0]?.[2]) - (40 + 30 * Math.sin(heading)))).toBeLessThan(0.16);
    }
  });

  it("reports changing topology and exhausted sampling, and rejects excessive source key counts", () => {
    const layers = [layer(1, "Variable", [star(prop(0), keyed(4, 5)), fill([1, 0, 0])]),
      layer(2, "Too fast", [star(keyed(0, 10_000_000)), fill([1, 0, 0])])];
    expect(converted(composition(layers)).warnings).toMatchObject([
      { code: "LOTTIE_POLYSTAR_BUDGET", layer: "Too fast" }, { code: "LOTTIE_POLYSTAR_TOPOLOGY", layer: "Variable" },
    ]);
    const overLimit = { a: 1, k: Array.from({ length: 10_001 }, (_, i) => ({ t: i, s: [i] })) };
    const result = importLottie(composition([layer(1, "Too many keys", [star(overLimit), fill([1, 0, 0])])]));
    expect(result.doc).toBeUndefined();
    expect(result.diagnostics[0]).toMatchObject({ code: "LOTTIE_INPUT", message: expect.stringContaining("10000") });
  });

  it("never throws or emits invalid Wisp for a seeded mix of malformed source values", () => {
    let seed = 0x735731da;
    const choose = (max: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % max; };
    const values = [null, -1, 1e100, true, "constructor", [], { a: 1, k: [null] }, { a: 0, k: ["x", null] }, JSON.parse('{"__proto__":{"a":1},"constructor":0}')];
    const targets = ["p", "s", "r", "ks", "pt", "it", "c", "o", "g", "ty"];
    for (let i = 0; i < 500; i++) {
      const shape = { ...[rect(), star(prop(0)), { ty: "gr", it: [] }, { ty: "sh", ks: prop(null) }][choose(4)], [targets[choose(targets.length)]]: values[choose(values.length)] };
      const result = importLottie(composition([layer(1, `seed${seed}`, [shape, fill([1, 1, 0])])]));
      if (result.doc) expect(parse(JSON.stringify(result.doc, null, 2) + "\n").doc).toBeDefined();
      else expect(result.diagnostics[0]).toMatchObject({ severity: "error", code: expect.any(String), path: expect.any(String) });
    }
  });
});

describe("composition, clipping and markers", () => {
  const key = (t: number, x: number) => ({ t, s: [x, 0] });
  const motion = { p: { a: 1, k: [key(0, 0), key(60, 60)] } };
  const placed = (ind: number, refId: string, data = {}) => ({ ind, ty: 0, nm: `Placement ${ind}`, refId, w: 36, h: 28, ...data });
  const sprite = layer(1, "Travel", [rect(), fill([1, 0, 0])], { ks: motion, ip: 5, op: 55 });
  const makePlayer = (doc: NonNullable<ReturnType<typeof importLottie>["doc"]>, seconds: number) => {
    const player = createInstance(doc);
    while (seconds > 0.25) { player.advance(0.25); seconds -= 0.25; }
    player.advance(seconds);
    return player;
  };

  it("uses a fresh local clock per nested placement and its own rectangular viewport", () => {
    const assets = [{ id: "nested", layers: [placed(1, "sprite", { ip: 4, st: 4 })] }, { id: "sprite", layers: [sprite] }];
    const { doc, warnings } = converted(composition([placed(1, "nested", { ip: 10, st: 10, sr: 2, ks: { p: prop([10, 5]) } }), placed(2, "sprite")], { assets }));
    expect(warnings).toEqual([]);
    const ops = makePlayer(doc, 28 / 60).displayList().ops;
    const paths = ops.filter((op) => op.op === "path");
    expect(paths.map((op) => op.transform[4])).toEqual([28, 15]);
    const clips = ops.filter((op) => op.op === "clip");
    expect(clips.length).toBe(3);
    expect(clips.at(-1)?.transform.slice(4)).toEqual([10, 5]);
    expect(makePlayer(doc, 18.999 / 60).displayList().ops.filter((op) => op.op === "path")).toHaveLength(1);
  });

  it("maps an affine remap across its placement and reports a nonlinear fallback", () => {
    const assets = [{ id: "sprite", layers: [sprite] }];
    const tm = { a: 1, k: [{ t: 10, s: [0] }, { t: 60, s: [1] }] };
    const { doc } = converted(composition([placed(1, "sprite", { ip: 10, st: 9, sr: 0.5, tm })], { assets }));
    expect(makePlayer(doc, 35 / 60).value("Travel.x")).toBeCloseTo(30, 8);
    const curved = { a: 1, k: [{ t: 10, s: [0], o: { x: 0.4, y: 0 }, i: { x: 0.6, y: 1 } }, { t: 60, s: [1] }] };
    expect(converted(composition([placed(1, "sprite", { ip: 10, tm: curved })], { assets })).warnings)
      .toMatchObject([{ code: "LOTTIE_TIME_REMAP", path: "/layers/0/tm", layer: "Placement 1" }]);
  });

  it("rejects missing and cyclic asset links without emitting a document", () => {
    for (const assets of [[], [{ id: "loop", layers: [placed(1, "loop")] }]]) {
      expect(importLottie(composition([placed(1, "loop")], { assets }))).toMatchObject({ diagnostics: [{ code: "LOTTIE_INPUT", message: expect.stringContaining("missing or cyclic") }] });
    }
  });

  it("clips to an opaque animated mask in layer space, and reports additive union", () => {
    const contour = (x: number) => ({ c: true, i: [[0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0]], v: [[x, 2], [24, 2], [24, 28]] });
    const mask = { mode: "a", inv: false, pt: { a: 1, k: [{ t: 0, s: [contour(2)] }, { t: 60, s: [contour(8)] }] }, o: prop(100), x: prop(0) };
    const shapes = [rect(), fill([1, 0, 0])];
    const { doc, warnings } = converted(composition([layer(1, "Masked", shapes, { ks: { p: prop([10, 4]) }, masksProperties: [mask] })]));
    expect(warnings).toEqual([]);
    const player = makePlayer(doc, 0.5);
    const clip = player.displayList().ops.find((op) => op.op === "clip");
    expect(clip?.transform.slice(4)).toEqual([10, 4]);
    expect(clip?.segs[0]).toEqual(["M", 5, 2]);
    const loss = converted(composition([layer(1, "Masked", shapes, { masksProperties: [mask, mask] })])).warnings;
    expect(loss.map(({ code, path, layer }) => ({ code, path, layer }))).toEqual([0, 1].map((i) => ({ code: "LOTTIE_MASK", path: `/layers/0/masksProperties/${i}`, layer: "Masked" })));
  });

  it("uses a single opaque alpha silhouette as world-space clip geometry", () => {
    const source = layer(1, "Silhouette", [rect(), fill([1, 0, 0])], { td: 1, ks: { p: prop([12, 8]) } });
    const target = layer(2, "Target", [rect(), fill([0, 0, 1])], { tt: 1, tp: 1, ks: { p: prop([10, 5]) } });
    const { doc, warnings } = converted(composition([source, target]));
    expect(warnings).toEqual([]);
    const ops = makePlayer(doc, 0.5).displayList().ops;
    expect(ops.filter((op) => op.op === "path")).toHaveLength(1);
    expect(ops.find((op) => op.op === "clip")?.transform.slice(4)).toEqual([12, 8]);
    expect(converted(composition([source, { ...target, tt: 2 }])).warnings).toMatchObject([
      { code: "LOTTIE_MATTE", path: "/layers/1/tt", layer: "Target" },
      { code: "LOTTIE_MATTE_SOURCE", path: "/layers/0", layer: "Silhouette" },
    ]);
  });

  it("slices markers through eased segments, disambiguates names and emits point events", () => {
    const p = { a: 1, k: [{ ...key(0, 0), o: { x: 0.25, y: 0 }, i: { x: 0.75, y: 1 } }, key(60, 60)] };
    const { doc, warnings } = converted(composition([layer(1, "Travel", [rect(), fill([1, 0, 0])], { ks: { p } })], { markers: [
      { cm: "half run", tm: 12, dr: 30 }, { cm: '{"name":"half run"}', tm: 16, dr: 12 }, { cm: "beat", tm: 9, dr: 0 },
    ] }));
    expect(Object.keys(doc.clips!)).toEqual(["playback", "marker_half_run", "marker_half_run_2"]);
    expect(doc.clips!.marker_half_run.duration).toBeCloseTo(0.5, 12);
    expect(doc.clips!.playback.events).toEqual([{ t: 0.15, name: "marker_beat" }]);
    expect(warnings).toMatchObject([{ code: "LOTTIE_MARKER", path: "/markers/2" }]);
    const marker = createInstance(doc);
    marker.forceState("main", "marker_half_run");
    marker.advance(0);
    expect(marker.value("Travel.x")).toBeCloseTo(Number(makePlayer(doc, 0.2).value("Travel.x")), 6);
    marker.advance(0.22);
    expect(marker.value("Travel.x")).toBeCloseTo(Number(makePlayer(doc, 0.42).value("Travel.x")), 4);
  });
});

describe("dotLottie archives", () => {
  const fixture = (version: number) => readFileSync(new URL(`../lottie/fixtures/dotlottie-v${version}.lottie`, import.meta.url));
  it.each([1, 2])("imports v%i defaults and permits explicit animation selection", async (version) => {
    const dir = mkdtempSync(join(tmpdir(), "wisp-dotlottie-"));
    const input = join(dir, "fixture.lottie"), output = join(dir, "out.wisp.json");
    try {
      writeFileSync(input, fixture(version));
      const lines: string[] = [];
      const call = (...extra: string[]) => run(["import", "lottie", input, "-o", output, "--json", ...extra], (line) => lines.push(line));
      expect(await call()).toBe(0);
      const raw = readFileSync(new URL("../lottie/fixtures/fractional-clock.json", import.meta.url), "utf8");
      expect(JSON.parse(readFileSync(output, "utf8"))).toEqual(JSON.parse(JSON.stringify(importLottie(raw).doc)));
      expect(JSON.parse(lines[0])).toMatchObject({ animationId: "clock", warnings: [expect.objectContaining({ code: "LOTTIE_PACKAGE_ANIMATION" }), ...(version === 2 ? [expect.objectContaining({ code: "LOTTIE_PACKAGE_METADATA" })] : [])] });
      expect(await call("--animation", "fallback")).toBe(0);
      expect(JSON.parse(readFileSync(output, "utf8")).artboard.width).toBe(32);
      expect(await call("--animation", "missing")).toBe(1);
      expect(JSON.parse(readFileSync(output, "utf8")).artboard.width).toBe(32);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("rejects truncated archives, traversal paths, inconsistent metadata and size overruns", async () => {
    const { unpackLottie } = await import("../../src/cli/lottie/dotlottie.ts");
    const zip = fixture(2);
    const end = zip.length - 22;
    const directory = zip.readUInt32LE(end + 16);
    const traverse = Buffer.from(zip);
    traverse[30] = 47;
    traverse[directory + 46] = 47;
    const corrupt = Buffer.from(zip);
    corrupt[directory + 16] ^= 1;
    const oversized = Buffer.from(zip);
    oversized.writeUInt32LE(128 * 1024 * 1024, directory + 24);
    for (const [bad, reason] of [[zip.subarray(0, end), "end-of-directory"], [traverse, "unsafe or duplicate"], [corrupt, "metadata disagree"], [oversized, "expanded budget"]] as const) {
      expect(() => unpackLottie(bad)).toThrow(reason);
    }
    const badCrc = Buffer.from(zip);
    badCrc[directory + 16] ^= 1;
    badCrc[14] ^= 1;
    expect(() => unpackLottie(badCrc)).toThrow("checksum mismatch");
  });
});
