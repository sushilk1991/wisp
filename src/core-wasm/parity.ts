/** Compare the TypeScript and WASM display lists for the same 60 fps sim. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as reference from "../core/index.ts";
import type { CoreApi, DisplayList, Node, WispDoc, WispInstance } from "../core/types.ts";
import { core as rust, initWispWasm } from "./index.ts";

const DT = 1 / 60;
const EPSILON = 1e-9;
const SAMPLE_LIMIT = 8;

type Point = [number, number];
interface Step {
  at: number;
  pointer?: Point | null;
  down?: Point;
  up?: Point;
  cancel?: boolean;
  click?: Point;
  set?: Record<string, number | boolean | string>;
  fire?: string;
}
interface Script {
  seed?: number;
  until?: number;
  steps?: Step[];
}
interface Scenario {
  document: string;
  name: string;
  script: Script;
}

function drive(instance: WispInstance, step: Step): void {
  if (step.pointer === null) instance.pointerLeave();
  else if (step.pointer) instance.pointerMove(...step.pointer);
  if (step.down) instance.pointerDown(...step.down);
  if (step.up) instance.pointerUp(...step.up);
  if (step.cancel === true) instance.pointerCancel();
  if (step.click) {
    instance.pointerDown(...step.click);
    instance.pointerUp(...step.click);
  }
  for (const [name, value] of Object.entries(step.set ?? {})) instance.setInput(name, value);
  if (step.fire) instance.fire(step.fire);
}

interface Difference {
  path: string;
  reference: string;
  rust: string;
}
interface FrameDiff {
  maxAbsDelta: number;
  numericDifferences: number;
  structuralDifferences: number;
  samples: Difference[];
}
function summary(value: unknown): string {
  if (value === undefined) return "(absent)";
  if (Array.isArray(value)) return `array(${value.length})`;
  if (value && typeof value === "object") return Object.keys(value).join(", ");
  return String(value);
}

function compare(a: DisplayList, b: DisplayList, tolerance: number): FrameDiff {
  const result: FrameDiff = { maxAbsDelta: 0, numericDifferences: 0, structuralDifferences: 0, samples: [] };
  const structural = (path: string, left: unknown, right: unknown) => {
    result.structuralDifferences++;
    if (result.samples.length < SAMPLE_LIMIT) {
      result.samples.push({ path, reference: summary(left), rust: summary(right) });
    }
  };
  function visit(left: unknown, right: unknown, path: string): void {
    if (left === right) return;
    if (typeof left === "number" && typeof right === "number") {
      const delta = Math.abs(left - right);
      if (Number.isFinite(delta)) {
        result.maxAbsDelta = Math.max(result.maxAbsDelta, delta);
        if (delta > tolerance) {
          result.numericDifferences++;
          if (result.samples.length < SAMPLE_LIMIT) {
            result.samples.push({ path, reference: String(left), rust: String(right) });
          }
        }
      } else structural(path, left, right);
      return;
    }
    if (Array.isArray(left) && Array.isArray(right)) {
      if (left.length !== right.length) structural(path + "/length", left.length, right.length);
      for (let i = 0; i < Math.min(left.length, right.length); i++) visit(left[i], right[i], `${path}/${i}`);
      return;
    }
    if (left && right && !Array.isArray(left) && !Array.isArray(right)
        && typeof left === "object" && typeof right === "object") {
      const l = left as Record<string, unknown>, r = right as Record<string, unknown>;
      for (const key of Object.keys(l)) visit(l[key], r[key], `${path}/${key}`);
      for (const key of Object.keys(r)) {
        if (!Object.hasOwn(l, key)) visit(undefined, r[key], `${path}/${key}`);
      }
      return;
    }
    structural(path, left, right);
  }
  visit(a, b, "");
  return result;
}

function load(core: CoreApi, source: string, seed: number, engine: string): WispInstance {
  const result = core.parse(source);
  if (!result.doc) throw new Error(`${engine} parse failed: ${JSON.stringify(result.diagnostics)}`);
  return core.createInstance(result.doc, { seed });
}

function rigProperties(doc: WispDoc): string[] {
  const paths: string[] = [];
  function walk(nodes: Node[], scope: string): void {
    for (const node of nodes) {
      if (node.type === "bone") {
        for (const property of ["rotation", "tipX", "tipY"]) paths.push(`${scope}${node.id}.${property}`);
      }
      if (node.type === "group" || node.type === "bone") walk(node.children ?? [], scope);
      if (node.type === "instance") {
        const component = doc.components?.[node.of];
        if (component) walk(component.nodes, `${scope}${node.id}/`);
      }
    }
  }
  walk(doc.nodes, "");
  return paths;
}

function opId(list: DisplayList, path: string): string | undefined {
  const index = /^\/ops\/(\d+)/.exec(path)?.[1];
  const op = index === undefined ? undefined : list.ops[Number(index)];
  return op?.op === "path" ? op.id : op?.op;
}

function run({ document, name, script }: Scenario) {
  const start = readFileSync(document, "utf8");
  const until = script.until ?? 5;
  if (!Number.isFinite(until) || until < 0) throw new Error(`invalid sim duration in ${name}`);
  const lastFrame = Math.round(until * 60);
  const steps = (script.steps ?? []).slice().sort((a, b) => a.at - b.at);
  const ts = load(reference, start, script.seed ?? 1, "TypeScript");
  const wasm = load(rust, start, script.seed ?? 1, "Rust/WASM");
  const rig = rigProperties(ts.doc);
  const frameData = (instance: WispInstance, list: DisplayList) => rig.length === 0 ? list : {
    ...list,
    rig: Object.fromEntries(rig.map((path) => [path, instance.value(path)])),
  };
  const samples: (Difference & { frame: number; time: number; referenceOp?: string; rustOp?: string })[] = [];
  const sampled = new Set<string>();
  let step = 0, matchingFrames = 0, structuralFrames = 0, numericFrames = 0, maxAbsDelta = 0;
  let firstDifference: number | undefined;
  try {
    for (let frame = 0; frame <= lastFrame; frame++) {
      const dt = frame === 0 ? 0 : DT;
      ts.advance(dt);
      wasm.advance(dt);
      const time = frame / 60;
      const left = ts.displayList(), right = wasm.displayList();
      const diff = compare(frameData(ts, left), frameData(wasm, right), EPSILON);
      if (ts.settled !== wasm.settled) {
        diff.structuralDifferences++;
        diff.samples.unshift({ path: "/settled", reference: String(ts.settled), rust: String(wasm.settled) });
      }
      maxAbsDelta = Math.max(maxAbsDelta, diff.maxAbsDelta);
      if (diff.structuralDifferences) structuralFrames++;
      if (diff.numericDifferences) numericFrames++;
      if (diff.structuralDifferences || diff.numericDifferences) {
        firstDifference ??= frame;
        for (const sample of diff.samples) {
          if (samples.length >= SAMPLE_LIMIT) break;
          const referenceOp = opId(left, sample.path), rustOp = opId(right, sample.path);
          const key = JSON.stringify([sample.path, referenceOp, rustOp]);
          if (sampled.has(key)) continue;
          sampled.add(key);
          samples.push({ ...sample, frame, time, referenceOp, rustOp });
        }
      } else matchingFrames++;
      const through = frame === 0 ? 0 : time + EPSILON;
      while (step < steps.length && steps[step]!.at <= through) {
        const current = steps[step++]!;
        drive(ts, current);
        drive(wasm, current);
      }
    }
  } finally {
    if ("dispose" in wasm && typeof wasm.dispose === "function") wasm.dispose();
  }
  return { document: basename(document), script: name, tolerance: EPSILON, frames: lastFrame + 1, matchingFrames, structuralFrames, numericFrames, maxAbsDelta, firstDifference, samples };
}

function scenarios(args: string[]): Scenario[] {
  if (args.length === 2) {
    const [document, script] = args as [string, string];
    return [{ document, name: basename(script), script: JSON.parse(readFileSync(script, "utf8")) as Script }];
  }
  if (args.length) throw new Error("usage: parity.ts [document.wisp.json script.sim.json]");
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const hello = (name: string, steps: Step[]): Scenario => ({
    document: join(root, "examples", "hello", `${name}.wisp.json`),
    name: `hello-${name}`, script: { seed: 1, until: 5, steps },
  });
  const cases = [
    hello("ball", []),
    hello("eyes", [{ at: 0, pointer: [100, 100] }, { at: 1, pointer: [370, 150] }, { at: 2, pointer: [450, 150] }, { at: 3, pointer: null }]),
    hello("toggle", [
      { at: 0, down: [122, 90] },
      { at: 1 / 60, cancel: true },
      { at: 2 / 60, up: [122, 90] },
      { at: 0.1, click: [122, 90] },
      { at: 1.5, set: { on: false } },
      { at: 3, click: [122, 90] },
    ]),
  ];
  const text = join(root, "test", "fixtures", "text");
  cases.push({
    document: join(text, "readout.wisp.json"),
    name: "text-readout",
    script: JSON.parse(readFileSync(join(text, "readout.sim.json"), "utf8")) as Script,
  });
  const examples = join(root, "examples");
  const ratingDocument = join(examples, "cookbook", "rating-stars.wisp.json");
  const ratingScript = join(examples, "cookbook", "rating-stars.sim.json");
  if (existsSync(ratingDocument) && existsSync(ratingScript)) {
    cases.push({
      document: ratingDocument,
      name: "rating-stars",
      script: JSON.parse(readFileSync(ratingScript, "utf8")) as Script,
    });
  }
  for (const [document, directory] of [
    [join(examples, "baby", "baby.wisp.json"), join(examples, "baby", "sim")],
    [join(examples, "proof", "weather", "weather.wisp.json"), join(examples, "proof", "weather")],
  ] as const) {
    if (!existsSync(document) || !existsSync(directory)) continue;
    for (const name of readdirSync(directory).filter((name) => name.endsWith(".sim.json")).sort()) {
      const script = JSON.parse(readFileSync(join(directory, name), "utf8")) as Script;
      cases.push({ document, name, script });
    }
  }
  const rigs = join(root, "test", "fixtures", "rig");
  for (const [dir, name] of [
    [join(examples, "bones"), "bones"],
    [rigs, "ik-boundaries"],
    [rigs, "transformed-parent"],
    [rigs, "follow-jump"],
  ] as const) {
    cases.push({
      document: join(dir, `${name}.wisp.json`),
      name,
      script: JSON.parse(readFileSync(join(dir, `${name}.sim.json`), "utf8")) as Script,
    });
  }
  return cases;
}

const suite = scenarios(process.argv.slice(2));
await initWispWasm(new Uint8Array(readFileSync(new URL("../../dist/core-wasm/wisp_wasm_bg.wasm", import.meta.url))));
let failed = false;
for (const scenario of suite) {
  const result = run(scenario);
  console.log(JSON.stringify(result));
  failed ||= result.matchingFrames !== result.frames;
}
process.exitCode = Number(failed);
