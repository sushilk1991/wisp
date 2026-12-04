import { expect, it, vi } from "vitest";
import { importLottie } from "../../src/cli/import-lottie.ts";

// Exercise the real reservation and validation paths with a small amount of geometry.
vi.mock("../../src/core/limits.ts", async (load) => ({
  ...await load<typeof import("../../src/core/limits.ts")>(),
  MAX_TOTAL_PATH_SEGS: 32,
}));

const prop = (k: unknown) => ({ a: 0, k });
const fill = { ty: "fl", c: prop([0.4, 0.2, 0.6]), o: prop(100) };
const root = { w: 80, h: 80, fr: 30, ip: 0, op: 30 };
const layer = { nm: "Tile", ty: 4 };
const outline = (x: number) => ({
  v: [[x, 0], [40, 0], [40, 40]], i: [[0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0]], c: true,
});

function expectInputRejection(input: unknown, path: RegExp, message: RegExp): void {
  const start = performance.now();
  const result = importLottie(JSON.stringify(input));
  expect(performance.now() - start).toBeLessThan(2_000);
  expect(result.doc).toBeUndefined();
  expect(result.diagnostics).toEqual([
    expect.objectContaining({ severity: "error", code: "LOTTIE_INPUT", path: expect.stringMatching(path), message: expect.stringMatching(message) }),
  ]);
}

it("charges duration markers for sliced path keys", () => {
  const shape = { ty: "sh", ks: { a: 1, k: [{ t: 0, s: [outline(0)] }, { t: 30, s: [outline(20)] }] } };
  const source = { ...root, layers: [{ ...layer, shapes: [shape, fill] }] };
  const markers = [1, 2, 3].map((tm) => ({ tm, dr: 4 }));
  expect(importLottie(JSON.stringify({ ...source, markers: markers.slice(0, 1) })).doc).toBeDefined();
  expectInputRejection({ ...source, markers }, /^\/markers\/2$/, /expanded path segments/);
});

