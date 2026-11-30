/**
 * `wisp sim` (SPEC §10): run a scripted session against a document, check `expect`
 * steps, optionally write snapshots and check continuity (§11 L210). `runSim` is pure
 * apart from snapshot files, so `wisp check` and the MCP server reuse it.
 */
import { isAbsolute, join, relative, resolve, sep, basename, dirname } from "node:path";
import { lstatSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import type { CoreApi, Diagnostic, DisplayList, ResolvedPaint, WispDoc, WispInstance } from "../core/types.ts";
import { pathBounds } from "../core/path.ts";
import { getInstanceSubtrees, type InstanceSubtreeInfo } from "../core/instance.ts";
import { checkInputDrive, checkTriggerFire } from "./inputs.ts";
import type { RecordSimStep } from "./record.ts";
import { CliError, diag, readText, type Write } from "./common.ts";
import { ABRUPT, ContinuityRecorder, MAX_BURST, type ContinuityOverrides } from "./continuity.ts";

export interface SimExpect {
  states?: Record<string, string>;
  values?: Record<string, Record<string, number | boolean | string>>;
  drawn?: string[];
  notDrawn?: string[];
  bounds?: Record<string, { within?: [number, number, number, number]; minWidth?: number; minHeight?: number }>;
  events?: string[];
  settled?: boolean;
}
export interface SimStep extends RecordSimStep { expect?: SimExpect; snapshot?: string }
export type { ContinuityOverrides } from "./continuity.ts";
export interface SimScript { seed?: number; fps?: number; until?: number; steps?: SimStep[]; continuity?: ContinuityOverrides }

export interface SimOptions {
  checkContinuity?: boolean;
  /** Write `snapshot` steps (default true). */
  snapshots?: boolean;
  force?: boolean;
  /** Snapshot directory; default `out/` beside the script. */
  outDir?: string;
}
export interface SimResult {
  ok: boolean;
  trace: string[];
  diagnostics: Diagnostic[];
  states: Record<string, string>;
  time: number;
  /** Number of steps with an `expect`. */
  expects: number;
  notes: string[];
  continuity?: { ignored: string[]; limits: NonNullable<ContinuityOverrides["limits"]>; reason?: string };
}

export function readSimScript(scriptPath: string): SimScript {
  const source = readText(scriptPath);
  try { return JSON.parse(source) as SimScript; }
  catch (e) { throw new CliError(diag("E100", scriptPath, `script is not valid JSON: ${(e as Error).message}`, "fix the JSON syntax")); }
}

const MAX_SIM_SECONDS = 600;

/** Flatten instance subtrees into path → info (paths are `/`-separated, SPEC §21). */
function instanceIndex(inst: WispInstance): Map<string, InstanceSubtreeInfo> {
  const out = new Map<string, InstanceSubtreeInfo>();
  const walk = (list: InstanceSubtreeInfo[]) => { for (const s of list) { out.set(s.path, s); walk(s.children); } };
  walk(getInstanceSubtrees(inst));
  return out;
}

/**
 * Resolve an `expect.states` key: `layer` at the root, or `instancePath/layer` inside a
 * component instance (`chip/look`, `tabs/t2/look`). Returns the state or a diagnostic
 * message that names what does exist.
 */
function stateFor(inst: WispInstance, key: string, index: () => Map<string, InstanceSubtreeInfo>): { state: string } | { error: string; hint: string } {
  // A root layer may itself contain "/" (the validator allows it): it wins over a path.
  const states = inst.states();
  if (Object.prototype.hasOwnProperty.call(states, key)) return { state: states[key]! };
  const slash = key.lastIndexOf("/");
  if (slash < 0) {
    const instances = [...index().keys()];
    return {
      error: `no layer "${key}" at the root`,
      hint: `root layers: ${Object.keys(states).join(", ") || "(none)"}${instances.length ? `; a layer inside an instance is "instance/layer", e.g. "${instances[0]}/${Object.keys(index().get(instances[0]!)!.states)[0] ?? "layer"}"` : ""}`,
    };
  }
  const path = key.slice(0, slash), layer = key.slice(slash + 1);
  const all = index();
  const sub = all.get(path);
  if (!sub) {
    return { error: `no component instance at "${path}"`, hint: `instance paths: ${[...all.keys()].join(", ") || "(none)"}` };
  }
  if (!Object.prototype.hasOwnProperty.call(sub.states, layer)) {
    return {
      error: `instance "${path}" (component "${sub.of}") has no layer "${layer}"`,
      hint: `layers of "${path}": ${Object.keys(sub.states).map((l) => `${path}/${l}`).join(", ") || "(none — the component has no machine)"}`,
    };
  }
  return { state: sub.states[layer]! };
}

export async function runSim(core: CoreApi, doc: WispDoc, script: SimScript, scriptPath: string, opts: SimOptions = {}): Promise<SimResult> {
  const inst = core.createInstance(doc, { seed: script.seed ?? 1 });
  const fps = 60; // fixed 1/60 stepping (errata 0.1.1 §10); script fps is advisory
  const notes: string[] = [];
  if (script.fps && script.fps !== 60) notes.push(`note: sim always steps at 60 fps (script asked for ${script.fps})`);
  const allSteps = [...(script.steps ?? [])].sort((x, y) => x.at - y.at);
  const horizon = script.until ?? Math.max(5, allSteps.at(-1)?.at ?? 0);
  if (!Number.isFinite(horizon) || horizon < 0 || horizon > MAX_SIM_SECONDS) {
    throw new CliError(diag("LIMIT", scriptPath, `simulation horizon must be between 0 and ${MAX_SIM_SECONDS}s; got ${horizon}`, "adjust `until` (and step times) in the sim script"));
  }
  const totalFrames = script.until === undefined ? Math.ceil(horizon * fps) : Math.floor(horizon * fps + 1e-9);
  const lastFrame = totalFrames / fps;
  const steps = allSteps.filter((st) => st.at <= lastFrame + 1e-9);
  const beyondHorizon = allSteps.filter((st) => st.at > lastFrame + 1e-9);
  const trace: string[] = [];
  const failures: Diagnostic[] = [];
  for (const st of beyondHorizon) {
    failures.push(diag("SIM_HORIZON", `/steps/${st.at}`,
      `step at t=${st.at} is beyond the last simulated frame (t=${lastFrame}s, until=${horizon}s) and was not applied`,
      "raise `until` in the script or move the step earlier — an expect past the horizon can never pass"));
  }
  const eventsSinceExpect: string[] = [];
  inst.on("*", (e) => {
    if (e.type === "statechange") trace.push(`t=${e.time.toFixed(2)} statechange ${e.layer}: ${e.from} -> ${e.to}`);
    else if (e.type === "event") { trace.push(`t=${e.time.toFixed(2)} event ${e.name}`); eventsSinceExpect.push(e.name); }
    else trace.push(`t=${e.time.toFixed(2)} input ${e.name}=${String(e.value)}`);
  });

  // SPEC §11 L210: the rule itself (sampling, the burst search, limits and overrides) is
  // src/cli/continuity.ts, shared with Studio; this turns its pops into diagnostics.
  const checkContinuity = !!opts.checkContinuity;
  const contOverrides = script.continuity ?? {};
  const contIgnored = new Set(contOverrides.ignore ?? []);
  const contLimits = contOverrides.limits ?? {};
  const recorder = checkContinuity ? new ContinuityRecorder(doc, contOverrides, totalFrames) : null;
  const recordContinuity = () => recorder!.record(inst);
  const checkContinuityAll = () => {
    for (const pop of recorder!.pops()) {
      const at = pop.start / fps;
      const span = pop.width === 1
        ? `one frame at t=${at.toFixed(2)}`
        : `${pop.width} frames from t=${at.toFixed(2)} to t=${((pop.start + pop.width - 1) / fps).toFixed(2)}`;
      failures.push(diag("L210", pop.prop,
        `${pop.prop} popped ${pop.smallest.toFixed(2)} over ${span} (limit ${pop.limit}, neighbouring frames changed ${pop.neighbour.toFixed(2)}; a burst of up to ${MAX_BURST} frames whose smallest change is more than ${ABRUPT}× the neighbours is a jump)`,
        "make the change continuous (lengthen the transition, ease the keys, or step the host input with a spring) or declare the jump in the script",
        "warning"));
    }
  };

  // Script-supplied snapshot names are untrusted input: they are resolved
  // inside an explicit output directory (default beside the script).
  const snapOutDir = resolve(opts.outDir ?? join(dirname(resolve(scriptPath)), "out"));
  const wantSnapshots = opts.snapshots !== false && steps.some((s) => s.snapshot !== undefined);
  // The canvas binding loads only when a snapshot is actually written.
  const renderToPng = wantSnapshots ? (await import("./raster.ts")).renderToPng : undefined;
  let index: Map<string, InstanceSubtreeInfo> | undefined;
  let expects = 0;

  // SPEC §10 ordering: within a step, expect and snapshot are evaluated
  // FIRST against the pre-drive state; drives then apply and take effect
  // in the following frame.
  const applyStep = (s: SimStep) => {
    const ex = s.expect;
    if (s.snapshot !== undefined && renderToPng) {
      try { writeSnapshot(snapOutDir, s.snapshot, renderToPng(inst.displayList(), { scale: 1 }), !!opts.force); }
      catch (error) {
        if (!(error instanceof CliError)) throw error;
        failures.push(error.diag);
      }
    }
    if (ex) {
      expects++;
      index = undefined; // instance states change every frame
      if (ex.states) for (const [key, want] of Object.entries(ex.states)) {
        const got = stateFor(inst, key, () => (index ??= instanceIndex(inst)));
        if ("error" in got) failures.push(diag("SIM_EXPECT", `/steps/${s.at}/expect/states/${key}`, `at t=${s.at}: expected ${key}=${want}, but ${got.error}`, got.hint));
        else if (got.state !== want) failures.push(diag("SIM_EXPECT", `/steps/${s.at}`, `at t=${s.at}: expected ${key}=${want}, got ${got.state}`, "check the transitions into that state"));
      }
      if (ex.values) for (const [path, checks] of Object.entries(ex.values)) {
        const v = inst.value(path) ?? inst.getInput(path);
        for (const [op, want] of Object.entries(checks)) {
          if (op === "tol") continue;
          const tol = typeof checks["tol"] === "number" ? checks["tol"] : 0;
          let ok = false;
          if (op === "eq" && typeof want === "string") {
            ok = v === want;
          } else {
            const num = typeof v === "number" ? v : typeof v === "boolean" ? (v ? 1 : 0) : NaN;
            const w = typeof want === "boolean" ? (want ? 1 : 0) : typeof want === "number" ? want : NaN;
            ok = op === "eq" ? num === w : op === "gt" ? num > w : op === "lt" ? num < w : op === "gte" ? num >= w : op === "lte" ? num <= w : op === "near" ? Math.abs(num - w) <= tol : false;
          }
          if (!ok) failures.push(diag("SIM_EXPECT", path, `at t=${s.at}: expected ${path} ${op} ${String(want)}, got ${String(v)}`, "check what drives this property"));
        }
      }
      if (ex.drawn || ex.notDrawn) {
        const drawn = drawnIds(inst.displayList());
        for (const id of ex.drawn ?? []) {
          if (!idMatches(drawn, id)) failures.push(diag("SIM_EXPECT", id, `at t=${s.at}: expected "${id}" to be drawn (visible op, non-zero area), but it emitted none`, "check visible/opacity, clip, and that a state or pose shows this node"));
        }
        for (const id of ex.notDrawn ?? []) {
          if (idMatches(drawn, id)) failures.push(diag("SIM_EXPECT", id, `at t=${s.at}: expected "${id}" NOT to be drawn, but it emitted a visible op`, "check which state/pose is showing this node"));
        }
      }
      if (ex.bounds) for (const [id, check] of Object.entries(ex.bounds)) {
        const b = inst.worldBounds(id);
        if (!b) { failures.push(diag("SIM_EXPECT", id, `at t=${s.at}: expected bounds for "${id}", but it has none (not drawn)`, "the node emits no fill geometry right now")); continue; }
        if (check.within) {
          const [wx, wy, ww, wh] = check.within;
          const eps = 0.51;
          if (b.x < wx - eps || b.y < wy - eps || b.x + b.width > wx + ww + eps || b.y + b.height > wy + wh + eps) {
            failures.push(diag("SIM_EXPECT", id, `at t=${s.at}: expected "${id}" within [${check.within.join(",")}], got [${[b.x, b.y, b.width, b.height].map((n) => Math.round(n * 10) / 10).join(",")}]`, "check what moves this node"));
          }
        }
        if (check.minWidth !== undefined && b.width < check.minWidth) failures.push(diag("SIM_EXPECT", id, `at t=${s.at}: expected "${id}" width >= ${check.minWidth}, got ${Math.round(b.width * 10) / 10}`, "check scale/geometry keys"));
        if (check.minHeight !== undefined && b.height < check.minHeight) failures.push(diag("SIM_EXPECT", id, `at t=${s.at}: expected "${id}" height >= ${check.minHeight}, got ${Math.round(b.height * 10) / 10}`, "check scale/geometry keys"));
      }
      if (ex.events) {
        for (const name of ex.events) {
          if (!eventsSinceExpect.includes(name)) failures.push(diag("SIM_EXPECT", `/steps/${s.at}`, `at t=${s.at}: expected event "${name}" since the previous expect, saw [${eventsSinceExpect.join(", ") || "none"}]`, "check the clip event time or the emit action"));
        }
      }
      if (ex.settled !== undefined && inst.settled !== ex.settled) {
        failures.push(diag(
          "SIM_EXPECT",
          `/steps/${s.at}`,
          `at t=${s.at}: expected settled=${String(ex.settled)}, got ${String(inst.settled)}${!inst.settled ? ` (${inst.awake().join("; ")})` : ""}`,
          "run `wisp inspect --why-awake` to see what keeps the animation awake",
        ));
      }
      eventsSinceExpect.length = 0;
    }
    if (s.pointer === null) inst.pointerLeave();
    else if (s.pointer) inst.pointerMove(s.pointer[0], s.pointer[1]);
    if (s.down) inst.pointerDown(s.down[0], s.down[1]);
    if (s.up) inst.pointerUp(s.up[0], s.up[1]);
    if (s.cancel === true) inst.pointerCancel();
    if (s.click) { inst.pointerDown(s.click[0], s.click[1]); inst.pointerUp(s.click[0], s.click[1]); }
    for (const [k, v] of Object.entries(s.set ?? {})) {
      const problem = checkInputDrive(doc, k, v);
      if (problem) failures.push({ ...problem, path: `/steps/${s.at}/set/${k}` });
      else inst.setInput(k, v);
    }
    if (s.fire) {
      const problem = checkTriggerFire(doc, s.fire);
      if (problem) failures.push({ ...problem, path: `/steps/${s.at}/fire` });
      else inst.fire(s.fire);
    }
  };

  let idx = 0;
  inst.advance(0);
  while (idx < steps.length && steps[idx]!.at <= 0) applyStep(steps[idx++]!);
  if (checkContinuity) recordContinuity();
  for (let f = 1; f <= totalFrames; f++) {
    inst.advance(1 / fps);
    const t = f / fps;
    if (checkContinuity) recordContinuity();
    while (idx < steps.length && steps[idx]!.at <= t + 1e-9) applyStep(steps[idx++]!);
  }
  if (checkContinuity) checkContinuityAll();
  const failed = failures.some((d) => d.code === "SIM_EXPECT" || d.severity === "error") || (checkContinuity && failures.length > 0);
  return {
    ok: !failed,
    trace,
    diagnostics: failures,
    states: inst.states(),
    time: inst.time,
    expects,
    notes,
    ...(checkContinuity ? { continuity: { ignored: [...contIgnored], limits: contLimits, ...(contOverrides.reason ? { reason: contOverrides.reason } : {}) } } : {}),
  };
}

/** The human transcript of `wisp sim` (unchanged format). */
export function printSim(write: Write, r: SimResult): void {
  r.notes.forEach((l) => write(l));
  r.trace.forEach((l) => write(l));
  const c = r.continuity;
  if (c && (c.ignored.length || c.reason)) {
    write(`continuity: ignoring [${c.ignored.join(", ") || "none"}]${Object.keys(c.limits).length ? `; limits ${JSON.stringify(c.limits)}` : ""}${c.reason ? ` (reason: ${c.reason})` : ""}`);
  }
  write(`states: ${JSON.stringify(r.states)}  t=${r.time.toFixed(2)}`);
  for (const d of r.diagnostics) { write(`${d.code} ${d.path}: ${d.message}`); if (d.hint) write(`  hint: ${d.hint}`); }
  if (r.diagnostics.some((d) => d.code === "L210")) write(continuityHelp(c?.limits ?? {}));
  write(r.ok ? "sim ok" : "SIM FAILED");
}
export const continuityHelp = (limits: NonNullable<ContinuityOverrides["limits"]>) =>
  `L210 limits (per frame at 60 fps): rotation ${limits.rotation ?? 14}°, position ${limits.position ?? 16}px, scale ${limits.scale ?? 0.25}, opacity ${limits.opacity ?? 0.4}\n` +
  `deliberate jump? declare it in the script: "continuity": { "ignore": ["node.prop"], "limits": { "position": 40 }, "reason": "..." } (fast smooth motion never needs this)`;

/** Visible drawn ids in a display list: path ops with opacity > 0.01 and nonzero painted bounds. */
export function drawnIds(list: DisplayList): Set<string> {
  const ids = new Set<string>();
  const visibleFill = (paint: ResolvedPaint | undefined): boolean => {
    if (!paint) return false;
    return paint.type === "solid" ? paint.color[3] > 0 : paint.stops.some((stop) => stop.color[3] > 0);
  };
  for (const op of list.ops) {
    if (op.op !== "path" || op.opacity <= 0.01) continue;
    if (visibleFill(op.fill)) {
      const bounds = pathBounds(op.segs, op.transform);
      if (bounds && bounds.width > 0 && bounds.height > 0) {
        ids.add(op.id);
        continue;
      }
    }
    const stroke = op.stroke;
    if (!stroke || stroke.width <= 0 || stroke.color[3] <= 0) continue;
    const segs = op.strokeSegs ?? op.segs;
    if (!segs.some(([command]) => command === "L" || command === "C")) continue;
    const bounds = pathBounds(segs, op.transform);
    if (!bounds || (bounds.width === 0 && bounds.height === 0)) continue;
    const [a, b, c, d] = op.transform;
    // Expand both sides by half the local stroke width projected onto each output axis.
    const width = bounds.width + stroke.width * Math.hypot(a, c);
    const height = bounds.height + stroke.width * Math.hypot(b, d);
    if (width > 0 && height > 0) ids.add(op.id);
  }
  return ids;
}
const idMatches = (drawn: Set<string>, pattern: string): boolean =>
  pattern.endsWith("*") ? [...drawn].some((id) => id.startsWith(pattern.slice(0, -1))) : drawn.has(pattern);

function writeSnapshot(outDir: string, name: string, png: Buffer, force: boolean): void {
  const badPath = () => new CliError(diag("SNAPSHOT_PATH", name,
    `snapshot "${name}" must resolve to a file inside ${outDir}`, "use a relative file name inside --out"));
  const path = relative(outDir, resolve(outDir, name));
  if (!path || isAbsolute(name) || isAbsolute(path) || path === ".." || path.startsWith(".." + sep)) throw badPath();

  mkdirSync(outDir, { recursive: true });
  const root = realpathSync(outDir);
  const parts = path.split(sep);
  if (parts.length > 1 && parts[0] === basename(outDir)) parts.shift();
  const file = parts.pop()!;
  let dir = root;
  for (const part of parts) {
    dir = join(dir, part);
    if (!lstatSync(dir, { throwIfNoEntry: false })) mkdirSync(dir);
    if (!lstatSync(dir).isDirectory()) throw badPath();
  }
  const dest = join(dir, file);
  const exists = () => new CliError(diag("SNAPSHOT_EXISTS", dest,
    `snapshot destination already exists: ${dest}`, "delete it or rerun with --force to overwrite"));
  const entry = lstatSync(dest, { throwIfNoEntry: false });
  if (entry && !force) throw exists();
  if (entry && !entry.isFile()) throw badPath();

  if (!force) {
    try { writeFileSync(dest, png, { flag: "wx" }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") throw exists();
      throw error;
    }
    return;
  }
  // Replace the directory entry atomically so a linked target is never opened for writing.
  const staging = mkdtempSync(join(dir, ".wisp-snapshot-"));
  try {
    const pending = join(staging, "frame.png");
    writeFileSync(pending, png);
    renameSync(pending, dest);
  } finally { rmSync(staging, { recursive: true, force: true }); }
}
