import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { importLottie } from "../../src/cli/import-lottie.ts";
import { run } from "../../src/cli/main.ts";
import { parse } from "../../src/core/index.ts";
import { MAX_TREE_DEPTH } from "../../src/core/limits.ts";

function seeded(seed: number) {
  return (count: number) => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) % count;
  };
}

const prop = (k: unknown) => ({ a: 0, k });
const shape = {
  nm: "Tile", ty: 4, ind: 1, ip: 0, op: 31, ks: { o: prop(100) },
  shapes: [
    { ty: "rc", p: prop([20, 20]), s: prop([24, 24]), r: prop(0) },
    { ty: "fl", c: prop([0.4, 0.2, 0.6]), o: prop(100) },
  ],
};
const root = { w: 80, h: 80, fr: 30, ip: 0, op: 31, layers: [shape] };
const precomp = {
  ...root, assets: [{ id: "asset", layers: [shape] }],
  layers: [{ nm: "Placement", ty: 0, ind: 1, w: 80, h: 80, refId: "asset", sr: 1, tm: prop(0) }],
};
const mask = { mode: "a", inv: false, pt: prop({ v: [[0, 0], [40, 0], [40, 40]], i: [[0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0]], c: true }), o: prop(100), x: prop(0) };
const masked = { ...root, layers: [{ ...shape, masksProperties: [mask] }] };
const marked = { ...root, markers: [{ cm: "beat", tm: 4, dr: 5 }] };

it("rejects mask stacks at the expanded tree depth limit", () => {
  const input = (count: number) => JSON.stringify({
    ...root, layers: [{ ...shape, masksProperties: Array.from({ length: count }, () => ({ ...mask, mode: "i" })) }],
  });
  expect(importLottie(input(MAX_TREE_DEPTH - 2)).doc).toBeDefined();
  const start = performance.now();
  const result = importLottie(input(MAX_TREE_DEPTH - 1));
  expect(performance.now() - start).toBeLessThan(2_000);
  expect(result.doc).toBeUndefined();
  expect(result.diagnostics).toEqual([
    expect.objectContaining({
      severity: "error", code: "LOTTIE_INPUT", path: "/layers/0/masksProperties", message: expect.stringContaining("depth limit"),
    }),
  ]);
});

const values = [undefined, null, false, true, "constructor", 0, -1, 1e100, "", [], [null], { a: 1, k: [null] }, { a: 0, k: ["bad"] }];
const mutationGroups = [
  { name: "layers", doc: root, fields: ["layers", ...["ty", "ind", "parent", "ip", "op", "ks", "ks/o", "shapes", "ef"].map((p) => `layers/0/${p}`)] },
  { name: "precomps", doc: precomp, fields: ["assets", ...["refId", "w", "h", "sr", "tm", "tm/k"].map((p) => `layers/0/${p}`), "assets/0/id", "assets/0/layers", "assets/0/layers/0/parent"] },
  { name: "masks", doc: masked, fields: ["layers/0/masksProperties", ...["mode", "inv", "pt", "pt/k/v", "pt/k/i", "pt/k/o", "o", "x"].map((p) => `layers/0/masksProperties/0/${p}`)] },
  { name: "markers", doc: marked, fields: ["markers", "markers/0", ...["tm", "dr", "cm"].map((p) => `markers/0/${p}`)] },
];

it.each(mutationGroups)("returns structured results for 100 seeded mutations of $name", ({ name, doc, fields }) => {
  const choose = seeded(0x12fdde4e);
  expect(importLottie(JSON.stringify(doc)).doc).toBeDefined();
  let rejected = 0;
  for (let i = 0; i < 100; i++) {
    const input = structuredClone(doc);
    const keys = fields[choose(fields.length)].split("/");
    const target = keys.slice(0, -1).reduce<unknown>((value, key) => (value as Record<string, unknown>)[key], input);
    (target as Record<string, unknown>)[keys.at(-1)!] = values[choose(values.length)];
    const result = importLottie(JSON.stringify(input));
    if (result.doc) expect(parse(result.doc).doc).toBeDefined();
    else {
      rejected++;
      expect(result.diagnostics[0], `${name} mutation ${i} at /${keys.join("/")}`).toMatchObject({ severity: "error", code: expect.stringMatching(/^(?:LOTTIE_INPUT|E\d+)$/), path: expect.any(String) });
    }
  }
  expect(rejected).toBeGreaterThan(0);
  expect(rejected).toBeLessThan(100);
});

it("returns structured CLI results for 120 seeded dotLottie ZIP mutations", async () => {
  const zip = readFileSync(new URL("../lottie/fixtures/dotlottie-v2.lottie", import.meta.url));
  const end = zip.length - 22, dir = zip.readUInt32LE(end + 16);
  const ranges = [[0, 30], [30, dir], [dir, dir + 46], [dir + 46, end], [end, zip.length]];
  const choose = seeded(0x5cfe201f);
  const folder = mkdtempSync(join(tmpdir(), "wisp-lottie-fuzz-"));
  const source = join(folder, "input.lottie"), output = join(folder, "output.wisp.json");
  let rejected = 0;
  try {
    for (let i = 0; i < 120; i++) {
      const bytes = Buffer.from(zip);
      const range = ranges[i % 6];
      if (range) bytes[range[0] + choose(range[1] - range[0])] ^= 1 << choose(8);
      writeFileSync(source, range ? bytes : bytes.subarray(0, choose(bytes.length)));
      rmSync(output, { force: true });
      const lines: string[] = [];
      const exit = await run(["import", "lottie", source, "-o", output, "--json"], (line) => lines.push(line));
      const result = JSON.parse(lines[0]);
      if (exit === 0) {
        expect(result.ok).toBe(true);
        expect(parse(readFileSync(output, "utf8")).doc).toBeDefined();
      } else {
        rejected++;
        expect(exit).toBe(1);
        expect(existsSync(output)).toBe(false);
        expect(result.diagnostics[0], `archive mutation ${i}`).toMatchObject({ severity: "error", code: "LOTTIE_INPUT", path: expect.any(String) });
      }
    }
    expect(rejected).toBeGreaterThan(0);
    expect(rejected).toBeLessThan(120);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
