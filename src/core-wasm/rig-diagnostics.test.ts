import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { lint as lintReference, parse as parseReference } from "../core/index.ts";
import type { EllipseNode, WispDoc } from "../core/types.ts";
import { initWispWasm, lint, parse } from "./index.ts";

const wasm = await readFile(new URL("../../dist/core-wasm/wisp_wasm_bg.wasm", import.meta.url));
await initWispWasm(new Uint8Array(wasm));

const doc = { wisp: "0.1", name: "Rig diagnostics", artboard: { width: 200, height: 100 } };
const arm = {
  id: "upper", type: "bone", from: [10, 20], to: [35, 20],
  children: [{ id: "lower", type: "bone", to: [60, 20] }],
};
const skin = (bones: string[], weights?: number[][]) => ({
  id: "limb", type: "path", d: "M10 20 L60 20", skin: { bones, detail: 100, weights },
});
const ik = { type: "ik", bones: ["upper", "lower"], target: { x: "65", y: "25" }, bend: 1 };

const cases = [
  ["E200", { nodes: [arm, skin(["uppre"])] }],
  ["E201", { nodes: [{ ...arm, from: [35, 20] }] }],
  ["E202", { nodes: [arm, skin(["upper", "upper"])] }],
  ["E203", { nodes: [arm, skin(["upper", "lower"], [[0.5, 0.4], [1, 0], [1, 0], [0, 1]])] }],
  ["E204", { nodes: [arm, skin(["upper", "lower"])], clips: { bad: { duration: 1, tracks: { "limb.d": [{ t: 0, v: "M10 20 C20 15 45 25 60 20" }] } } } }],
  ["E205", { nodes: [arm], constraints: [ik, { ...ik, bones: ["lower"] }] }],
  ["E206", { nodes: [arm], constraints: [{ ...ik, target: "lower" }] }],
  ["E207", { nodes: [arm], constraints: [{ type: "wave", bones: ["lower", "upper"], amp: 15, freq: 1 }] }],
] as const;

for (const [code, scope] of cases) {
  test(`the ${code} diagnostic has the same path, message and hint in both engines`, () => {
    const raw = { ...doc, ...scope };
    const filter = (d: { code: string }) => d.code === code;
    const reference = parseReference(raw).diagnostics.filter(filter);
    assert.equal(reference.length, 1);
    assert.deepEqual(parse(raw).diagnostics.filter(filter), reference);
  });
}

test("oversized run lists count every bone and still diagnose a target beyond the IK chain limit", () => {
  const raw = {
    ...doc,
    nodes: [{ id: "run", type: "bones", points: [[0, 0], [25, 0], [50, 0], [75, 0]] }],
    constraints: [{ ...ik, bones: Array(100).fill("run"), target: "run3" }],
  };
  const filter = (d: { code: string }) => d.code === "E205" || d.code === "E206";
  const reference = parseReference(raw).diagnostics.filter(filter);
  assert.equal(reference.length, 2);
  assert.match(reference[0].message, /got 300/);
  assert.deepEqual(parse(raw).diagnostics.filter(filter), reference);
});

test("L221 detects an omitted target origin and respects an explicit zero origin", () => {
  const dot: EllipseNode = { id: "dot", type: "ellipse", cx: 60, cy: 40, rx: 4, ry: 4, fill: "#000" };
  const raw: WispDoc = {
    ...doc, wisp: "0.1",
    nodes: [{ id: "upper", type: "bone", from: [0, 0], to: [50, 0] }, dot],
    constraints: [{ type: "ik", bones: ["upper"], target: "dot" }],
  };
  const filter = (d: { code: string }) => d.code === "L221";
  const reference = lintReference(raw).filter(filter);
  const parsed = parse(raw).doc;
  assert(parsed);
  assert.equal(reference.length, 1);
  assert.deepEqual(lint(parsed).filter(filter), reference);
  dot.origin = [0, 0];
  const explicit = parse(raw).doc;
  assert(explicit);
  assert.deepEqual(lint(explicit).filter(filter), []);
});
