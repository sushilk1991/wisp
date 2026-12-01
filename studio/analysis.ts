import type { Clip, Mat, Node, State, WispDoc, WispInstance } from "../src/core/types.ts";
import { applyPoint, mul, nodeLocalMatrix } from "../src/core/mat.ts";
import { animatablePropsForNode, childNodes, getRestPropValue, parsePropPath } from "../src/core/props.ts";

export interface FlatTreeNode {
  node: Node;
  depth: number;
  parentId: string | null;
  hasChildren: boolean;
}

export interface PropDriver {
  kind: "layer" | "binding";
  label: string;
  detail: string;
}

type Components = WispDoc["components"];

/** SPEC §21 allows four levels of nesting; the cap also stops a cyclic (invalid) document from looping. */
const MAX_INSTANCE_DEPTH = 5;

/**
 * Children shown under a node in the tree. A group's own children, or, for an
 * instance, copies of its component's nodes with "/"-separated ids ("s1/body"):
 * the same paths `value()`, `worldBounds()` and `hitTest()` use (SPEC §21).
 */
function treeChildren(n: Node, components: Components, depth: number): Node[] {
  const own = childNodes(n);
  if (own) return own;
  if (n.type !== "instance" || depth >= MAX_INSTANCE_DEPTH) return [];
  const def = components?.[n.of];
  if (!def) return [];
  const prefix = (list: Node[]): Node[] =>
    list.map((c) => {
      const kids = childNodes(c);
      return kids
        ? ({ ...c, id: `${n.id}/${c.id}`, children: prefix(kids) } as Node)
        : ({ ...c, id: `${n.id}/${c.id}` } as Node);
    });
  return prefix(def.nodes);
}

export function flattenTree(nodes: Node[], components?: Components): FlatTreeNode[] {
  const out: FlatTreeNode[] = [];
  const walk = (list: Node[], depth: number, parentId: string | null, instDepth: number): void => {
    for (const n of list) {
      const children = treeChildren(n, components, instDepth);
      out.push({ node: n, depth, parentId, hasChildren: children.length > 0 });
      walk(children, depth + 1, n.id, instDepth + (n.type === "instance" ? 1 : 0));
    }
  };
  walk(nodes, 0, null, 0);
  return out;
}

export function buildNodeLookup(nodes: Node[], components?: Components): {
  byId: Map<string, Node>;
  parentById: Map<string, string | null>;
} {
  const byId = new Map<string, Node>();
  const parentById = new Map<string, string | null>();
  for (const item of flattenTree(nodes, components)) {
    byId.set(item.node.id, item.node);
    parentById.set(item.node.id, item.parentId);
  }
  return { byId, parentById };
}

/** Resolve all concrete property paths driven by a pose (expanding $extends and .scale). */
export function resolvePoseProps(doc: WispDoc, poseName: string, seen = new Set<string>()): Set<string> {
  const out = new Set<string>();
  const pose = doc.poses?.[poseName];
  if (!pose || seen.has(poseName)) return out;
  seen.add(poseName);
  if (typeof pose.$extends === "string") {
    for (const p of resolvePoseProps(doc, pose.$extends, seen)) out.add(p);
  }
  for (const key of Object.keys(pose)) {
    if (key === "$extends") continue;
    addPropExpanded(out, key);
  }
  return out;
}

function addPropExpanded(set: Set<string>, propPath: string): void {
  const parsed = parsePropPath(propPath);
  if (parsed && parsed.prop === "scale") {
    set.add(`${parsed.nodeId}.scaleX`);
    set.add(`${parsed.nodeId}.scaleY`);
  } else {
    set.add(propPath);
  }
}

export function clipDrivenProps(doc: WispDoc, clipName: string): {
  tracks: Set<string>;
  osc: Set<string>;
  all: Set<string>;
} {
  const tracks = new Set<string>();
  const osc = new Set<string>();
  const clip = doc.clips?.[clipName];
  if (!clip) return { tracks, osc, all: new Set() };
  if (clip.tracks) {
    for (const k of Object.keys(clip.tracks)) addPropExpanded(tracks, k);
  }
  if (clip.poses) {
    for (const pk of clip.poses) {
      for (const p of resolvePoseProps(doc, pk.pose)) tracks.add(p);
    }
  }
  if (clip.osc) {
    for (const k of Object.keys(clip.osc)) addPropExpanded(osc, k);
  }
  const all = new Set<string>([...tracks, ...osc]);
  return { tracks, osc, all };
}

function stateDrivesProp(
  doc: WispDoc,
  st: State | undefined,
  propPath: string,
): { drives: boolean; source: string } {
  if (!st) return { drives: false, source: "" };
  if (st.clip) {
    const info = clipDrivenProps(doc, st.clip);
    if (info.tracks.has(propPath) && info.osc.has(propPath)) {
      return { drives: true, source: `clip ${st.clip} · track+osc` };
    }
    if (info.tracks.has(propPath)) return { drives: true, source: `clip ${st.clip}` };
    if (info.osc.has(propPath)) return { drives: true, source: `clip ${st.clip} · osc` };
    return { drives: false, source: "" };
  }
  if (st.pose) {
    const props = resolvePoseProps(doc, st.pose);
    return props.has(propPath)
      ? { drives: true, source: `pose ${st.pose}` }
      : { drives: false, source: "" };
  }
  if (st.blend) {
    const hits = st.blend.clips.filter((bc) => clipDrivenProps(doc, bc.clip).all.has(propPath));
    if (hits.length > 0) {
      return { drives: true, source: `blend(${st.blend.input})` };
    }
  }
  return { drives: false, source: "" };
}

/** Determine every active driver (layer/state/clip/crossfade + bindings) for a property right now. */
export function getActiveDrivers(
  doc: WispDoc,
  instance: WispInstance,
  propPath: string,
): PropDriver[] {
  const drivers: PropDriver[] = [];

  if (doc.machine) {
    for (const layer of doc.machine.layers) {
      const status = instance.layer(layer.name);
      if (!status) continue;
      const modeTag = layer.mode === "add" ? " +add" : "";
      const curCheck = stateDrivesProp(doc, layer.states[status.state], propPath);

      if (status.transition) {
        const fromCheck = stateDrivesProp(doc, layer.states[status.transition.from], propPath);
        if (curCheck.drives || fromCheck.drives) {
          const pct = Math.round(status.transition.progress * 100);
          drivers.push({
            kind: "layer",
            label: `${layer.name}:${status.transition.from}→${status.state} (${pct}%)${modeTag}`,
            detail: curCheck.drives
              ? `${curCheck.source} (crossfading from ${status.transition.from})`
              : `returning from ${status.transition.from} (${fromCheck.source})`,
          });
        }
      } else if (curCheck.drives) {
        drivers.push({
          kind: "layer",
          label: `${layer.name}:${status.state}${modeTag}`,
          detail: curCheck.source,
        });
      }
    }
  }

  if (doc.bindings) {
    const parsed = parsePropPath(propPath);
    const scaleAlias =
      parsed && (parsed.prop === "scaleX" || parsed.prop === "scaleY")
        ? `${parsed.nodeId}.scale`
        : null;
    for (let i = 0; i < doc.bindings.length; i++) {
      const b = doc.bindings[i];
      if (b.target === propPath || (scaleAlias && b.target === scaleAlias)) {
        const mode = b.mode ?? "add";
        const tags: string[] = [mode];
        if (b.spring) tags.push("spring");
        if (b.output === "lag") tags.push("lag");
        drivers.push({
          kind: "binding",
          label: `bind#${i} (${tags.join("·")})`,
          detail: `${b.expr}${b.weight ? `  [weight: ${b.weight}]` : ""}`,
        });
      }
    }
  }

  return drivers;
}

/** Collect all node ids that have at least one active driver right now (for tree dots). */
export function getCurrentlyDrivenNodeIds(doc: WispDoc, instance: WispInstance): Set<string> {
  const driven = new Set<string>();
  const addProp = (p: string) => {
    const parsed = parsePropPath(p);
    if (parsed) driven.add(parsed.nodeId);
  };
  if (doc.machine) {
    for (const layer of doc.machine.layers) {
      const status = instance.layer(layer.name);
      if (!status) continue;
      const checkState = (stName: string) => {
        const st = layer.states[stName];
        if (!st) return;
        if (st.clip) {
          for (const p of clipDrivenProps(doc, st.clip).all) addProp(p);
        } else if (st.pose) {
          for (const p of resolvePoseProps(doc, st.pose)) addProp(p);
        } else if (st.blend) {
          for (const bc of st.blend.clips) {
            for (const p of clipDrivenProps(doc, bc.clip).all) addProp(p);
          }
        }
      };
      checkState(status.state);
      if (status.transition) checkState(status.transition.from);
    }
  }
  if (doc.bindings) {
    for (const b of doc.bindings) addProp(b.target);
  }
  return driven;
}

/** Compute the live world origin `(wx, wy)` of a node using current instance values. */
export function computeLiveWorldOrigin(
  nodeId: string,
  instance: WispInstance,
  byId: Map<string, Node>,
  parentById: Map<string, string | null>,
): [number, number] | null {
  const target = byId.get(nodeId);
  if (!target) return null;
  const chain: Node[] = [];
  let cur: string | null | undefined = nodeId;
  while (cur) {
    const n = byId.get(cur);
    if (!n) break;
    chain.push(n);
    cur = parentById.get(cur);
  }
  chain.reverse();

  let world: Mat = [1, 0, 0, 1, 0, 0];
  for (const n of chain) {
    const x = (instance.value(`${n.id}.x`) as number | undefined) ?? (n.x ?? 0);
    const y = (instance.value(`${n.id}.y`) as number | undefined) ?? (n.y ?? 0);
    const rot = (instance.value(`${n.id}.rotation`) as number | undefined) ?? (n.rotation ?? 0);
    const sx = (instance.value(`${n.id}.scaleX`) as number | undefined) ?? (n.scaleX ?? 1);
    const sy = (instance.value(`${n.id}.scaleY`) as number | undefined) ?? (n.scaleY ?? 1);
    const skx = (instance.value(`${n.id}.skewX`) as number | undefined) ?? (n.skewX ?? 0);
    const ox = n.origin?.[0] ?? (n.type === "text" ? (n.at?.[0] ?? 0) : n.type === "bone" ? (n.from?.[0] ?? 0) : 0);
    const oy = n.origin?.[1] ?? (n.type === "text" ? (n.at?.[1] ?? 0) : n.type === "bone" ? (n.from?.[1] ?? 0) : 0);
    const local = nodeLocalMatrix(x, y, ox, oy, rot, skx, sx, sy);
    world = mul(world, local);
  }
  const ox = target.origin?.[0] ?? (target.type === "text" ? (target.at?.[0] ?? 0) : target.type === "bone" ? (target.from?.[0] ?? 0) : 0);
  const oy = target.origin?.[1] ?? (target.type === "text" ? (target.at?.[1] ?? 0) : target.type === "bone" ? (target.from?.[1] ?? 0) : 0);
  return applyPoint(world, ox, oy);
}

/** Inspectable concrete properties for a node (omitting write-only `scale` alias). */
export function inspectablePropsForNode(node: Node): string[] {
  return animatablePropsForNode(node).filter((p) => p !== "scale");
}

export function formatPropValue(v: unknown): string {
  if (typeof v === "number") {
    if (Math.abs(v) < 1e-4) return "0";
    return Number.isInteger(v) ? String(v) : v.toFixed(2);
  }
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "string") {
    return v.length > 22 ? v.slice(0, 20) + "…" : v;
  }
  return "—";
}

export function restValueForDisplay(node: Node, prop: string): unknown {
  return getRestPropValue(node, prop);
}

/** Build a single-clip preview WispDoc so scrubbing plays that clip alone cleanly on the stage. */
export function buildClipPreviewDoc(doc: WispDoc, clipName: string): WispDoc {
  const clip: Clip | undefined = doc.clips?.[clipName];
  return {
    wisp: "0.1",
    name: `${doc.name} [preview: ${clipName}]`,
    artboard: doc.artboard,
    palette: doc.palette,
    ...(doc.fonts ? { fonts: doc.fonts } : {}),
    nodes: doc.nodes,
    poses: doc.poses,
    clips: clip ? { [clipName]: clip } : {},
    machine: {
      layers: [
        {
          name: "preview",
          mode: "override",
          initial: "play",
          states: { play: clip ? { clip: clipName } : {} },
        },
      ],
    },
  };
}

/** Resolve a JSON pointer from a diagnostic to a selectable node id or clip name. */
export function resolveDiagnosticTarget(
  doc: WispDoc | null,
  pointer: string,
): { nodeId?: string; clipName?: string; layerName?: string } {
  if (!doc || !pointer) return {};
  const parts = pointer
    .replace(/^\//, "")
    .split("/")
    .map((s) => s.replace(/~1/g, "/").replace(/~0/g, "~"));

  if (parts[0] === "clips" && parts[1] && doc.clips?.[parts[1]]) {
    return { clipName: parts[1] };
  }
  if (parts[0] === "machine" && parts[1] === "layers") {
    const idx = Number(parts[2]);
    const layer = Number.isInteger(idx) ? doc.machine?.layers[idx] : undefined;
    if (layer) return { layerName: layer.name };
    if (parts[2] && doc.machine?.layers.some((l) => l.name === parts[2])) return { layerName: parts[2] };
  }
  if (parts[0] === "nodes") {
    let list: Node[] | undefined = doc.nodes;
    let current: Node | undefined;
    for (let i = 1; i < parts.length; i++) {
      if (parts[i] === "children" && current && childNodes(current)) {
        list = childNodes(current);
        continue;
      }
      const idx = Number(parts[i]);
      if (Number.isInteger(idx) && list && list[idx]) {
        current = list[idx];
      } else {
        break;
      }
    }
    if (current) return { nodeId: current.id };
  }
  if (parts[0] === "bindings") {
    const idx = Number(parts[1]);
    const b = Number.isInteger(idx) ? doc.bindings?.[idx] : undefined;
    if (b) {
      const parsed = parsePropPath(b.target);
      if (parsed) return { nodeId: parsed.nodeId };
    }
  }
  return {};
}
