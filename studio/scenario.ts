/**
 * Deterministic 60 fps Scenario engine for Wisp Studio (SPEC §10).
 * Precomputes full timeline bands, events, pointer trail, click ripples,
 * expectations (pass/fail with actual values), and L210 continuity checks,
 * and supports deterministic frame-accurate playback & scrubbing.
 */
import type { DisplayList, WispDoc, WispEvent, WispInstance } from "../src/core/types.ts";
import { createInstance } from "../src/core/index.ts";
import { getInstanceSubtrees, type InstanceSubtreeInfo } from "../src/core/instance.ts";

export interface SimExpect {
  states?: Record<string, string>;
  values?: Record<string, Record<string, number | boolean | string>>;
  events?: string[];
  drawn?: string[];
  notDrawn?: string[];
  bounds?: Record<
    string,
    { within?: [number, number, number, number]; minWidth?: number; minHeight?: number }
  >;
  settled?: boolean;
}

export interface SimStep {
  at: number;
  pointer?: [number, number] | null;
  down?: [number, number];
  up?: [number, number];
  click?: [number, number];
  cancel?: boolean;
  set?: Record<string, number | boolean | string>;
  fire?: string;
  expect?: SimExpect;
  snapshot?: string;
}

export interface SimScript {
  seed?: number;
  fps?: number;
  until?: number;
  steps?: SimStep[];
  continuity?: {
    ignore?: string[];
    limits?: { position?: number; rotation?: number; scale?: number; opacity?: number };
    reason?: string;
  };
}

export interface ScenarioCheckDetail {
  label: string;
  expected: string;
  actual: string;
  passed: boolean;
}

export interface ScenarioExpectRecord {
  id: number;
  stepIndex: number;
  frame: number;
  time: number;
  passed: boolean;
  checks: ScenarioCheckDetail[];
}

export interface ScenarioStateBand {
  state: string;
  startFrame: number;
  endFrame: number;
  startTime: number;
  endTime: number;
}

export interface ScenarioLayerLane {
  layer: string;
  bands: ScenarioStateBand[];
}

export interface ScenarioEventRecord {
  frame: number;
  time: number;
  event: WispEvent;
}

export interface ScenarioStepMarker {
  index: number;
  frame: number;
  time: number;
  step: SimStep;
  summary: string;
  hasExpect: boolean;
  hasClick: boolean;
  hasPointer: boolean;
  hasInput: boolean;
}

export interface ScenarioContinuityViolation {
  prop: string;
  delta: number;
  limit: number;
}

export interface ScenarioContinuityFrame {
  frame: number;
  time: number;
  violations: ScenarioContinuityViolation[];
}

export interface ScenarioClickRipple {
  frame: number;
  time: number;
  x: number;
  y: number;
}

export interface ScenarioTrace {
  script: SimScript;
  seed: number;
  fps: number;
  totalFrames: number;
  duration: number;
  steps: ScenarioStepMarker[];
  expects: ScenarioExpectRecord[];
  passedCount: number;
  failedCount: number;
  layers: ScenarioLayerLane[];
  events: ScenarioEventRecord[];
  continuity: ScenarioContinuityFrame[];
  continuityByFrame: Map<number, ScenarioContinuityFrame>;
  pointerByFrame: ([number, number] | null)[];
  ripples: ScenarioClickRipple[];
  /** Sorted script steps within the horizon, indexed by execution frame. */
  stepsByFrame: Map<number, SimStep[]>;
}

const FPS = 60;
const DT = 1 / FPS;

function drawnIds(list: DisplayList): Set<string> {
  const ids = new Set<string>();
  const paintAlpha = (p: unknown): number => {
    if (!p || typeof p !== "object") return 0;
    const o = p as { type?: string; color?: number[]; stops?: { color: number[] }[] };
    if (o.type === "solid") return o.color?.[3] ?? 0;
    return Math.max(0, ...(o.stops ?? []).map((s) => s.color[3] ?? 0));
  };
  for (const op of list.ops) {
    if (op.op !== "path") continue;
    if (op.opacity <= 0.01) continue;
    if (
      paintAlpha(op.fill) <= 0 &&
      (!op.stroke || (op.stroke.color[3] ?? 0) <= 0 || op.stroke.width <= 0)
    ) {
      continue;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let any = false;
    const [a, b, c, d, e, f] = op.transform;
    for (const s of op.segs) {
      for (let i = 1; i + 1 < s.length; i += 2) {
        const x = a * (s[i] as number) + c * (s[i + 1] as number) + e;
        const y = b * (s[i] as number) + d * (s[i + 1] as number) + f;
        any = true;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    if (any && maxX > minX && maxY > minY) ids.add(op.id);
  }
  return ids;
}

function idMatches(drawn: Set<string>, pattern: string): boolean {
  return pattern.endsWith("*")
    ? [...drawn].some((id) => id.startsWith(pattern.slice(0, -1)))
    : drawn.has(pattern);
}

function summarizeStep(s: SimStep): string {
  const parts: string[] = [];
  if (s.expect) parts.push("expect");
  if (s.click) parts.push(`click(${s.click[0]},${s.click[1]})`);
  if (s.down) parts.push(`down(${s.down[0]},${s.down[1]})`);
  if (s.up) parts.push(`up(${s.up[0]},${s.up[1]})`);
  if (s.pointer === null) parts.push("leave");
  else if (s.pointer) parts.push(`ptr(${s.pointer[0]},${s.pointer[1]})`);
  if (s.fire) parts.push(`fire:${s.fire}`);
  if (s.set) {
    parts.push(
      Object.entries(s.set)
        .map(([k, v]) => `${k}=${String(v)}`)
        .join(", "),
    );
  }
  if (s.snapshot) parts.push(`snap:${s.snapshot}`);
  return parts.join(" · ") || "step";
}

function applyDrives(inst: WispInstance, s: SimStep): void {
  if (s.pointer === null) inst.pointerLeave();
  else if (s.pointer) inst.pointerMove(s.pointer[0], s.pointer[1]);
  if (s.down) inst.pointerDown(s.down[0], s.down[1]);
  if (s.up) inst.pointerUp(s.up[0], s.up[1]);
  if (s.cancel === true) inst.pointerCancel();
  if (s.click) {
    inst.pointerDown(s.click[0], s.click[1]);
    inst.pointerUp(s.click[0], s.click[1]);
  }
  for (const [k, v] of Object.entries(s.set ?? {})) inst.setInput(k, v);
  if (s.fire) inst.fire(s.fire);
}

/** Component instances by path ("chip", "tabs/t2"), for `expect.states` keys such as "chip/look". */
function instanceIndex(inst: WispInstance): Map<string, InstanceSubtreeInfo> {
  const out = new Map<string, InstanceSubtreeInfo>();
  const walk = (list: InstanceSubtreeInfo[]) => { for (const sub of list) { out.set(sub.path, sub); walk(sub.children); } };
  walk(getInstanceSubtrees(inst));
  return out;
}

function evaluateExpect(
  inst: WispInstance,
  ex: SimExpect,
  eventsSinceExpect: string[],
): ScenarioCheckDetail[] {
  const checks: ScenarioCheckDetail[] = [];

  if (ex.states) {
    const curStates = inst.states();
    let subtrees: Map<string, InstanceSubtreeInfo> | undefined;
    for (const [layer, want] of Object.entries(ex.states)) {
      let got: string | undefined;
      if (Object.prototype.hasOwnProperty.call(curStates, layer)) got = curStates[layer];
      else {
        const slash = layer.lastIndexOf("/");
        if (slash >= 0) {
          subtrees ??= instanceIndex(inst);
          got = subtrees.get(layer.slice(0, slash))?.states[layer.slice(slash + 1)];
        }
      }
      checks.push({
        label: `state ${layer}`,
        expected: want,
        actual: got ?? "(unknown layer)",
        passed: got === want,
      });
    }
  }

  if (ex.values) {
    for (const [path, ops] of Object.entries(ex.values)) {
      const v = inst.value(path) ?? inst.getInput(path);
      const tol = typeof ops["tol"] === "number" ? ops["tol"] : 0;
      for (const [op, want] of Object.entries(ops)) {
        if (op === "tol") continue;
        const num = typeof v === "number" ? v : typeof v === "boolean" ? (v ? 1 : 0) : NaN;
        const w = typeof want === "boolean" ? (want ? 1 : 0) : typeof want === "number" ? want : NaN;
        const ok =
          op === "eq" && typeof want === "string"
            ? v === want
            : op === "eq"
            ? num === w
            : op === "gt"
              ? num > w
              : op === "lt"
                ? num < w
                : op === "gte"
                  ? num >= w
                  : op === "lte"
                    ? num <= w
                    : op === "near"
                      ? Math.abs(num - w) <= tol
                      : false;
        const actualStr = typeof v === "number" ? Number(v.toFixed(3)).toString() : String(v ?? "undefined");
        const expStr = op === "near" ? `${op} ${want} (±${tol})` : `${op} ${String(want)}`;
        checks.push({
          label: path,
          expected: expStr,
          actual: actualStr,
          passed: ok,
        });
      }
    }
  }

  if (ex.drawn || ex.notDrawn) {
    const drawn = drawnIds(inst.displayList());
    for (const id of ex.drawn ?? []) {
      const ok = idMatches(drawn, id);
      checks.push({
        label: `drawn ${id}`,
        expected: "visible",
        actual: ok ? "drawn" : "not drawn",
        passed: ok,
      });
    }
    for (const id of ex.notDrawn ?? []) {
      const ok = !idMatches(drawn, id);
      checks.push({
        label: `notDrawn ${id}`,
        expected: "hidden",
        actual: ok ? "not drawn" : "drawn",
        passed: ok,
      });
    }
  }

  if (ex.bounds) {
    for (const [id, check] of Object.entries(ex.bounds)) {
      const b = inst.worldBounds(id);
      if (!b) {
        checks.push({
          label: `bounds ${id}`,
          expected: "non-empty bounds",
          actual: "none (not drawn)",
          passed: false,
        });
        continue;
      }
      const bStr = `[${[b.x, b.y, b.width, b.height].map((n) => Math.round(n * 10) / 10).join(", ")}]`;
      if (check.within) {
        const [wx, wy, ww, wh] = check.within;
        const eps = 0.51;
        const ok =
          b.x >= wx - eps &&
          b.y >= wy - eps &&
          b.x + b.width <= wx + ww + eps &&
          b.y + b.height <= wy + wh + eps;
        checks.push({
          label: `bounds ${id}`,
          expected: `within [${check.within.join(", ")}]`,
          actual: bStr,
          passed: ok,
        });
      }
      if (check.minWidth !== undefined) {
        checks.push({
          label: `${id}.width`,
          expected: `>= ${check.minWidth}`,
          actual: String(Math.round(b.width * 10) / 10),
          passed: b.width >= check.minWidth,
        });
      }
      if (check.minHeight !== undefined) {
        checks.push({
          label: `${id}.height`,
          expected: `>= ${check.minHeight}`,
          actual: String(Math.round(b.height * 10) / 10),
          passed: b.height >= check.minHeight,
        });
      }
    }
  }

  if (ex.settled !== undefined) {
    checks.push({
      label: "settled",
      expected: String(ex.settled),
      actual: inst.settled ? "true" : `false (${inst.awake().join("; ")})`,
      passed: inst.settled === ex.settled,
    });
  }

  if (ex.events) {
    for (const name of ex.events) {
      const ok = eventsSinceExpect.includes(name);
      checks.push({
        label: `event "${name}"`,
        expected: "emitted",
        actual: ok ? "seen" : `saw [${eventsSinceExpect.slice(-4).join(", ") || "none"}]`,
        passed: ok,
      });
    }
  }

  return checks;
}

/** Run a full deterministic 60 fps pass over the script to build the Studio ScenarioTrace. */
export function analyzeScenario(doc: WispDoc, script: SimScript): ScenarioTrace {
  const seed = script.seed ?? 1;
  const allSteps = [...(script.steps ?? [])].sort((a, b) => a.at - b.at);
  const horizon = Math.min(600, Math.max(0, script.until ?? Math.max(5, allSteps.at(-1)?.at ?? 0)));
  const totalFrames =
    script.until === undefined ? Math.ceil(horizon * FPS) : Math.floor(horizon * FPS + 1e-9);
  const lastFrameTime = totalFrames / FPS;
  const activeSteps = allSteps.filter((st) => st.at <= lastFrameTime + 1e-9);

  const inst = createInstance(doc, { seed });
  const events: ScenarioEventRecord[] = [];
  const eventsSinceExpect: string[] = [];
  let currentFrame = 0;

  inst.on("*", (ev) => {
    events.push({ frame: currentFrame, time: currentFrame / FPS, event: ev });
    if (ev.type === "event") eventsSinceExpect.push(ev.name);
  });

  // Continuity tracking (matches CLI `wisp sim --check-continuity` + 0.1.8 rotation mod 360°)
  const contProps = new Set<string>();
  for (const c of Object.values(doc.clips ?? {})) {
    Object.keys(c.tracks ?? {}).forEach((p) => contProps.add(p));
    Object.keys(c.osc ?? {}).forEach((p) => contProps.add(p));
  }
  for (const p of Object.values(doc.poses ?? {})) {
    Object.keys(p)
      .filter((k) => k !== "$extends")
      .forEach((k) => contProps.add(k));
  }
  for (const b of doc.bindings ?? []) contProps.add(b.target);

  const contIgnored = new Set(script.continuity?.ignore ?? []);
  const contLimits = script.continuity?.limits ?? {};
  const limitFor = (p: string): number | null => {
    if (contIgnored.has(p)) return null;
    const seg = p.split(".");
    const name = seg[seg.length - 1]!;
    if (name === "rotation") return contLimits.rotation ?? 14;
    if (name === "opacity") return contLimits.opacity ?? 0.4;
    if (name === "scale" || name === "scaleX" || name === "scaleY") return contLimits.scale ?? 0.25;
    if (["x", "y", "cx", "cy", "rx", "ry", "width", "height", "radius"].includes(name)) {
      return contLimits.position ?? 16;
    }
    return null;
  };

  let prevCont: Map<string, number> | null = null;
  const continuity: ScenarioContinuityFrame[] = [];
  const continuityByFrame = new Map<number, ScenarioContinuityFrame>();

  const checkContinuityFrame = (f: number) => {
    const now = new Map<string, number>();
    for (const p of contProps) {
      const v = inst.value(p);
      if (typeof v === "number") now.set(p, v);
    }
    if (prevCont) {
      const violations: ScenarioContinuityViolation[] = [];
      for (const [p, v] of now) {
        const pv = prevCont.get(p);
        const lim = limitFor(p);
        if (pv === undefined || lim === null) continue;
        const abs = Math.abs(v - pv);
        const turn = abs % 360;
        const delta = p.endsWith(".rotation") ? Math.min(turn, 360 - turn) : abs;
        if (delta > lim) violations.push({ prop: p, delta, limit: lim });
      }
      if (violations.length > 0) {
        const rec: ScenarioContinuityFrame = { frame: f, time: f / FPS, violations };
        continuity.push(rec);
        continuityByFrame.set(f, rec);
      }
    }
    prevCont = now;
  };

  // Layer state band tracking
  const layerNames = (doc.machine?.layers ?? []).map((l) => l.name);
  const openBands = new Map<string, ScenarioStateBand>();
  const layerBands = new Map<string, ScenarioStateBand[]>();
  for (const ln of layerNames) layerBands.set(ln, []);

  const recordLayerStates = (f: number) => {
    const cur = inst.states();
    for (const ln of layerNames) {
      const st = cur[ln] ?? "";
      const open = openBands.get(ln);
      if (!open) {
        openBands.set(ln, { state: st, startFrame: f, endFrame: f, startTime: f / FPS, endTime: f / FPS });
      } else if (open.state === st) {
        open.endFrame = f;
        open.endTime = f / FPS;
      } else {
        open.endFrame = f;
        open.endTime = f / FPS;
        layerBands.get(ln)!.push(open);
        openBands.set(ln, { state: st, startFrame: f, endFrame: f, startTime: f / FPS, endTime: f / FPS });
      }
    }
  };

  const stepMarkers: ScenarioStepMarker[] = [];
  const expects: ScenarioExpectRecord[] = [];
  const pointerByFrame: ([number, number] | null)[] = new Array(totalFrames + 1);
  const ripples: ScenarioClickRipple[] = [];
  const stepsByFrame = new Map<number, SimStep[]>();

  let curPointer: [number, number] | null = null;
  let stepIdx = 0;

  const processStepsAtFrame = (f: number, t: number) => {
    while (stepIdx < activeSteps.length && activeSteps[stepIdx]!.at <= t + 1e-9) {
      const s = activeSteps[stepIdx]!;
      const sIndex = stepIdx++;
      let list = stepsByFrame.get(f);
      if (!list) {
        list = [];
        stepsByFrame.set(f, list);
      }
      list.push(s);

      if (s.expect) {
        const checks = evaluateExpect(inst, s.expect, eventsSinceExpect);
        const passed = checks.every((c) => c.passed);
        expects.push({
          id: expects.length,
          stepIndex: sIndex,
          frame: f,
          time: t,
          passed,
          checks,
        });
        eventsSinceExpect.length = 0;
      }

      if (s.pointer === null) curPointer = null;
      else if (s.pointer) curPointer = [s.pointer[0], s.pointer[1]];
      if (s.down) {
        curPointer = [s.down[0], s.down[1]];
        ripples.push({ frame: f, time: t, x: s.down[0], y: s.down[1] });
      }
      if (s.click) {
        curPointer = [s.click[0], s.click[1]];
        ripples.push({ frame: f, time: t, x: s.click[0], y: s.click[1] });
      }
      if (s.up) curPointer = [s.up[0], s.up[1]];

      applyDrives(inst, s);

      stepMarkers.push({
        index: sIndex,
        frame: f,
        time: t,
        step: s,
        summary: summarizeStep(s),
        hasExpect: Boolean(s.expect),
        hasClick: Boolean(s.click || s.down),
        hasPointer: s.pointer !== undefined,
        hasInput: Boolean(s.fire || (s.set && Object.keys(s.set).length > 0)),
      });
    }
  };

  // Frame 0
  currentFrame = 0;
  inst.advance(0);
  processStepsAtFrame(0, 0);
  recordLayerStates(0);
  checkContinuityFrame(0);
  pointerByFrame[0] = curPointer ? [curPointer[0], curPointer[1]] : null;

  // Frames 1..totalFrames
  for (let f = 1; f <= totalFrames; f++) {
    currentFrame = f;
    inst.advance(DT);
    const t = f / FPS;
    processStepsAtFrame(f, t);
    recordLayerStates(f);
    checkContinuityFrame(f);
    pointerByFrame[f] = curPointer ? [curPointer[0], curPointer[1]] : null;
  }

  for (const ln of layerNames) {
    const open = openBands.get(ln);
    if (open) layerBands.get(ln)!.push(open);
  }

  const passedCount = expects.filter((e) => e.passed).length;
  const failedCount = expects.length - passedCount;

  return {
    script,
    seed,
    fps: FPS,
    totalFrames,
    duration: lastFrameTime,
    steps: stepMarkers,
    expects,
    passedCount,
    failedCount,
    layers: layerNames.map((layer) => ({ layer, bands: layerBands.get(layer) ?? [] })),
    events,
    continuity,
    continuityByFrame,
    pointerByFrame,
    ripples,
    stepsByFrame,
  };
}

/** Deterministic stateful player/seeker over an analyzed ScenarioTrace. */
export class ScenarioRunner {
  readonly doc: WispDoc;
  readonly trace: ScenarioTrace;
  instance: WispInstance;
  frame = 0;

  constructor(doc: WispDoc, trace: ScenarioTrace) {
    this.doc = doc;
    this.trace = trace;
    this.instance = this.buildAtFrame(0);
  }

  private buildAtFrame(targetFrame: number): WispInstance {
    const clamped = Math.max(0, Math.min(this.trace.totalFrames, Math.round(targetFrame)));
    const inst = createInstance(this.doc, { seed: this.trace.seed });
    inst.advance(0);
    for (const s of this.trace.stepsByFrame.get(0) ?? []) applyDrives(inst, s);
    for (let f = 1; f <= clamped; f++) {
      inst.advance(DT);
      for (const s of this.trace.stepsByFrame.get(f) ?? []) applyDrives(inst, s);
    }
    this.frame = clamped;
    return inst;
  }

  /** Advance forward by `deltaFrames` (fast O(delta)) or rebuild deterministically on backward seek. */
  seek(targetFrame: number): WispInstance {
    const clamped = Math.max(0, Math.min(this.trace.totalFrames, Math.round(targetFrame)));
    if (clamped === this.frame) return this.instance;
    if (clamped > this.frame) {
      for (let f = this.frame + 1; f <= clamped; f++) {
        this.instance.advance(DT);
        for (const s of this.trace.stepsByFrame.get(f) ?? []) applyDrives(this.instance, s);
      }
      this.frame = clamped;
      return this.instance;
    }
    this.instance = this.buildAtFrame(clamped);
    return this.instance;
  }
}
