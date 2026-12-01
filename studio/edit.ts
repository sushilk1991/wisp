/**
 * Studio's edit model: pure functions, no DOM.
 *
 * Edits are applied to the document's *source text*, never to the parsed
 * document: `parse` fills defaults, so serialising its output would rewrite
 * the whole file. Instead each edit splices one JSON value in place (or
 * inserts one missing key), so a downloaded file differs from the source in
 * exactly the edited places and keeps its hand formatting.
 */
import type { Binding, Clip, Machine, Node, Pose, WispDoc } from "../src/core/types.ts";
import { childNodes, parsePropPath } from "../src/core/props.ts";

export type JsonPath = (string | number)[];

// ───────────────────────── Locating values in JSON text ─────────────────────────

interface Member {
  key: string;
  keyStart: number;
  valueStart: number;
  valueEnd: number;
}

interface Located {
  start: number;
  end: number;
  kind: "object" | "array" | "scalar";
  /** Object members (only for kind "object"). */
  members?: Member[];
}

class Cursor {
  pos = 0;
  constructor(readonly text: string) {}
  ws(): void {
    const t = this.text;
    while (this.pos < t.length) {
      const c = t.charCodeAt(this.pos);
      if (c === 32 || c === 9 || c === 10 || c === 13) this.pos++;
      else break;
    }
  }
  peek(): string {
    return this.text[this.pos] ?? "";
  }
  expect(ch: string): void {
    if (this.text[this.pos] !== ch) throw new Error(`expected '${ch}' at ${this.pos}`);
    this.pos++;
  }
  string(): string {
    const start = this.pos;
    this.expect('"');
    const t = this.text;
    while (this.pos < t.length) {
      const c = t[this.pos];
      if (c === "\\") this.pos += 2;
      else if (c === '"') {
        this.pos++;
        return JSON.parse(t.slice(start, this.pos)) as string;
      } else this.pos++;
    }
    throw new Error("unterminated string");
  }
  skipValue(): void {
    this.ws();
    const c = this.peek();
    if (c === "{" || c === "[") {
      const close = c === "{" ? "}" : "]";
      this.pos++;
      this.ws();
      if (this.peek() === close) {
        this.pos++;
        return;
      }
      for (;;) {
        this.ws();
        if (c === "{") {
          this.string();
          this.ws();
          this.expect(":");
        }
        this.skipValue();
        this.ws();
        if (this.peek() === ",") {
          this.pos++;
          continue;
        }
        this.expect(close);
        return;
      }
    }
    if (c === '"') {
      this.string();
      return;
    }
    // number, true, false, null
    const t = this.text;
    while (this.pos < t.length && !/[\s,\]}]/.test(t[this.pos]!)) this.pos++;
  }
}

/** Find the text span of the value at `path`, or null when any step is missing. */
export function locateJson(text: string, path: JsonPath): Located | null {
  const cur = new Cursor(text);
  try {
    return locateAt(cur, path, 0);
  } catch {
    return null;
  }
}

function locateAt(cur: Cursor, path: JsonPath, depth: number): Located | null {
  cur.ws();
  const start = cur.pos;
  const c = cur.peek();
  if (depth === path.length) {
    if (c === "{") {
      // Record members so a missing key can be inserted in the right style.
      cur.pos++;
      const members: Member[] = [];
      cur.ws();
      if (cur.peek() === "}") {
        cur.pos++;
        return { start, end: cur.pos, kind: "object", members };
      }
      for (;;) {
        cur.ws();
        const keyStart = cur.pos;
        const key = cur.string();
        cur.ws();
        cur.expect(":");
        cur.ws();
        const valueStart = cur.pos;
        cur.skipValue();
        members.push({ key, keyStart, valueStart, valueEnd: cur.pos });
        cur.ws();
        if (cur.peek() === ",") {
          cur.pos++;
          continue;
        }
        cur.expect("}");
        return { start, end: cur.pos, kind: "object", members };
      }
    }
    cur.skipValue();
    return { start, end: cur.pos, kind: c === "[" ? "array" : "scalar" };
  }
  const step = path[depth];
  if (c === "{") {
    if (typeof step !== "string") return null;
    // JSON.parse keeps the last of duplicate keys, so the last match is the live one.
    let match = -1;
    cur.pos++;
    cur.ws();
    if (cur.peek() === "}") return null;
    for (;;) {
      cur.ws();
      const key = cur.string();
      cur.ws();
      cur.expect(":");
      cur.ws();
      if (key === step) match = cur.pos;
      cur.skipValue();
      cur.ws();
      if (cur.peek() === ",") {
        cur.pos++;
        continue;
      }
      break;
    }
    if (match < 0) return null;
    cur.pos = match;
    return locateAt(cur, path, depth + 1);
  }
  if (c === "[") {
    if (typeof step !== "number") return null;
    cur.pos++;
    cur.ws();
    if (cur.peek() === "]") return null;
    for (let i = 0; ; i++) {
      if (i === step) return locateAt(cur, path, depth + 1);
      cur.skipValue();
      cur.ws();
      if (cur.peek() === ",") {
        cur.pos++;
        continue;
      }
      return null;
    }
  }
  return null;
}

/** JSON text for one edited value. Numbers are rounded so scrubbing never writes 0.30000000000000004. */
export function formatJsonValue(value: unknown): string {
  if (typeof value === "number") return String(roundNumber(value));
  return JSON.stringify(value);
}

export function roundNumber(v: number): number {
  if (!Number.isFinite(v)) return v;
  const r = Number(v.toFixed(4));
  return Object.is(r, -0) ? 0 : r;
}

/**
 * Set the value at `path` in JSON `text`, keeping every other byte. A missing
 * final key is inserted into its (existing) parent object in the parent's style:
 * inline objects get `, "key": v`, multi-line objects a new line at the members' indent.
 * Returns null when the parent does not exist.
 */
export function setJsonValue(text: string, path: JsonPath, value: unknown): string | null {
  const json = formatJsonValue(value);
  const loc = locateJson(text, path);
  if (loc) return text.slice(0, loc.start) + json + text.slice(loc.end);
  const key = path[path.length - 1];
  if (typeof key !== "string") return null;
  const parent = locateJson(text, path.slice(0, -1));
  if (!parent || parent.kind !== "object" || !parent.members) return null;
  const member = `${JSON.stringify(key)}: ${json}`;
  if (parent.members.length === 0) {
    return text.slice(0, parent.start) + `{ ${member} }` + text.slice(parent.end);
  }
  const first = parent.members[0]!;
  const last = parent.members[parent.members.length - 1]!;
  const opening = text.slice(parent.start, first.keyStart);
  if (opening.includes("\n")) {
    const lineStart = text.lastIndexOf("\n", first.keyStart) + 1;
    const indent = text.slice(lineStart, first.keyStart);
    return text.slice(0, last.valueEnd) + `,\n${indent}${member}` + text.slice(last.valueEnd);
  }
  return text.slice(0, last.valueEnd) + `, ${member}` + text.slice(last.valueEnd);
}

export function getAt(root: unknown, path: JsonPath): unknown {
  let cur: unknown = root;
  for (const step of path) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string | number, unknown>)[step];
  }
  return cur;
}

/** RFC 6901 pointer, the form engine diagnostics use. */
export function toPointer(path: JsonPath): string {
  return path.map((p) => "/" + String(p).replace(/~/g, "~0").replace(/\//g, "~1")).join("");
}

// ───────────────────────── Scopes: root document and components ─────────────────────────

/** The parts of a document or component that can drive its own nodes. */
export interface ScopeDef {
  nodes: Node[];
  poses?: Record<string, Pose>;
  clips?: Record<string, Clip>;
  machine?: Machine;
  bindings?: Binding[];
}

/** A tree id such as "s1/body" resolved to the scope that defines the node. */
export interface NodeRef {
  /** null = the document itself. */
  component: string | null;
  localId: string;
  node: Node;
}

export function scopeDef(doc: WispDoc, component: string | null): ScopeDef | null {
  if (component === null) return doc;
  return doc.components?.[component] ?? null;
}

export function scopeBasePath(component: string | null): JsonPath {
  return component === null ? [] : ["components", component];
}

export function findNodeIn(nodes: Node[], id: string): Node | null {
  for (const n of nodes) {
    if (n.id === id) return n;
    const kids = childNodes(n);
    if (kids) {
      const hit = findNodeIn(kids, id);
      if (hit) return hit;
    }
  }
  return null;
}

/** Resolve a Studio tree id ("head", "s1/body", "tabs/t2/label") to its defining scope. */
export function resolveNodeRef(doc: WispDoc, treeId: string): NodeRef | null {
  const parts = treeId.split("/");
  let component: string | null = null;
  let scope: ScopeDef | null = doc;
  for (let i = 0; i < parts.length - 1; i++) {
    const inst: Node | null = scope ? findNodeIn(scope.nodes, parts[i]!) : null;
    if (!inst || inst.type !== "instance") return null;
    component = inst.of;
    scope = scopeDef(doc, component);
  }
  if (!scope) return null;
  const localId = parts[parts.length - 1]!;
  const node = findNodeIn(scope.nodes, localId);
  return node ? { component, localId, node } : null;
}

/** JSON path of a node inside the *raw* document (walks `nodes` / `children` by id). */
export function rawNodePath(raw: unknown, component: string | null, localId: string): JsonPath | null {
  const base = scopeBasePath(component);
  const nodes = getAt(raw, [...base, "nodes"]);
  const walk = (list: unknown, prefix: JsonPath): JsonPath | null => {
    if (!Array.isArray(list)) return null;
    for (let i = 0; i < list.length; i++) {
      const n = list[i] as { id?: unknown; children?: unknown } | null;
      if (!n || typeof n !== "object") continue;
      if (n.id === localId) return [...prefix, i];
      const hit = walk(n.children, [...prefix, i, "children"]);
      if (hit) return hit;
    }
    return null;
  };
  return walk(nodes, [...base, "nodes"]);
}

/** How many instance nodes (anywhere, including inside components) place `component`. */
export function countInstances(doc: WispDoc, component: string): number {
  // Placements multiply: a component placed twice inside one placed three times appears six times.
  const placements = (scope: ScopeDef, seen: Set<string>): Map<string, number> => {
    const out = new Map<string, number>();
    const walk = (list: Node[]): void => {
      for (const n of list) {
        const kids = childNodes(n);
        if (kids) walk(kids);
        else if (n.type === "instance") {
          out.set(n.of, (out.get(n.of) ?? 0) + 1);
          const def = doc.components?.[n.of];
          if (def && !seen.has(n.of)) {
            const inner = placements(def, new Set([...seen, n.of]));
            for (const [k, v] of inner) out.set(k, (out.get(k) ?? 0) + v);
          }
        }
      }
    };
    walk(scope.nodes);
    return out;
  };
  return placements(doc, new Set()).get(component) ?? 0;
}

// ───────────────────────── What drives a property (static) ─────────────────────────

/**
 * Every source in a scope that can write a node property, keyed by local prop path
 * ("body.fill", "wrap.scaleX"). Static on purpose: a property some clip or binding
 * can drive is read-only whether or not that clip is playing this instant, so the
 * field does not flip under someone's cursor and editing it never silently does nothing.
 */
export function staticDrivers(scope: ScopeDef): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const add = (propPath: string, label: string): void => {
    const parsed = parsePropPath(propPath);
    const keys = parsed && parsed.prop === "scale" ? [`${parsed.nodeId}.scaleX`, `${parsed.nodeId}.scaleY`] : [propPath];
    for (const k of keys) {
      const list = out.get(k) ?? [];
      if (!list.includes(label)) list.push(label);
      out.set(k, list);
    }
  };
  const poseProps = (name: string, seen = new Set<string>()): string[] => {
    const pose = scope.poses?.[name];
    if (!pose || seen.has(name)) return [];
    seen.add(name);
    const props = Object.keys(pose).filter((k) => k !== "$extends");
    return typeof pose.$extends === "string" ? [...poseProps(pose.$extends, seen), ...props] : props;
  };
  for (const [name, clip] of Object.entries(scope.clips ?? {})) {
    for (const k of Object.keys(clip.tracks ?? {})) add(k, `clip ${name}`);
    for (const pk of clip.poses ?? []) for (const k of poseProps(pk.pose)) add(k, `clip ${name}`);
    for (const k of Object.keys(clip.osc ?? {})) add(k, `clip ${name} · osc`);
  }
  for (const layer of scope.machine?.layers ?? []) {
    for (const [stateName, st] of Object.entries(layer.states)) {
      if (st.pose) for (const k of poseProps(st.pose)) add(k, `state ${layer.name}:${stateName}`);
    }
  }
  (scope.bindings ?? []).forEach((b, i) => add(b.target, `binding #${i}`));
  return out;
}

// ───────────────────────── Edit targets and the net change list ─────────────────────────

export interface EditTarget {
  /** Path into the raw document. */
  path: JsonPath;
  /** What the agent note says is being set, e.g. `palette.blush`, `node "title" text`. */
  label: string;
  /** Appended to numbers in the note, e.g. " s". */
  unit?: string;
  /** The field that made the edit, so its row can show what lint says about the result. */
  fieldKey?: string;
}

export interface NetChange {
  target: EditTarget;
  from: unknown;
  to: unknown;
}

export function targetKey(path: JsonPath): string {
  return JSON.stringify(path);
}

/** Changes between the opened document and the working one, one per edited place, in first-edit order. */
export function netChanges(baseRaw: unknown, workRaw: unknown, targets: Iterable<EditTarget>): NetChange[] {
  const out: NetChange[] = [];
  for (const target of targets) {
    const from = getAt(baseRaw, target.path);
    const to = getAt(workRaw, target.path);
    if (JSON.stringify(from) !== JSON.stringify(to)) out.push({ target, from, to });
  }
  return out;
}

export function describeValue(v: unknown, unit = ""): string {
  if (v === undefined) return "unset";
  if (typeof v === "number") return `${roundNumber(v)}${unit}`;
  if (typeof v === "string") return /^#[0-9a-f]{3,8}$/i.test(v) || v.startsWith("$") ? v : JSON.stringify(v);
  return JSON.stringify(v);
}

/** The "hand it back to your agent" note: exact ids and values, plain English. */
export function agentNote(fileName: string, changes: NetChange[]): string {
  if (changes.length === 0) return "";
  const lines = changes.map((c) => {
    const was = c.from === undefined ? "" : ` (was ${describeValue(c.from, c.target.unit)})`;
    return `- set ${c.target.label} to ${describeValue(c.to, c.target.unit)}${was}`;
  });
  return [
    `In ${fileName}, make ${changes.length === 1 ? "this change" : `these ${changes.length} changes`} (tried in Wisp Studio):`,
    ...lines,
    `Then run \`wisp check ${fileName}\` and look at the sheet.`,
  ].join("\n");
}

/** Pick the engine message that best explains why an edit was refused. */
export function refusalMessage(
  diagnostics: { severity: string; code: string; path: string; message: string; hint?: string }[],
  path: JsonPath,
): string {
  const errors = diagnostics.filter((d) => d.severity === "error");
  if (errors.length === 0) return "The engine refused this value.";
  const ptr = toPointer(path);
  const best =
    errors.find((d) => d.path === ptr) ??
    errors.find((d) => d.path.startsWith(ptr) || ptr.startsWith(d.path + "/")) ??
    errors[0]!;
  return `${best.code}: ${best.message}`;
}

/**
 * The shortest duration the engine accepts for a clip: every keyframe, pose key
 * and event must lie within 0..duration (E131). Null when nothing is timed.
 */
export function clipMinDuration(clip: Clip): { min: number; what: string } | null {
  let min = 0;
  let what = "";
  const see = (t: unknown, label: string): void => {
    if (typeof t === "number" && t > min) {
      min = t;
      what = label;
    }
  };
  for (const [prop, track] of Object.entries(clip.tracks ?? {})) {
    if (Array.isArray(track)) for (const k of track) see(k.t, `the last ${prop} keyframe`);
  }
  for (const pk of clip.poses ?? []) see(pk.t, `pose key "${pk.pose}"`);
  for (const ev of clip.events ?? []) see(ev.t, `event "${ev.name}"`);
  return min > 0 ? { min: roundNumber(min), what } : null;
}

/** How a palette entry is used: by how many nodes (document and components), and how many other values (clip tracks, poses). */
export function paletteUsage(raw: unknown, name: string): { nodes: number; other: number } {
  const needle = `$${name}`;
  const count = (v: unknown): number => {
    if (v === needle) return 1;
    if (Array.isArray(v)) return v.reduce((n: number, x) => n + count(x), 0);
    if (v && typeof v === "object") return Object.values(v).reduce((n: number, x) => n + count(x), 0);
    return 0;
  };
  let nodes = 0;
  let inNodes = 0;
  const walkNodes = (list: unknown): void => {
    if (!Array.isArray(list)) return;
    for (const n of list) {
      if (!n || typeof n !== "object") continue;
      const { children, ...own } = n as Record<string, unknown>;
      const c = count(own);
      if (c > 0) nodes++;
      inNodes += c;
      walkNodes(children);
    }
  };
  const doc = (raw ?? {}) as Record<string, unknown>;
  walkNodes(doc.nodes);
  for (const c of Object.values((doc.components ?? {}) as Record<string, Record<string, unknown>>)) walkNodes(c.nodes);
  // Palette entries may reference each other; those are not uses by the document.
  const outsidePalette = Object.entries(doc).reduce((n, [k, v]) => (k === "palette" ? n : n + count(v)), 0);
  return { nodes, other: outsidePalette - inNodes };
}

/** Plain-English description of who shares a palette entry, for the field's hint. */
export function paletteUsageText(name: string, u: { nodes: number; other: number }): string {
  const elsewhere = u.other > 0 ? ` and ${u.other} clip or pose value${u.other === 1 ? "" : "s"}` : "";
  if (u.nodes <= 1 && u.other === 0) return `palette.${name} — used only here`;
  return `palette.${name} — shared by ${u.nodes} node${u.nodes === 1 ? "" : "s"}${elsewhere}; editing it changes all of them`;
}
