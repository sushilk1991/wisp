/** Differential runner and display-list/state/event comparator (reusing parity.ts rules). */
import type { CoreApi, DisplayList, Node, WispDoc, WispEvent, WispInstance } from "../../src/core/types.ts";
import { parseRuntime } from "../../src/core/runtime-parse.ts";

export type DriveStep =
  | { kind: "advance"; dt: number }
  | { kind: "pointerMove"; x: number; y: number }
  | { kind: "pointerDown"; x: number; y: number }
  | { kind: "pointerUp"; x: number; y: number }
  | { kind: "pointerLeave" }
  | { kind: "pointerCancel" }
  | { kind: "fire"; trigger: string }
  | { kind: "setInput"; name: string; value: number | boolean | string }
  | { kind: "forceState"; layer: string; state: string };

export interface DriveScript {
  seed: number;
  steps: DriveStep[];
}

export interface Difference {
  path: string;
  reference: string;
  rust: string;
}

export interface ValueDiff {
  maxAbsDelta: number;
  numericDifferences: number;
  structuralDifferences: number;
  samples: Difference[];
}

export interface Mismatch {
  stepIndex: number;
  step?: DriveStep;
  kind: "parse" | "throw" | "states" | "events" | "displayList" | "values" | "settled" | "rest-guarantee";
  message: string;
  maxAbsDelta: number;
  samples: Difference[];
  ts?: unknown;
  rust?: unknown;
}

export interface DifferentialOptions {
  checkSettled?: boolean;
  checkRestGuarantee?: boolean;
  checkFitSize?: boolean;
}

const SAMPLE_LIMIT = 8;

function summary(value: unknown): string {
  if (value === undefined) return "(absent)";
  if (value === null) return "null";
  if (Array.isArray(value)) return `array(${value.length})`;
  if (typeof value === "object") return `{${Object.keys(value as Record<string, unknown>).join(",")}}`;
  return String(value);
}

/**
 * Recursive deep comparison matching `src/core-wasm/parity.ts`:
 * numbers match within `tolerance`, arrays/objects must match structurally.
 */
export function compareValues(a: unknown, b: unknown, tolerance: number): ValueDiff {
  const result: ValueDiff = {
    maxAbsDelta: 0,
    numericDifferences: 0,
    structuralDifferences: 0,
    samples: [],
  };
  const structural = (path: string, left: unknown, right: unknown) => {
    result.structuralDifferences++;
    if (result.samples.length < SAMPLE_LIMIT) {
      result.samples.push({ path, reference: summary(left), rust: summary(right) });
    }
  };
  function visit(left: unknown, right: unknown, path: string): void {
    if (left === right) return;
    if (typeof left === "number" && typeof right === "number") {
      if (Number.isNaN(left) && Number.isNaN(right)) return;
      const delta = Math.abs(left - right);
      if (Number.isFinite(delta)) {
        result.maxAbsDelta = Math.max(result.maxAbsDelta, delta);
        if (delta > tolerance) {
          result.numericDifferences++;
          if (result.samples.length < SAMPLE_LIMIT) {
            result.samples.push({ path, reference: String(left), rust: String(right) });
          }
        }
      } else {
        structural(path, left, right);
      }
      return;
    }
    if (Array.isArray(left) && Array.isArray(right)) {
      if (left.length !== right.length) {
        structural(path + "/length", left.length, right.length);
      }
      for (let i = 0; i < Math.min(left.length, right.length); i++) {
        visit(left[i], right[i], `${path}/${i}`);
      }
      return;
    }
    if (
      left &&
      right &&
      !Array.isArray(left) &&
      !Array.isArray(right) &&
      typeof left === "object" &&
      typeof right === "object"
    ) {
      const l = left as Record<string, unknown>;
      const r = right as Record<string, unknown>;
      for (const key of Object.keys(l)) {
        if (l[key] === undefined && !Object.hasOwn(r, key)) continue;
        visit(l[key], r[key], `${path}/${key}`);
      }
      for (const key of Object.keys(r)) {
        if (r[key] === undefined && !Object.hasOwn(l, key)) continue;
        if (!Object.hasOwn(l, key)) visit(undefined, r[key], `${path}/${key}`);
      }
      return;
    }
    structural(path, left, right);
  }
  visit(a, b, "");
  return result;
}

export function applyStep(inst: WispInstance, step: DriveStep): void {
  switch (step.kind) {
    case "advance":
      inst.advance(step.dt);
      break;
    case "pointerMove":
      inst.pointerMove(step.x, step.y);
      break;
    case "pointerDown":
      inst.pointerDown(step.x, step.y);
      break;
    case "pointerUp":
      inst.pointerUp(step.x, step.y);
      break;
    case "pointerLeave":
      inst.pointerLeave();
      break;
    case "pointerCancel":
      inst.pointerCancel();
      break;
    case "fire":
      inst.fire(step.trigger);
      break;
    case "setInput":
      inst.setInput(step.name, step.value);
      break;
    case "forceState":
      inst.forceState(step.layer, step.state);
      break;
  }
}

function disposeIfPossible(inst: WispInstance | undefined): void {
  if (inst && "dispose" in inst && typeof (inst as { dispose?: unknown }).dispose === "function") {
    (inst as { dispose: () => void }).dispose();
  }
}

function textProperties(
  nodes: Node[],
  components?: WispDoc["components"],
  prefix = "",
  includeFitSize = false,
): string[] {
  return nodes.flatMap((node) => {
    if (node.type === "group") return textProperties(node.children, components, prefix, includeFitSize);
    if (node.type === "instance") {
      const comp = components?.[node.of];
      if (!comp) return [];
      const nextPrefix = prefix ? `${prefix}/${node.id}` : node.id;
      return textProperties(comp.nodes, components, nextPrefix, includeFitSize);
    }
    if (node.type !== "text") return [];
    const fullId = prefix ? `${prefix}/${node.id}` : node.id;
    const keys = includeFitSize ? ["text", "size", "letterSpacing", "fitSize"] : ["text", "size", "letterSpacing"];
    return keys.map((property) => `${fullId}.${property}`);
  });
}

/**
 * Run the exact same document and drive script through TypeScript and Rust/WASM cores.
 * Returns null if all frames match (states, events, display list within `tolerance`),
 * or the first Mismatch encountered.
 */
export function runDifferentialCase(
  tsCore: CoreApi,
  rustCore: CoreApi,
  doc: WispDoc | Record<string, unknown>,
  script: DriveScript,
  tolerance = 1e-9,
  options: DifferentialOptions = {},
): Mismatch | null {
  const source = JSON.stringify(doc);

  let tsParsed;
  let rustParsed;
  try {
    tsParsed = tsCore.parse(source);
  } catch (e) {
    return {
      stepIndex: -1,
      kind: "throw",
      message: `TS parse threw: ${e instanceof Error ? e.message : String(e)}`,
      maxAbsDelta: 0,
      samples: [],
    };
  }
  try {
    rustParsed = rustCore.parse(source);
  } catch (e) {
    return {
      stepIndex: -1,
      kind: "throw",
      message: `Rust parse threw: ${e instanceof Error ? e.message : String(e)}`,
      maxAbsDelta: 0,
      samples: [],
    };
  }

  const tsOk = Boolean(tsParsed.doc);
  const rustOk = Boolean(rustParsed.doc);
  if (tsOk !== rustOk) {
    return {
      stepIndex: -1,
      kind: "parse",
      message: `parse validity mismatch: TS=${tsOk} Rust=${rustOk}`,
      maxAbsDelta: 0,
      samples: [
        {
          path: "/parse",
          reference: tsOk ? "ok" : JSON.stringify(tsParsed.diagnostics),
          rust: rustOk ? "ok" : JSON.stringify(rustParsed.diagnostics),
        },
      ],
      ts: tsParsed.diagnostics,
      rust: rustParsed.diagnostics,
    };
  }
  if (!tsParsed.doc || !rustParsed.doc) return null;

  // Slim browser player parser (parseRuntime) must accept every valid document and match TS's initial frame.
  const rtParsed = parseRuntime(source);
  if (!rtParsed.doc) {
    return {
      stepIndex: -1,
      kind: "parse",
      message: `parseRuntime rejected a valid document: ${JSON.stringify(rtParsed.diagnostics)}`,
      maxAbsDelta: 0,
      samples: [
        {
          path: "/parseRuntime",
          reference: "ok",
          rust: JSON.stringify(rtParsed.diagnostics),
        },
      ],
      ts: rtParsed.diagnostics,
    };
  }

  let tsInst: WispInstance | undefined;
  let rustInst: WispInstance | undefined;
  let rtInst: WispInstance | undefined;
  try {
    tsInst = tsCore.createInstance(tsParsed.doc, { seed: script.seed });
    rtInst = tsCore.createInstance(rtParsed.doc, { seed: script.seed });
  } catch (e) {
    return {
      stepIndex: -1,
      kind: "throw",
      message: `TS createInstance threw: ${e instanceof Error ? e.message : String(e)}`,
      maxAbsDelta: 0,
      samples: [],
    };
  }
  const rtDlDiff = compareValues(tsInst.displayList(), rtInst.displayList(), tolerance);
  if (rtDlDiff.structuralDifferences > 0 || rtDlDiff.numericDifferences > 0) {
    return {
      stepIndex: -1,
      kind: "displayList",
      message: `parseRuntime initial displayList() diverged from parse() (maxDelta=${rtDlDiff.maxAbsDelta})`,
      maxAbsDelta: rtDlDiff.maxAbsDelta,
      samples: rtDlDiff.samples,
    };
  }
  try {
    rustInst = rustCore.createInstance(rustParsed.doc, { seed: script.seed });
  } catch (e) {
    disposeIfPossible(tsInst);
    return {
      stepIndex: -1,
      kind: "throw",
      message: `Rust createInstance threw: ${e instanceof Error ? e.message : String(e)}`,
      maxAbsDelta: 0,
      samples: [],
    };
  }

  const tsEvents: WispEvent[] = [];
  const rustEvents: WispEvent[] = [];
  const properties = textProperties(tsParsed.doc.nodes, tsParsed.doc.components, "", options.checkFitSize === true);
  tsInst.on("*", (e) => tsEvents.push(e));
  rustInst.on("*", (e) => rustEvents.push(e));

  try {
    // Compare initial frame (before any step)
    const initCheck = compareFrame(-1, undefined, tsInst, rustInst, tsEvents, rustEvents, tolerance, properties, options);
    if (initCheck) return initCheck;

    for (let i = 0; i < script.steps.length; i++) {
      const step = script.steps[i]!;
      tsEvents.length = 0;
      rustEvents.length = 0;

      try {
        applyStep(tsInst, step);
      } catch (e) {
        return {
          stepIndex: i,
          step,
          kind: "throw",
          message: `TS threw on step ${i} (${step.kind}): ${e instanceof Error ? e.message : String(e)}`,
          maxAbsDelta: 0,
          samples: [],
        };
      }
      try {
        applyStep(rustInst, step);
      } catch (e) {
        return {
          stepIndex: i,
          step,
          kind: "throw",
          message: `Rust threw on step ${i} (${step.kind}): ${e instanceof Error ? e.message : String(e)}`,
          maxAbsDelta: 0,
          samples: [],
        };
      }

      const diff = compareFrame(i, step, tsInst, rustInst, tsEvents, rustEvents, tolerance, properties, options);
      if (diff) return diff;
    }

    // SPEC §19 rest guarantee invariant: when settled, 30 further 60fps steps change nothing > 1e-3,
    // emit nothing, keep states unchanged, and stay settled on both engines.
    if (options.checkRestGuarantee && tsInst.settled) {
      const baseTsDl = structuredClone(tsInst.displayList());
      const baseRustDl = structuredClone(rustInst.displayList());
      const baseStates = tsInst.states();
      for (let extra = 0; extra < 30; extra++) {
        tsEvents.length = 0;
        rustEvents.length = 0;
        tsInst.advance(1 / 60);
        rustInst.advance(1 / 60);

        const diff = compareFrame(
          script.steps.length + extra,
          { kind: "advance", dt: 1 / 60 },
          tsInst,
          rustInst,
          tsEvents,
          rustEvents,
          tolerance,
          properties,
          options,
        );
        if (diff) return diff;

        if (!tsInst.settled || !rustInst.settled) {
          return {
            stepIndex: script.steps.length + extra,
            kind: "rest-guarantee",
            message: `settled dropped to false on rest step ${extra} (TS=${tsInst.settled}, Rust=${rustInst.settled})`,
            maxAbsDelta: 0,
            samples: [],
            ts: { settled: tsInst.settled, awake: tsInst.awake() },
            rust: { settled: rustInst.settled, awake: rustInst.awake() },
          };
        }
        if (tsEvents.length > 0 || rustEvents.length > 0) {
          return {
            stepIndex: script.steps.length + extra,
            kind: "rest-guarantee",
            message: `events emitted while settled on rest step ${extra}`,
            maxAbsDelta: 0,
            samples: [],
            ts: tsEvents.slice(),
            rust: rustEvents.slice(),
          };
        }
        const stDiff = compareValues(baseStates, tsInst.states(), tolerance);
        if (stDiff.structuralDifferences || stDiff.numericDifferences) {
          return {
            stepIndex: script.steps.length + extra,
            kind: "rest-guarantee",
            message: `state changed while settled on rest step ${extra}`,
            maxAbsDelta: stDiff.maxAbsDelta,
            samples: stDiff.samples,
            ts: tsInst.states(),
            rust: baseStates,
          };
        }
        const tsDrift = compareValues(baseTsDl, tsInst.displayList(), 1e-3);
        if (tsDrift.structuralDifferences || tsDrift.numericDifferences) {
          return {
            stepIndex: script.steps.length + extra,
            kind: "rest-guarantee",
            message: `TS displayList drifted > 1e-3 while settled on rest step ${extra} (maxDelta=${tsDrift.maxAbsDelta})`,
            maxAbsDelta: tsDrift.maxAbsDelta,
            samples: tsDrift.samples,
          };
        }
        const rustDrift = compareValues(baseRustDl, rustInst.displayList(), 1e-3);
        if (rustDrift.structuralDifferences || rustDrift.numericDifferences) {
          return {
            stepIndex: script.steps.length + extra,
            kind: "rest-guarantee",
            message: `Rust displayList drifted > 1e-3 while settled on rest step ${extra} (maxDelta=${rustDrift.maxAbsDelta})`,
            maxAbsDelta: rustDrift.maxAbsDelta,
            samples: rustDrift.samples,
          };
        }
      }
    }

    return null;
  } finally {
    disposeIfPossible(tsInst);
    disposeIfPossible(rustInst);
  }
}

function compareFrame(
  stepIndex: number,
  step: DriveStep | undefined,
  tsInst: WispInstance,
  rustInst: WispInstance,
  tsEvents: WispEvent[],
  rustEvents: WispEvent[],
  tolerance: number,
  properties: string[],
  options: DifferentialOptions,
): Mismatch | null {
  if (options.checkSettled) {
    const tsSettled = tsInst.settled;
    const rustSettled = rustInst.settled;
    if (tsSettled !== rustSettled) {
      return {
        stepIndex,
        step,
        kind: "settled",
        message: `settled diverged at step ${stepIndex}: TS=${tsSettled} Rust=${rustSettled}`,
        maxAbsDelta: 0,
        samples: [{ path: "/settled", reference: String(tsSettled), rust: String(rustSettled) }],
        ts: { settled: tsSettled, awake: tsInst.awake() },
        rust: { settled: rustSettled, awake: rustInst.awake() },
      };
    }
    const tsAwakeEmpty = tsInst.awake().length === 0;
    const rustAwakeEmpty = rustInst.awake().length === 0;
    if (tsSettled !== tsAwakeEmpty || rustSettled !== rustAwakeEmpty) {
      return {
        stepIndex,
        step,
        kind: "settled",
        message: `settled/awake() mismatch at step ${stepIndex}`,
        maxAbsDelta: 0,
        samples: [],
        ts: { settled: tsSettled, awake: tsInst.awake() },
        rust: { settled: rustSettled, awake: rustInst.awake() },
      };
    }
  }
  const tsStates = tsInst.states();
  const rustStates = rustInst.states();
  const stateDiff = compareValues(tsStates, rustStates, tolerance);
  if (stateDiff.structuralDifferences || stateDiff.numericDifferences) {
    return {
      stepIndex,
      step,
      kind: "states",
      message: `states() diverged at step ${stepIndex}`,
      maxAbsDelta: stateDiff.maxAbsDelta,
      samples: stateDiff.samples,
      ts: tsStates,
      rust: rustStates,
    };
  }

  const eventDiff = compareValues(tsEvents, rustEvents, tolerance);
  if (eventDiff.structuralDifferences || eventDiff.numericDifferences) {
    return {
      stepIndex,
      step,
      kind: "events",
      message: `events diverged at step ${stepIndex}`,
      maxAbsDelta: eventDiff.maxAbsDelta,
      samples: eventDiff.samples,
      ts: tsEvents.slice(),
      rust: rustEvents.slice(),
    };
  }

  const tsDl: DisplayList = tsInst.displayList();
  const rustDl: DisplayList = rustInst.displayList();
  const dlDiff = compareValues(tsDl, rustDl, tolerance);
  if (dlDiff.structuralDifferences || dlDiff.numericDifferences) {
    return {
      stepIndex,
      step,
      kind: "displayList",
      message: `displayList() diverged at step ${stepIndex} (maxDelta=${dlDiff.maxAbsDelta})`,
      maxAbsDelta: dlDiff.maxAbsDelta,
      samples: dlDiff.samples,
      ts: tsDl,
      rust: rustDl,
    };
  }

  for (const property of properties) {
    const ts = tsInst.value(property);
    const rust = rustInst.value(property);
    const diff = compareValues(ts, rust, tolerance);
    if (diff.structuralDifferences || diff.numericDifferences) {
      return {
        stepIndex,
        step,
        kind: "values",
        message: `value(${JSON.stringify(property)}) diverged at step ${stepIndex}`,
        maxAbsDelta: diff.maxAbsDelta,
        samples: diff.samples,
        ts,
        rust,
      };
    }
  }

  return null;
}
