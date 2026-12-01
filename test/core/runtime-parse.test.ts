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
