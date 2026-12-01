import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createInstance, parse } from "../../src/core/index.ts";
import { parseRuntime } from "../../src/core/runtime-parse.ts";
import { featuresForRevision, type SpecRevision } from "../fuzz/features.ts";
import { generateCase } from "../fuzz/gen.ts";
import { compareValues } from "../fuzz/compare.ts";

function findExampleDocs(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) findExampleDocs(full, out);
    else if (name.endsWith(".wisp.json")) out.push(full);
  }
  return out.sort();
}

const ALL_REVISIONS: SpecRevision[] = [
  "0.1.4",
  "0.1.5",
  "0.1.6",
  "0.1.7",
  "0.1.8",
  "0.1.9",
  "0.2",
  "0.2.1",
  "0.2.2",
  "0.2.5",
  "0.3.0",
];

/**
 * The player's parser checks a rig's shape and limits, not its sense: a skin whose bones are not one
 * tree, an ik over three bones, weights with the wrong rows. parse() rejects each of these; the
 * player may accept them, and then the engine has to skip the skin or the constraint and keep playing.
 */
describe("parseRuntime: a rig that makes no sense is skipped, never a crash (SPEC §22)", () => {
  const stroke = { fill: null, stroke: { color: "#000", width: 20, cap: "round", join: "round" } };
  const run = { id: "t", type: "bones", points: [[20, 60], [50, 60], [80, 60], [110, 60]] };
  const base = (over: Record<string, unknown> = {}) => ({
    wisp: "0.1", name: "rig", artboard: { width: 200, height: 120 },
    nodes: [
      { id: "p", type: "path", d: "M 20 60 L 110 60", ...stroke, skin: { bones: ["t"] } },
      run,
      { id: "dot", type: "ellipse", cx: 0, cy: 0, x: 150, y: 30, rx: 4, ry: 4, fill: "#000" },
    ],
    clips: { sway: { duration: 1, loop: "loop", tracks: { "t1.rotation": [{ t: 0, v: 0 }, { t: 0.5, v: 40 }, { t: 1, v: 0 }] } } },
    machine: { layers: [{ name: "m", initial: "s", states: { s: { clip: "sway" } } }] },
    ...over,
  });
  const skin = (s: Record<string, unknown>) => base({ nodes: [{ id: "p", type: "path", d: "M 20 60 L 110 60", ...stroke, skin: s }, run, base().nodes[2]] });
  const xy = { x: "pointer.x", y: "pointer.y" };
  const cases: [string, unknown][] = [
    ["a skin that lists a bone twice", skin({ bones: ["t1", "t1"] })],
    ["a skin that lists a child before its parent", skin({ bones: ["t2", "t1"] })],
    ["a skin that skips a bone of the chain", skin({ bones: ["t1", "t3"] })],
    ["a skin that names a node that is not a bone", skin({ bones: ["dot"] })],
    ["a skin that names nothing that exists", skin({ bones: ["nope"] })],
    ["weights with too few rows", skin({ bones: ["t"], weights: [[1, 0, 0]] })],
    ["weights with too few columns", skin({ bones: ["t"], weights: Array.from({ length: 40 }, () => [1]) })],
    ["an ik over three bones", base({ constraints: [{ type: "ik", bones: ["t"], target: xy }] })],
    ["an ik over bones that are not parent and child", base({ constraints: [{ type: "ik", bones: ["t1", "t3"], target: xy }] })],
    ["two iks on one bone", base({ constraints: [{ type: "ik", bones: ["t1", "t2"], target: xy }, { type: "ik", bones: ["t2", "t3"], target: xy }] })],
    ["an ik that aims at its own bone", base({ constraints: [{ type: "ik", bones: ["t1", "t2"], target: "t2" }] })],
    ["an ik that aims at a node that does not exist", base({ constraints: [{ type: "ik", bones: ["t1", "t2"], target: "nope" }] })],
    ["an ik with no bones", base({ constraints: [{ type: "ik", bones: [], target: xy }] })],
    ["a follow over bones that are not a chain", base({ constraints: [{ type: "follow", bones: ["t1", "t3"], spring: { smooth: 0.1 } }] })],
    ["a wave over bones in the wrong order", base({ constraints: [{ type: "wave", bones: ["t2", "t1"], amp: 5, freq: 1 }] })],
    ["a wave over a node that is not a bone", base({ constraints: [{ type: "wave", bones: ["dot"], amp: 5, freq: 1 }] })],
  ];

  const allFinite = (v: unknown): boolean =>
    typeof v === "number" ? Number.isFinite(v) : Array.isArray(v) ? v.every(allFinite) : v !== null && typeof v === "object" ? Object.values(v).every(allFinite) : true;

  it.each(cases)("%s: parse() rejects it; the player plays on", (_name, raw) => {
    expect(parse(raw).doc, "parse() should reject this document").toBeUndefined();
    const rt = parseRuntime(raw);
    if (!rt.doc) return; // the player's parser may reject it too
    const inst = createInstance(rt.doc, { seed: 1 });
    inst.pointerMove(150, 30);
    for (let i = 0; i < 90; i++) {
      inst.advance(1 / 60);
      if (i === 30) inst.pointerMove(40, 100);
    }
    const list = inst.displayList();
    expect(list.ops.length).toBeGreaterThan(0);
    expect(allFinite(list.ops)).toBe(true);
  });

  it("the valid form of the same rig still parses the same through both parsers", () => {
    const raw = base({ constraints: [{ type: "ik", bones: ["t1", "t2"], bend: 1, target: "dot" }, { type: "wave", bones: ["t"], amp: 3, freq: 1 }] });
    const full = parse(raw), rt = parseRuntime(raw);
    expect(full.doc).toBeDefined();
    expect(rt.diagnostics).toEqual([]);
    const a = createInstance(full.doc!, { seed: 1 }), b = createInstance(rt.doc!, { seed: 1 });
    for (let i = 0; i < 30; i++) { a.advance(1 / 60); b.advance(1 / 60); }
    const diff = compareValues(a.displayList(), b.displayList(), 1e-12);
    expect(diff.structuralDifferences + diff.numericDifferences).toBe(0);
  });

  it("still enforces the limits: bones in a skin, constraints in a scope, parts of a skinned path (E170)", () => {
    const codes = (raw: unknown) => parseRuntime(raw).diagnostics.map((d) => d.code);
    const many = { id: "m", type: "bones", points: Array.from({ length: 34 }, (_, i) => [i * 5, 0]) };
    expect(codes(base({ nodes: [{ id: "p", type: "path", d: "M 0 0 L 165 0", ...stroke, skin: { bones: ["m"] } }, many, run] }))).toContain("E170");
    expect(codes(base({ constraints: Array.from({ length: 257 }, () => ({ type: "wave", bones: ["t"], amp: 1, freq: 1 })) }))).toContain("E170");
    let d = "M 0 0";
    for (let i = 1; i <= 400; i++) d += ` L ${i % 2 ? 1000 : 0} ${i}`;
    expect(codes(base({ nodes: [{ id: "p", type: "path", d, ...stroke, skin: { bones: ["t"], detail: 1 } }, run] }))).toContain("E170");
    // And the shapes the engine relies on.
    expect(codes(base({ nodes: [{ id: "b", type: "bone", from: [0, 0], to: [0, 0] }] }))).toContain("E201");
    expect(codes(base({ constraints: [{ type: "follow", bones: ["t"] }] }))).toContain("E103");
    expect(codes(base({ constraints: [{ type: "ik", bones: ["t1", "t2"], target: 5 }] }))).toContain("E206");
  });
});

describe("parseRuntime (SPEC 0.2.5 parity)", () => {
  it("accepts every examples/**/*.wisp.json and produces the same initial displayList as parse()", () => {
    const files = findExampleDocs("examples");
    expect(files.length).toBeGreaterThanOrEqual(40);

    for (const file of files) {
      const text = readFileSync(file, "utf8");
      const full = parse(text);
      expect(full.doc, `full parse failed on ${file}`).toBeDefined();

      const rt = parseRuntime(text);
      expect(rt.diagnostics, `parseRuntime diagnostics on ${file}`).toEqual([]);
      expect(rt.doc, `parseRuntime rejected ${file}`).toBeDefined();

      const dlFull = createInstance(full.doc!, { seed: 1 }).displayList();
      const dlRt = createInstance(rt.doc!, { seed: 1 }).displayList();
      const diff = compareValues(dlFull, dlRt, 1e-12);
      expect(
        diff.structuralDifferences + diff.numericDifferences,
        `initial displayList mismatch on ${file}: ${JSON.stringify(diff.samples)}`,
      ).toBe(0);
    }
  });

  it("accepts every valid fuzzer document across all spec revisions and matches parse() initial displayList", () => {
    const casesPerLevel = 20;
    let checked = 0;
    for (const rev of ALL_REVISIONS) {
      const feats = featuresForRevision(rev);
      for (let i = 1; i <= casesPerLevel; i++) {
        const seed = i * 31 + rev.length;
        const { doc, script } = generateCase(seed, feats);
        const text = JSON.stringify(doc);
        const full = parse(text);
        if (!full.doc) continue;

        const rt = parseRuntime(text);
        expect(rt.doc, `parseRuntime rejected valid ${rev} seed=${seed}: ${JSON.stringify(rt.diagnostics)}`).toBeDefined();

        const dlFull = createInstance(full.doc, { seed: script.seed }).displayList();
        const dlRt = createInstance(rt.doc!, { seed: script.seed }).displayList();
        const diff = compareValues(dlFull, dlRt, 1e-9);
        expect(
          diff.structuralDifferences + diff.numericDifferences,
          `displayList mismatch on ${rev} seed=${seed}: ${JSON.stringify(diff.samples)}`,
        ).toBe(0);
        checked++;
      }
    }
    expect(checked).toBe(ALL_REVISIONS.length * casesPerLevel);
  });

  it("enforces 0.2.1/0.2.2 component & string-input errors and limits", () => {
    const base = { wisp: "0.1", name: "check", artboard: { width: 200, height: 200 } };

    // E190: unknown component
    const e190 = parseRuntime({ ...base, nodes: [{ id: "a", type: "instance", of: "missing" }] });
    expect(e190.doc).toBeUndefined();
    expect(e190.diagnostics.some((d) => d.code === "E190")).toBe(true);

    // E191: component cycle (even unplaced)
    const cycle = parseRuntime({
      ...base,
      components: {
        a: { nodes: [{ id: "ib", type: "instance", of: "b" }] },
        b: { nodes: [{ id: "ia", type: "instance", of: "a" }] },
      },
      nodes: [],
    });
    expect(cycle.doc).toBeUndefined();
    expect(cycle.diagnostics.some((d) => d.code === "E191")).toBe(true);

    // E191: component nesting depth > 4
    const deep = parseRuntime({
      ...base,
      components: {
        c1: { nodes: [{ id: "i2", type: "instance", of: "c2" }] },
        c2: { nodes: [{ id: "i3", type: "instance", of: "c3" }] },
        c3: { nodes: [{ id: "i4", type: "instance", of: "c4" }] },
        c4: { nodes: [{ id: "i5", type: "instance", of: "c5" }] },
        c5: { nodes: [{ id: "r", type: "rect", width: 10, height: 10, fill: "#fff" }] },
      },
      nodes: [{ id: "root", type: "instance", of: "c1" }],
    });
    expect(deep.doc).toBeUndefined();
    expect(deep.diagnostics.some((d) => d.code === "E191")).toBe(true);

    // E170: > 1,000 expanded instances
    const manyInstances = parseRuntime({
      ...base,
      components: {
        leaf: { nodes: [{ id: "r", type: "rect", width: 4, height: 4, fill: "#fff" }] },
        row: {
          nodes: Array.from({ length: 40 }, (_, i) => ({ id: `l${i}`, type: "instance", of: "leaf" })),
        },
      },
      nodes: Array.from({ length: 30 }, (_, i) => ({ id: `r${i}`, type: "instance", of: "row" })),
    });
    expect(manyInstances.doc).toBeUndefined();
    expect(manyInstances.diagnostics.some((d) => d.code === "E170")).toBe(true);

    // E192: unknown and wrongly typed instance input
    const e192 = parseRuntime({
      ...base,
      components: {
        chip: {
          nodes: [{ id: "r", type: "rect", width: 10, height: 10, fill: "#fff" }],
          machine: {
            inputs: { on: { type: "bool", default: false } },
            layers: [{ name: "m", initial: "a", states: { a: {} } }],
          },
        },
      },
      nodes: [{ id: "c", type: "instance", of: "chip", inputs: { nope: 1, on: 42 } }],
    });
    expect(e192.doc).toBeUndefined();
    expect(e192.diagnostics.filter((d) => d.code === "E192").length).toBe(2);

    // E193: targeting inside an instance with "/"
    const e193 = parseRuntime({
      ...base,
      components: {
        chip: { nodes: [{ id: "r", type: "rect", width: 10, height: 10, fill: "#fff" }] },
      },
      nodes: [{ id: "c", type: "instance", of: "chip" }],
      bindings: [{ target: "c/r.x", expr: "1" }],
    });
    expect(e193.doc).toBeUndefined();
    expect(e193.diagnostics.some((d) => d.code === "E193")).toBe(true);

    // E170 & E103 on string inputs
    const strLimits = parseRuntime({
      ...base,
      nodes: [],
      machine: {
        inputs: {
          tooLong: { type: "string", maxLength: 5000 },
          badDefault: { type: "string", default: 123 },
        },
        layers: [{ name: "m", initial: "a", states: { a: {} } }],
      },
    });
    expect(strLimits.doc).toBeUndefined();
    expect(strLimits.diagnostics.some((d) => d.code === "E170")).toBe(true);
    expect(strLimits.diagnostics.some((d) => d.code === "E103")).toBe(true);

    // E103 on text.maxWidth <= 0 (0.2.5)
    for (const badWidth of [0, -12]) {
      const badMaxW = parseRuntime({
        ...base,
        fonts: { ui: { data: "" } },
        nodes: [{ id: "t", type: "text", text: "Hi", font: "ui", size: 20, maxWidth: badWidth, fill: "#fff" }],
      });
      expect(badMaxW.doc).toBeUndefined();
      expect(badMaxW.diagnostics.some((d) => d.code === "E103" && d.path === "/nodes/0/maxWidth")).toBe(true);
    }
  });
});
