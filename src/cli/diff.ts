/**
 * `wisp diff`: semantic difference between two Wisp documents, written
 * like a code review. Stable under key reordering and formatting
 * (canonical JSON comparison). Works on the authored JSON, not the
 * normalized doc, so diffs name what the author wrote.
 */
import { createCanvas } from "@napi-rs/canvas";
import type { Clip, Node, WispDoc, WispInstance } from "../core/types.ts";
import { childNodes } from "../core/props.ts";
import { renderToCanvas } from "./raster.ts";

export interface DiffEntry { kind: string; path: string; message: string }
export interface DiffResult { changes: DiffEntry[] }

type Raw = Record<string, unknown>;

export const canon = (v: unknown): string => {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "undefined";
  if (Array.isArray(v)) return `[${v.map(canon).join(",")}]`;
  return `{${Object.keys(v as Raw).sort().map((k) => `${JSON.stringify(k)}:${canon((v as Raw)[k])}`).join(",")}}`;
};
const eq = (a: unknown, b: unknown) => canon(a) === canon(b);
const fmt = (v: unknown): string => {
  if (v === undefined) return "(none)";
  if (typeof v === "string") return v;
  if (typeof v === "number") return String(Math.round(v * 1000) / 1000);
  return canon(v);
};

export function diffDocs(a: WispDoc, b: WispDoc): DiffResult {
  const changes: DiffEntry[] = [];
  const add = (kind: string, path: string, message: string) => changes.push({ kind, path, message });
  const rawA = a as unknown as Raw, rawB = b as unknown as Raw;

  for (const k of ["name", "description", "wisp"] as const) {
    if (!eq(rawA[k], rawB[k])) add("changed", `/${k}`, `\`${k}\`: ${fmt(rawA[k])} → ${fmt(rawB[k])}`);
  }
  const artA = (rawA["artboard"] ?? {}) as Raw, artB = (rawB["artboard"] ?? {}) as Raw;
  for (const k of ["width", "height", "background"]) {
    if (!eq(artA[k], artB[k])) add("changed", `/artboard/${k}`, `artboard \`${k}\`: ${fmt(artA[k])} → ${fmt(artB[k])}`);
  }
  diffRecord(add, "palette color", "/palette", (rawA["palette"] ?? {}) as Raw, (rawB["palette"] ?? {}) as Raw,
    (name, x, y) => `\`$${name}\`: ${fmt(x)} → ${fmt(y)}`);

  diffNodes(add, a, b);
  diffPoses(add, a, b);
  diffClips(add, a, b);
  diffMachine(add, a, b);
  diffBindings(add, a, b);
  return { changes };
}

function diffRecord(
  add: (k: string, p: string, m: string) => void, what: string, base: string,
  a: Raw, b: Raw, changedMsg: (name: string, x: unknown, y: unknown) => string,
): void {
  for (const name of Object.keys(a)) {
    if (!(name in b)) add("removed", `${base}/${name}`, `${what} \`${name}\` removed`);
    else if (!eq(a[name], b[name])) add("changed", `${base}/${name}`, changedMsg(name, a[name], b[name]));
  }
  for (const name of Object.keys(b)) if (!(name in a)) add("added", `${base}/${name}`, `${what} \`${name}\` added`);
}

interface FlatNode { node: Node; parent: string | null; pointer: string; childIds: string[] }
function flatten(doc: WispDoc): Map<string, FlatNode> {
  const out = new Map<string, FlatNode>();
  const walk = (nodes: Node[], parent: string | null, base: string) => {
    nodes.forEach((n, i) => {
      const pointer = `${base}/${i}`;
      const kids = childNodes(n);
      const childIds = kids ? kids.map((c) => c.id) : [];
      out.set(n.id, { node: n, parent, pointer, childIds });
      if (kids) walk(kids, n.id, `${pointer}/children`);
    });
  };
  walk(doc.nodes, null, "/nodes");
  return out;
}

function diffNodes(add: (k: string, p: string, m: string) => void, a: WispDoc, b: WispDoc): void {
  const fa = flatten(a), fb = flatten(b);
  for (const [id, x] of fa) {
    const y = fb.get(id);
    if (!y) { add("removed", x.pointer, `node \`${id}\` removed (was under \`${x.parent ?? "root"}\`)`); continue; }
    if (x.node.type !== y.node.type) add("changed", y.pointer, `node \`${id}\`: type ${x.node.type} → ${y.node.type}`);
    if (x.parent !== y.parent) add("moved", y.pointer, `node \`${id}\` moved from \`${x.parent ?? "root"}\` to \`${y.parent ?? "root"}\``);
    const keys = new Set([...Object.keys(x.node), ...Object.keys(y.node)]);
    keys.delete("children"); keys.delete("id"); keys.delete("type");
    for (const k of [...keys].sort()) {
      const vx = (x.node as unknown as Raw)[k], vy = (y.node as unknown as Raw)[k];
      if (!eq(vx, vy)) add("changed", `${y.pointer}/${k}`, `node \`${id}\`: \`${k}\`: ${fmt(vx)} → ${fmt(vy)}`);
    }
    if (childNodes(x.node) && childNodes(y.node)) {
      const sameSet = x.childIds.length === y.childIds.length && x.childIds.every((c) => y.childIds.includes(c));
      if (sameSet && canon(x.childIds) !== canon(y.childIds)) {
        add("changed", `${y.pointer}/children`, `node \`${id}\`: children reordered (draw order changed): [${x.childIds.join(", ")}] → [${y.childIds.join(", ")}]`);
      }
    }
  }
  for (const [id, y] of fb) if (!fa.has(id)) add("added", y.pointer, `node \`${id}\` added under \`${y.parent ?? "root"}\``);
  const orderA = a.nodes.map((n) => n.id), orderB = b.nodes.map((n) => n.id);
  if (orderA.length === orderB.length && orderA.every((id) => orderB.includes(id)) && canon(orderA) !== canon(orderB)) {
    add("changed", "/nodes", `top-level nodes reordered (draw order changed): [${orderA.join(", ")}] → [${orderB.join(", ")}]`);
  }
}

function diffPoses(add: (k: string, p: string, m: string) => void, a: WispDoc, b: WispDoc): void {
  diffRecord(add, "pose", "/poses", (a.poses ?? {}) as unknown as Raw, (b.poses ?? {}) as unknown as Raw, (name, x, y) => {
    const px = x as Raw, py = y as Raw;
    const parts: string[] = [];
    for (const k of Object.keys(px)) {
      if (!(k in py)) parts.push(`\`${k}\` removed (was ${fmt(px[k])})`);
      else if (!eq(px[k], py[k])) parts.push(`\`${k}\`: ${fmt(px[k])} → ${fmt(py[k])}`);
    }
    for (const k of Object.keys(py)) if (!(k in px)) parts.push(`\`${k}\` added (${fmt(py[k])})`);
    return `pose \`${name}\`: ${parts.join("; ")}`;
  });
}

function diffClips(add: (k: string, p: string, m: string) => void, a: WispDoc, b: WispDoc): void {
  const ca = a.clips ?? {}, cb = b.clips ?? {};
  for (const name of Object.keys(ca)) if (!(name in cb)) add("removed", `/clips/${name}`, `clip \`${name}\` removed`);
  for (const name of Object.keys(cb)) if (!(name in ca)) add("added", `/clips/${name}`, `clip \`${name}\` added`);
  for (const name of Object.keys(ca)) {
    const x = ca[name]!, y = cb[name];
    if (!y) continue;
    const base = `/clips/${name}`;
    if (x.duration !== y.duration) add("changed", `${base}/duration`, `clip \`${name}\`: duration ${fmt(x.duration)}s → ${fmt(y.duration)}s`);
    if ((x.loop ?? "loop") !== (y.loop ?? "loop")) add("changed", `${base}/loop`, `clip \`${name}\`: loop ${x.loop ?? "loop"} → ${y.loop ?? "loop"}`);
    diffTracks(add, name, base, x, y);
    if (!eq(x.poses ?? [], y.poses ?? [])) add("changed", `${base}/poses`, `clip \`${name}\`: pose keys changed: ${fmt(x.poses ?? [])} → ${fmt(y.poses ?? [])}`);
    if (!eq(x.osc ?? {}, y.osc ?? {})) add("changed", `${base}/osc`, `clip \`${name}\`: oscillators changed: ${fmt(x.osc ?? {})} → ${fmt(y.osc ?? {})}`);
    if (!eq(x.oscEnvelope, y.oscEnvelope)) add("changed", `${base}/oscEnvelope`, `clip \`${name}\`: oscEnvelope ${fmt(x.oscEnvelope)} → ${fmt(y.oscEnvelope)}`);
    if (!eq(x.events ?? [], y.events ?? [])) add("changed", `${base}/events`, `clip \`${name}\`: events changed: ${fmt(x.events ?? [])} → ${fmt(y.events ?? [])}`);
  }
}

function diffTracks(add: (k: string, p: string, m: string) => void, clip: string, base: string, x: Clip, y: Clip): void {
  const ta = x.tracks ?? {}, tb = y.tracks ?? {};
  for (const prop of Object.keys(ta)) if (!(prop in tb)) add("removed", `${base}/tracks/${prop}`, `clip \`${clip}\`: track \`${prop}\` removed`);
  for (const prop of Object.keys(tb)) if (!(prop in ta)) add("added", `${base}/tracks/${prop}`, `clip \`${clip}\`: track \`${prop}\` added`);
  for (const prop of Object.keys(ta)) {
    const vx = ta[prop]!, vy = tb[prop];
    if (vy === undefined || eq(vx, vy)) continue;
    const path = `${base}/tracks/${prop}`;
    if (!Array.isArray(vx) || !Array.isArray(vy)) {
      add("changed", path, `clip \`${clip}\`: \`${prop}\`: ${fmt(vx)} → ${fmt(vy)}`);
      continue;
    }
    if (vx.length !== vy.length) add("changed", path, `clip \`${clip}\`: \`${prop}\` key count ${vx.length} → ${vy.length}`);
    for (let i = 0; i < Math.min(vx.length, vy.length); i++) {
      const kx = vx[i]!, ky = vy[i]!;
      const parts: string[] = [];
      if (kx.t !== ky.t) parts.push(`t ${fmt(kx.t)} → ${fmt(ky.t)}`);
      if (!eq(kx.v, ky.v)) parts.push(`v ${fmt(kx.v)} → ${fmt(ky.v)}`);
      if (!eq(kx.ease, ky.ease)) parts.push(`ease ${fmt(kx.ease)} → ${fmt(ky.ease)}`);
      if (parts.length) add("changed", `${path}/${i}`, `clip \`${clip}\`: \`${prop}\` key ${i}: ${parts.join(", ")}`);
    }
  }
}

function diffMachine(add: (k: string, p: string, m: string) => void, a: WispDoc, b: WispDoc): void {
  const ma = a.machine, mb = b.machine;
  if (!ma && !mb) return;
  if (!ma || !mb) { add(mb ? "added" : "removed", "/machine", `state machine ${mb ? "added" : "removed"}`); return; }
  diffRecord(add, "input", "/machine/inputs", (ma.inputs ?? {}) as unknown as Raw, (mb.inputs ?? {}) as unknown as Raw,
    (name, x, y) => `input \`${name}\`: ${fmt(x)} → ${fmt(y)}`);

  const layers = new Set([...ma.layers.map((l) => l.name), ...mb.layers.map((l) => l.name)]);
  for (const lname of layers) {
    const la = ma.layers.find((l) => l.name === lname), lb = mb.layers.find((l) => l.name === lname);
    const lbase = `/machine/layers/${lname}`;
    if (!la || !lb) { add(lb ? "added" : "removed", lbase, `layer \`${lname}\` ${lb ? "added" : "removed"}`); continue; }
    if ((la.mode ?? "override") !== (lb.mode ?? "override")) add("changed", `${lbase}/mode`, `layer \`${lname}\`: mode ${la.mode ?? "override"} → ${lb.mode ?? "override"}`);
    if (la.initial !== lb.initial) add("changed", `${lbase}/initial`, `layer \`${lname}\`: initial state \`${la.initial}\` → \`${lb.initial}\``);
    for (const sn of Object.keys(la.states)) if (!(sn in lb.states)) add("removed", `${lbase}/states/${sn}`, `state \`${sn}\` removed from layer \`${lname}\``);
    for (const sn of Object.keys(lb.states)) if (!(sn in la.states)) add("added", `${lbase}/states/${sn}`, `state \`${sn}\` added to layer \`${lname}\``);
    for (const sn of Object.keys(la.states)) {
      const sa = la.states[sn]!, sb = lb.states[sn];
      if (!sb || eq(sa, sb)) continue;
      for (const k of ["clip", "pose", "speed"] as const) {
        if (!eq(sa[k], sb[k])) add("changed", `${lbase}/states/${sn}/${k}`, `state \`${sn}\` in layer \`${lname}\`: \`${k}\`: ${fmt(sa[k])} → ${fmt(sb[k])}`);
      }
      for (const k of ["blend", "onEnter", "onExit", "note"] as const) {
        if (!eq(sa[k], sb[k])) add("changed", `${lbase}/states/${sn}/${k}`, `state \`${sn}\` in layer \`${lname}\`: \`${k}\` changed`);
      }
    }
    const tKey = (t: NonNullable<typeof la.transitions>[number]) => `${canon(t.from)}→${t.to}`;
    const byKeyA = new Map((la.transitions ?? []).map((t) => [tKey(t), t]));
    const byKeyB = new Map((lb.transitions ?? []).map((t) => [tKey(t), t]));
    for (const [k, t] of byKeyA) {
      const u = byKeyB.get(k);
      if (!u) { add("removed", `${lbase}/transitions`, `layer \`${lname}\`: transition ${fmt(t.from)} → \`${t.to}\` removed`); continue; }
      if (eq(t, u)) continue;
      const parts: string[] = [];
      for (const f of ["when", "after", "onDone", "duration", "ease"] as const) {
        if (!eq(t[f], u[f])) parts.push(`\`${f}\`: ${fmt(t[f])} → ${fmt(u[f])}`);
      }
      add("changed", `${lbase}/transitions`, `layer \`${lname}\`: transition ${fmt(t.from)} → \`${t.to}\` changed: ${parts.join(", ") || fmt(u)}`);
    }
    for (const [k, t] of byKeyB) if (!byKeyA.has(k)) add("added", `${lbase}/transitions`, `layer \`${lname}\`: transition ${fmt(t.from)} → \`${t.to}\` added${t.when ? ` when \`${t.when}\`` : ""}${t.after !== undefined ? ` after ${fmt(t.after)}` : ""}${t.onDone ? " onDone" : ""}`);
  }
  const lisKey = (l: NonNullable<typeof ma.listeners>[number]) => `${l.on}|${l.target ?? ""}`;
  const lisA = new Map((ma.listeners ?? []).map((l) => [lisKey(l), l]));
  const lisB = new Map((mb.listeners ?? []).map((l) => [lisKey(l), l]));
  for (const [k, l] of lisA) {
    const u = lisB.get(k);
    if (!u) add("removed", "/machine/listeners", `listener \`${l.on}\`${l.target ? ` on \`${l.target}\`` : ""} removed`);
    else if (!eq(l, u)) add("changed", "/machine/listeners", `listener \`${l.on}\`${l.target ? ` on \`${l.target}\`` : ""} changed: ${fmt(l)} → ${fmt(u)}`);
  }
  for (const [k, l] of lisB) if (!lisA.has(k)) add("added", "/machine/listeners", `listener \`${l.on}\`${l.target ? ` on \`${l.target}\`` : ""} added`);
}

function diffBindings(add: (k: string, p: string, m: string) => void, a: WispDoc, b: WispDoc): void {
  const ba = a.bindings ?? [], bb = b.bindings ?? [];
  const key = (x: (typeof ba)[number]) => x.target;
  const mapOf = (xs: typeof ba) => {
    const m = new Map<string, typeof ba>();
    for (const x of xs) m.set(key(x), [...(m.get(key(x)) ?? []), x]);
    return m;
  };
  const ma = mapOf(ba), mb = mapOf(bb);
  for (const target of new Set([...ma.keys(), ...mb.keys()])) {
    const xs = ma.get(target) ?? [], ys = mb.get(target) ?? [];
    for (let i = 0; i < Math.max(xs.length, ys.length); i++) {
      if (!xs[i]) add("added", "/bindings", `binding for \`${target}\` added: \`${ys[i]!.expr}\``);
      else if (!ys[i]) add("removed", "/bindings", `binding for \`${target}\` removed (was \`${xs[i]!.expr}\`)`);
      else if (!eq(xs[i], ys[i])) add("changed", "/bindings", `binding for \`${target}\` changed: ${fmt(xs[i])} → ${fmt(ys[i])}`);
    }
  }
}

// ── rendered-state comparison (for -o diff.png) ─────────────────────────

export interface StateFrame { layer: string; state: string; a?: ReturnType<typeof renderToCanvas>; b?: ReturnType<typeof renderToCanvas>; diffRatio: number }

function advance(inst: WispInstance, seconds: number): void {
  const n = Math.round(seconds * 60);
  if (n <= 0) { inst.advance(0); return; }
  for (let i = 0; i < n; i++) inst.advance(1 / 60);
}
function stateWindow(doc: WispDoc, layerName: string, state: string): number {
  const layer = doc.machine?.layers.find((l) => l.name === layerName);
  const st = layer?.states[state];
  const durs = [st?.clip, ...(st?.blend?.clips.map((c) => c.clip) ?? [])]
    .map((c) => (c ? doc.clips?.[c]?.duration : undefined)).filter((d): d is number => !!d);
  return durs.length ? Math.min(Math.min(...durs) / 2, 0.6) : 0.3;
}
function frameFor(create: (doc: WispDoc) => WispInstance, doc: WispDoc, layer: string, state: string, scale: number) {
  const inst = create(doc);
  try { inst.forceState(layer, state); } catch { return undefined; }
  advance(inst, stateWindow(doc, layer, state));
  if (inst.states()[layer] !== state) {
    try { inst.forceState(layer, state); } catch { /* keep frame */ }
    advance(inst, stateWindow(doc, layer, state));
  }
  return renderToCanvas(inst.displayList(), { scale });
}
function pixelDiff(a: ReturnType<typeof renderToCanvas>, b: ReturnType<typeof renderToCanvas>): number {
  if (a.width !== b.width || a.height !== b.height) return 1;
  const da = a.getContext("2d").getImageData(0, 0, a.width, a.height).data;
  const db = b.getContext("2d").getImageData(0, 0, b.width, b.height).data;
  let diff = 0;
  const total = a.width * a.height;
  for (let i = 0; i < da.length; i += 4) {
    if (Math.abs(da[i]! - db[i]!) > 8 || Math.abs(da[i + 1]! - db[i + 1]!) > 8 || Math.abs(da[i + 2]! - db[i + 2]!) > 8 || Math.abs(da[i + 3]! - db[i + 3]!) > 8) diff++;
  }
  return total ? diff / total : 0;
}

export function changedStateFrames(
  create: (doc: WispDoc) => WispInstance, a: WispDoc, b: WispDoc, scale: number,
): StateFrame[] {
  const pairs: { layer: string; state: string }[] = [];
  const layerNames = new Set([...(a.machine?.layers ?? []), ...(b.machine?.layers ?? [])].map((l) => l.name));
  for (const layer of layerNames) {
    const states = new Set([
      ...Object.keys(a.machine?.layers.find((l) => l.name === layer)?.states ?? {}),
      ...Object.keys(b.machine?.layers.find((l) => l.name === layer)?.states ?? {}),
    ]);
    for (const state of states) pairs.push({ layer, state });
  }
  if (!pairs.length) pairs.push({ layer: "(rest)", state: "(rest)" });
  const out: StateFrame[] = [];
  for (const { layer, state } of pairs) {
    const isRest = layer === "(rest)";
    const fa = isRest ? renderToCanvas(create(a).displayList(), { scale }) : frameFor(create, a, layer, state, scale);
    const fb = isRest ? renderToCanvas(create(b).displayList(), { scale }) : frameFor(create, b, layer, state, scale);
    const ratio = fa && fb ? pixelDiff(fa, fb) : 1;
    if (ratio > 0.001) out.push({ layer, state, a: fa, b: fb, diffRatio: ratio });
  }
  return out;
}

export function renderDiffSheet(frames: StateFrame[]): Buffer {
  const pad = 8, bar = 22;
  const cw = Math.max(...frames.flatMap((f) => [f.a?.width ?? 0, f.b?.width ?? 0]));
  const ch = Math.max(...frames.flatMap((f) => [f.a?.height ?? 0, f.b?.height ?? 0]));
  const canvas = createCanvas(pad * 3 + cw * 2, pad + frames.length * (ch + bar + pad));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#767676"; ctx.fillRect(0, 0, canvas.width, canvas.height);
  frames.forEach((f, i) => {
    const y = pad + i * (ch + bar + pad);
    const cell = (img: typeof f.a, x: number, label: string) => {
      ctx.fillStyle = "#575757"; ctx.fillRect(x, y, cw, ch);
      if (img) ctx.drawImage(img as never, x, y);
      ctx.fillStyle = "#222222"; ctx.fillRect(x, y + ch, cw, bar);
      ctx.fillStyle = "#ffffff"; ctx.font = "13px sans-serif"; ctx.textBaseline = "middle";
      ctx.fillText(label, x + 6, y + ch + bar / 2 + 1, cw - 12);
    };
    const base = f.layer === "(rest)" ? "rest" : `${f.layer}=${f.state}`;
    cell(f.a, pad, `${base} — A`);
    cell(f.b, pad * 2 + cw, `${base} — B (diff ${(f.diffRatio * 100).toFixed(1)}%)`);
  });
  return canvas.toBuffer("image/png");
}
