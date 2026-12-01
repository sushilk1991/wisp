import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { parse as parseReference } from "../core/index.ts";
import type { WispDoc } from "../core/types.ts";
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

function lintBoth(raw: Record<string, unknown>) {
  const written = { ...doc, ...raw };
  const parsed = parse(written);
  assert(parsed.doc, JSON.stringify(parsed.diagnostics));
  const findings = lint(written as unknown as WispDoc);
  assert.deepEqual(lint(parsed.doc), findings);
  return { parsed: parsed.doc, findings };
}

test("L221 treats omitted and written zero origins as the same target", () => {
  const ellipse = { id: "dot", type: "ellipse", cx: 60, cy: 40, rx: 4, ry: 4, fill: "#000" };
  const rect = { id: "dot", type: "rect", cx: 60, cy: 40, width: 8, height: 8, fill: "#000" };
  const target = (node: Record<string, unknown>) => lintBoth({
    nodes: [{ id: "upper", type: "bone", from: [0, 0], to: [50, 0] }, node],
    constraints: [{ ...ik, bones: ["upper"], target: "dot" }],
  });
  const expected = {
    severity: "warning", code: "L221", path: "/constraints/0",
    message: 'The ik on "upper" reaches for "dot", whose "origin" is (0, 0): a node\'s target point is its origin, here the (0, 0) of its own coordinates and not the centre of the shape at (60, 40).',
    hint: 'Add "origin": [60, 40] to "dot", or aim at a group placed where the hand should go.',
  };
  for (const shape of [ellipse, rect]) {
    const omitted = target(shape);
    const explicit = target({ ...shape, origin: [0, 0] });
    assert.deepEqual(explicit.findings, omitted.findings);
    assert.deepEqual(omitted.parsed, explicit.parsed);
    assert.deepEqual(omitted.findings.filter((d) => d.code === "L221"), [expected]);
    assert(!target({ ...shape, origin: [60, 40] }).findings.some((d) => d.code === "L221"));
    assert(!target({ ...shape, cx: 0, cy: 0, x: 60, y: 40 }).findings.some((d) => d.code === "L221"));
  }
  assert(!target({ id: "dot", type: "group", x: 60, y: 40, children: [] }).findings.some((d) => d.code === "L221"));
});

test("rig lint paths survive implicit pivots, run expansion and component scopes", () => {
  const chain = (count: number) => ({
    id: "tail", type: "bones", points: Array.from({ length: count + 1 }, (_, i) => [i * 10, 0]),
  });
  const reach = { type: "ik", bones: ["tail"], target: { x: "15", y: "8" } };
  const limb = (d: string) => ({ ...skin(["tail"]), d, fill: "#000" });
  const cases = [
    [{ nodes: [arm], constraints: [{ ...reach, bones: ["upper", "lower"] }] }, "L220", "/constraints/0"],
    [{ nodes: [chain(2)] }, "L205", "/nodes/0/children/0"],
    [{ nodes: [limb("M0 0 L12 0"), chain(4)] }, "L219", "/nodes/0/skin/bones"],
    [{ nodes: [limb("M0 -4 L20 -4 L20 4 L0 4 Z"), chain(2)], constraints: [reach] }, "L223", "/nodes/0"],
    [{
      nodes: [chain(2)], constraints: [reach],
      bindings: [{ target: "tail2.rotation", expr: "10", mode: "set" }],
    }, "L224", "/constraints/0"],
    [{
      components: { limb: { nodes: [chain(2)], constraints: [reach] } },
      nodes: [{ id: "L", type: "instance", of: "limb" }],
    }, "L220", "/components/limb/constraints/0"],
  ] as const;
  for (const [scope, code, path] of cases) {
    assert(lintBoth(scope).findings.some((d) => d.code === code && d.path === path), `${code} at ${path}`);
  }
});
