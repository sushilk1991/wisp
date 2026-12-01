import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, it, expect } from "vitest";
import { createInstance, parse } from "../../src/core/index.ts";
import { importLottie } from "../../src/cli/import-lottie.ts";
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

  it.each([
    ["{", ""], ["null", ""], [composition([], { w: 100_000 }), "/w"],
    [composition([null]), "/layers/0"], [composition([layer(1, "A", [], { parent: 1 })]), "/layers/0/parent"],
    [composition([layer(1, "A", [rect(), { ty: "fl", c: prop(null) }])]), "/layers/0/shapes/1/c"],
  ])("rejects malformed or invalid input %#", (source, path) => {
    const result = importLottie(source);
    expect(result.doc).toBeUndefined();
    expect(result.diagnostics).toMatchObject([{ code: "LOTTIE_INPUT", path, severity: "error" }]);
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
