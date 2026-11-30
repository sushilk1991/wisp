/**
 * Conformance helpers.
 *
 * Black-box: everything here goes through `CoreApi` (`parse`, `lint`,
 * `createInstance`) and the public `WispInstance` surface in `types.ts`.
 * No engine internals are imported, so a test failure always means the
 * observable behaviour differs from SPEC.md.
 */
import { describe, it, expect, vi } from "vitest";
import { parse, createInstance } from "../../src/core/index.ts";

vi.mock("../../src/core/index.ts", async (reference) => {
  if (process.env.WISP_ENGINE !== "wasm") return reference();
  const [{ readFile }, engine] = await Promise.all([
    import("node:fs/promises"),
    import("../../src/core-wasm/index.ts"),
  ]);
  const bytes = await readFile(new URL("../../dist/core-wasm/wisp_wasm_bg.wasm", import.meta.url));
  await engine.initWispWasm(new Uint8Array(bytes));
  return engine.core;
});
import type {
  WispDoc,
  WispInstance,
  DisplayList,
  DrawOp,
  WispEvent,
  InstanceOptions,
  Diagnostic,
} from "../../src/core/types.ts";

export { describe, it, expect };
export type { WispDoc, WispInstance, DisplayList, DrawOp, WispEvent, Diagnostic };

export type PathOp = Extract<DrawOp, { op: "path" }>;
export type ClipOp = Extract<DrawOp, { op: "clip" }>;

/** 60 fps step, the rate the CLI uses (SPEC §1.4). */
export const DT = 1 / 60;

/** A red 100×100 rect centered on the 400×300 artboard, id `n`. */
export const rect = (p: Record<string, unknown> = {}) => ({
  id: "n",
  type: "rect" as const,
  cx: 200,
  cy: 150,
  width: 100,
  height: 100,
  fill: "#ff0000",
  ...p,
});

/**
 * Build a valid instance from a partial document. Throws if it does not parse.
 * The document is deliberately loosely typed: tests are written against
 * SPEC.md, so a document that does not typecheck is still a legal subject
 * (and `parse` is the thing under test for §12).
 */
export function mk(p: Record<string, unknown> = {}, opts?: InstanceOptions): WispInstance {
  const raw = {
    wisp: "0.1",
    name: "t",
    artboard: { width: 400, height: 300 },
    nodes: [],
    ...p,
  };
  const r = parse(raw);
  const errors = r.diagnostics.filter((d: Diagnostic) => d.severity === "error");
  if (errors.length > 0) throw new Error("unexpected diagnostics: " + JSON.stringify(errors));
  if (!r.doc) throw new Error("parse produced no doc");
  return createInstance(r.doc, opts);
}

/** Validate a raw document and return its diagnostics without throwing. */
export function diags(raw: unknown): Diagnostic[] {
  const doc = raw as Record<string, unknown>;
  const withBoilerplate =
    doc && typeof doc === "object" && !("wisp" in doc)
      ? { wisp: "0.1", name: "t", artboard: { width: 400, height: 300 }, nodes: [], ...doc }
      : raw;
  return parse(withBoilerplate).diagnostics;
}

/** Assert that `code` is reported, with a JSON pointer path and a hint. */
export function expectCode(raw: unknown, code: string, sev: "error" | "warning" = "error"): Diagnostic {
  const all = diags(raw);
  const hit = all.find((d) => d.code === code);
  if (!hit) throw new Error(`expected ${code}, got ${JSON.stringify(all, null, 1)}`);
  expect(hit.severity).toBe(sev);
  expect(typeof hit.hint).toBe("string");
  expect((hit.hint ?? "").length).toBeGreaterThan(0);
  expect(hit.path.startsWith("/")).toBe(true);
  return hit;
}

/** Advance `n` steps of `dt`. */
export function step(inst: WispInstance, n = 1, dt = DT): void {
  for (let i = 0; i < n; i++) inst.advance(dt);
}

/** Collect every event the instance emits from now on. */
export function events(inst: WispInstance): WispEvent[] {
  const out: WispEvent[] = [];
  inst.on("*", (e) => out.push(e));
  return out;
}

/** Names of `event`-type events (clip events + `emit` actions). */
export function eventNames(list: WispEvent[]): string[] {
  return list.filter((e): e is Extract<WispEvent, { type: "event" }> => e.type === "event").map((e) => e.name);
}

/** `[from, to]` pairs of every `statechange`. */
export function stateChanges(list: WispEvent[]): [string, string][] {
  return list
    .filter((e): e is Extract<WispEvent, { type: "statechange" }> => e.type === "statechange")
    .map((e) => [e.from, e.to]);
}

/** Resolved numeric value of a property. */
export function num(inst: WispInstance, path: string): number {
  const v = inst.value(path);
  if (typeof v !== "number") throw new Error(`expected number at ${path}, got ${String(v)}`);
  return v;
}

export function bool(inst: WispInstance, path: string): boolean {
  const v = inst.value(path);
  if (typeof v !== "boolean") throw new Error(`expected boolean at ${path}, got ${String(v)}`);
  return v;
}

export function list(inst: WispInstance): DisplayList {
  return inst.displayList();
}

export function ops(inst: WispInstance): DrawOp[] {
  return inst.displayList().ops;
}

export function pathOps(inst: WispInstance): PathOp[] {
  return ops(inst).filter((o): o is PathOp => o.op === "path");
}

/** Path ops whose source id starts with `prefix` (particles are `e#3`). */
export function pathOpsWithPrefix(inst: WispInstance, prefix: string): PathOp[] {
  return pathOps(inst).filter((o) => o.id.startsWith(prefix));
}

export function pathOp(inst: WispInstance, id = "n"): PathOp {
  const hit = pathOps(inst).find((o) => o.id === id);
  if (!hit) throw new Error(`no path op for ${id}: ${JSON.stringify(pathOps(inst).map((o) => o.id))}`);
  return hit;
}

/** Number of numeric segments in a path op (M/L/Z/C all counted). */
export function segCount(op: PathOp): number {
  return op.segs.length;
}

/** The `t`-th numeric triple of a normalised segment list, by segment index. */
export function seg(op: PathOp, index: number): (string | number)[] {
  return op.segs[index] as unknown as (string | number)[];
}

/** A constant-value clip on one property, so a state drives exactly that. */
export function constClip(prop: string, value: number | string | boolean, duration = 1) {
  return { duration, tracks: { [prop]: [{ t: 0, v: value }] } };
}

/** One-layer machine with `states` and `transitions`. */
export function layer(states: Record<string, unknown>, opts: { initial?: string; transitions?: unknown[]; name?: string; mode?: "override" | "add" } = {}) {
  const names = Object.keys(states);
  return {
    name: opts.name ?? "l",
    initial: opts.initial ?? names[0]!,
    states,
    ...(opts.transitions ? { transitions: opts.transitions } : {}),
    ...(opts.mode ? { mode: opts.mode } : {}),
  };
}

/** A transition that always holds (SPEC §5.1 requires a condition, E145). */
export function always(from: string | string[], to: string, extra: Record<string, unknown> = {}) {
  return { from, to, when: "true", ...extra };
}
