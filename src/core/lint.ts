import type {
  Action,
  Diagnostic,
  EmitterNode,
  GroupNode,
  Layer,
  Mat,
  Node,
  ShapeNode,
  State,
  WispDoc,
} from "./types.ts";
import {
  compileClips,
  compilePoses,
  internalValuesEqual,
  mapClipTime,
  sampleTrack,
  type CompiledClip,
  type InternalValue,
} from "./compile.ts";
import { parseExpr, walkExpr } from "./expr.ts";
import { parseTextTemplate, parseTrueTypeBase64 } from "./font.ts";
import { mul, nodeLocalMatrix } from "./mat.ts";
import {
  ellipseToPath,
  expandBounds,
  matrixMaxScale,
  parsePath,
  pathBounds,
  rectToPath,
} from "./path.ts";
import { getPropKind, getRestPropValue, parsePropPath, type PropKind } from "./props.ts";
import { parseColor } from "./color.ts";
import { clamp, joinPointer } from "./util.ts";
import { hasOwn } from "./limits.ts";

const MIN_SEGMENT_SECONDS = 2 / 60 - 1e-6; // 2 frames at 60 fps

interface IndexedNodeInfo {
  node: Node;
  pointer: string;
  parentIndex: number;
}

function collectNodesWithPointers(nodes: Node[]): {
  list: IndexedNodeInfo[];
  byId: Map<string, Node>;
} {
  const list: IndexedNodeInfo[] = [];
  const byId = new Map<string, Node>();
  const walk = (arr: Node[], basePtr: string, parentIdx: number): void => {
    for (let i = 0; i < arr.length; i++) {
      const n = arr[i];
      const ptr = joinPointer(basePtr, i);
      const idx = list.length;
      list.push({ node: n, pointer: ptr, parentIndex: parentIdx });
      byId.set(n.id, n);
      if (n.type === "group") {
        walk((n as GroupNode).children, joinPointer(ptr, "children"), idx);
      }
    }
  };
  walk(nodes, "/nodes", -1);
  return { list, byId };
}

function getRestInternal(
  propPath: string,
  nodeById: Map<string, Node>,
  palette?: Record<string, string>,
): { kind: PropKind; val: InternalValue } | null {
  const parsed = parsePropPath(propPath);
  if (!parsed) return null;
  const node = nodeById.get(parsed.nodeId);
  if (!node) return null;
  const kind = getPropKind(node, parsed.prop);
  if (!kind) return null;
  const raw = getRestPropValue(node, parsed.prop);
  if (kind === "path") {
    const r = parsePath((raw as string) ?? "");
    return { kind, val: r.ok ? r.segs : [] };
  }
  if (kind === "color") {
    const r = parseColor((raw as string) ?? "#00000000", palette);
    return { kind, val: r.ok ? r.color : [0, 0, 0, 0] };
  }
  if (kind === "boolean") {
    return { kind, val: (raw as boolean) ?? true };
  }
  return { kind, val: (raw as number) ?? 0 };
}

function sampleStateStatic(
  st: State,
  atEnd: boolean,
  compiledClips: Map<string, CompiledClip>,
  compiledPoses: Map<string, Map<string, { kind: PropKind; value: InternalValue }>>,
): Map<string, { kind: PropKind; value: InternalValue }> {
  const out = new Map<string, { kind: PropKind; value: InternalValue }>();
  if (st.pose) {
    const pm = compiledPoses.get(st.pose);
    if (pm) {
      for (const [k, v] of pm) out.set(k, v);
    }
    return out;
  }
  if (st.clip) {
    const clip = compiledClips.get(st.clip);
    if (clip) {
      const t = atEnd && clip.loop === "once" ? clip.duration : 0;
      const { clipTime } = mapClipTime(clip, t);
      for (const [k, tr] of clip.tracks) {
        out.set(k, { kind: tr.kind, value: sampleTrack(tr, clipTime) });
      }
      // Also note oscillator-only properties so transitions see them as driven
      for (const [k, oscList] of clip.osc) {
        if (!out.has(k)) {
          let bias = 0;
          for (const o of oscList) bias += o.bias + o.amp * Math.sin(2 * Math.PI * o.phase);
          out.set(k, { kind: "number", value: bias });
        }
      }
    }
    return out;
  }
  if (st.blend && st.blend.clips.length > 0) {
    const clip = compiledClips.get(st.blend.clips[0].clip);
    if (clip) {
      for (const [k, tr] of clip.tracks) {
        out.set(k, { kind: tr.kind, value: sampleTrack(tr, 0) });
      }
    }
  }
  return out;
}

function stateDrivesAnything(
  st: State,
  compiledClips: Map<string, CompiledClip>,
  compiledPoses: Map<string, Map<string, { kind: PropKind; value: InternalValue }>>,
): boolean {
  if (st.pose) {
    const pm = compiledPoses.get(st.pose);
    return pm !== undefined && pm.size > 0;
  }
  if (st.clip) {
    const c = compiledClips.get(st.clip);
    return c !== undefined && c.drivenProps.size > 0;
  }
  if (st.blend) {
    return st.blend.clips.some((bc) => {
      const c = compiledClips.get(bc.clip);
      return c !== undefined && c.drivenProps.size > 0;
    });
  }
  return false;
}

function collectLayerNodes(
  layer: Layer,
  compiledClips: Map<string, CompiledClip>,
  compiledPoses: Map<string, Map<string, { kind: PropKind; value: InternalValue }>>,
): Set<string> {
  const nodes = new Set<string>();
  const addProp = (p: string) => {
    const parsed = parsePropPath(p);
    if (parsed) nodes.add(parsed.nodeId);
  };
  for (const st of Object.values(layer.states)) {
    if (st.pose) {
      const pm = compiledPoses.get(st.pose);
      if (pm) for (const p of pm.keys()) addProp(p);
    }
    if (st.clip) {
      const c = compiledClips.get(st.clip);
      if (c) for (const p of c.drivenProps) addProp(p);
    }
    if (st.blend) {
      for (const bc of st.blend.clips) {
        const c = compiledClips.get(bc.clip);
        if (c) for (const p of c.drivenProps) addProp(p);
      }
    }
  }
  return nodes;
}

/**
 * Run static motion-quality lints (L201–L209, L211) on a valid WispDoc (SPEC §11).
 * L210 is a simulation check owned by the CLI.
 */
export function lint(doc: WispDoc): Diagnostic[] {
  const out: Diagnostic[] = [];
  const { list: indexedNodes, byId: nodeById } = collectNodesWithPointers(doc.nodes);
  const compiledPoses = compilePoses(doc, nodeById);
  const compiledClips = compileClips(doc, nodeById, compiledPoses);

  const warn = (code: string, path: string, message: string, hint: string): void => {
    out.push({ severity: "warning", code, path, message, hint });
  };
  const info = (code: string, path: string, message: string, hint: string): void => {
    out.push({ severity: "info", code, path, message, hint });
  };

  // ── L201 (loop seam), L202 (short segment), L207 (opacity/scale range) on clips ──
  if (doc.clips) {
    for (const [clipName, clip] of Object.entries(doc.clips)) {
      const cp = joinPointer("/clips", clipName);
      const compiled = compiledClips.get(clipName);
      const isLoop = (clip.loop ?? "loop") === "loop";

      // L201: looping clip track whose first and last values differ
      if (isLoop && compiled) {
        const reportedScaleNodes = new Set<string>();
        for (const [propPath, track] of compiled.tracks) {
          if (track.keys.length < 2) continue;
          const first = track.keys[0].v;
          const last = track.keys[track.keys.length - 1].v;
          if (!internalValuesEqual(track.kind, first, last)) {
            const parsed = parsePropPath(propPath);
            // stroke.trimOffset wraps modulo 1, so integer deltas (e.g. 0 -> 1) are seamless.
            if (
              parsed?.prop === "stroke.trimOffset" &&
              typeof first === "number" &&
              typeof last === "number" &&
              Math.abs((last - first) - Math.round(last - first)) < 1e-6
            ) {
              continue;
            }
            // Avoid double-reporting if authored via `<id>.scale`
            if (
              parsed &&
              (parsed.prop === "scaleX" || parsed.prop === "scaleY") &&
              clip.tracks &&
              hasOwn(clip.tracks, `${parsed.nodeId}.scale`) &&
              !hasOwn(clip.tracks, propPath)
            ) {
              if (reportedScaleNodes.has(parsed.nodeId)) continue;
              reportedScaleNodes.add(parsed.nodeId);
              warn(
                "L201",
                joinPointer(cp, "tracks", `${parsed.nodeId}.scale`),
                `Looping clip "${clipName}" track "${parsed.nodeId}.scale" starts and ends at different values (loop seam).`,
                'Make the first and last keyframe match, or switch clip "loop" to "pingpong" or use an oscillator.',
              );
              continue;
            }
            const trackPtr =
              clip.tracks && hasOwn(clip.tracks, propPath)
                ? joinPointer(cp, "tracks", propPath)
                : joinPointer(cp, "poses");
            warn(
              "L201",
              trackPtr,
              `Looping clip "${clipName}" track "${propPath}" starts and ends at different values (loop seam).`,
              'Make the first and last keyframe match, or switch clip "loop" to "pingpong" or use an oscillator.',
            );
          }
        }
      }

      // L202 & L207 on explicit clip.tracks
      if (clip.tracks) {
        for (const [propPath, rawTrack] of Object.entries(clip.tracks)) {
          const tp = joinPointer(cp, "tracks", propPath);
          const parsed = parsePropPath(propPath);
          const prop = parsed?.prop ?? "";

          const checkRangeVal = (val: unknown, ptr: string): void => {
            if (typeof val !== "number") return;
            if (prop === "opacity" && (val < 0 || val > 1)) {
              warn(
                "L207",
                ptr,
                `Opacity value ${val} on "${propPath}" is outside 0..1.`,
                "Keep opacity keys between 0 and 1.",
              );
            } else if ((prop === "scale" || prop === "scaleX" || prop === "scaleY") && val <= 0) {
              warn(
                "L207",
                ptr,
                `Scale value ${val} on "${propPath}" is <= 0.`,
                "Keep scale keys positive (> 0) to avoid collapsed or inverted geometry.",
              );
            } else if (
              (prop === "stroke.trimStart" || prop === "stroke.trimEnd" || prop === "stroke.trimOffset") &&
              (val < -1 || val > 2)
            ) {
              warn(
                "L207",
                ptr,
                `Stroke trim value ${val} on "${propPath}" is outside -1..2.`,
                "Trim values are fractions of path length (normally 0..1; offsets up to -1..2).",
              );
            }
          };

          if (Array.isArray(rawTrack)) {
            for (let i = 0; i < rawTrack.length; i++) {
              const kf = rawTrack[i];
              const kp = joinPointer(tp, i);
              checkRangeVal(kf.v, joinPointer(kp, "v"));
              if (i > 0 && kf.ease !== "hold") {
                const dt = kf.t - rawTrack[i - 1].t;
                if (dt < MIN_SEGMENT_SECONDS) {
                  warn(
                    "L202",
                    kp,
                    `Keyframe segment on "${propPath}" is ${(dt * 1000).toFixed(1)} ms (< 2 frames at 60 fps).`,
                    'Extend the segment to at least 0.034 s (2 frames at 60 fps), or set "ease": "hold" if a jump is intended.',
                  );
                }
              }
            }
          } else {
            checkRangeVal(rawTrack, tp);
          }
        }
      }

      // L202 on pose keys
      if (clip.poses) {
        for (let i = 1; i < clip.poses.length; i++) {
          const pk = clip.poses[i];
          if (pk.ease !== "hold") {
            const dt = pk.t - clip.poses[i - 1].t;
            if (dt < MIN_SEGMENT_SECONDS) {
              warn(
                "L202",
                joinPointer(cp, "poses", i),
                `Pose key segment in clip "${clipName}" is ${(dt * 1000).toFixed(1)} ms (< 2 frames at 60 fps).`,
                'Extend the segment to at least 0.034 s, or set "ease": "hold".',
              );
            }
          }
        }
      }
    }
  }

  // ── L207 on poses ──
  if (doc.poses) {
    for (const [poseName, pose] of Object.entries(doc.poses)) {
      const pp = joinPointer("/poses", poseName);
      for (const [propPath, val] of Object.entries(pose)) {
        if (propPath === "$extends" || typeof val !== "number") continue;
        const parsed = parsePropPath(propPath);
        const prop = parsed?.prop ?? "";
        if (prop === "opacity" && (val < 0 || val > 1)) {
          warn(
            "L207",
            joinPointer(pp, propPath),
            `Opacity value ${val} in pose "${poseName}" ("${propPath}") is outside 0..1.`,
            "Keep opacity between 0 and 1.",
          );
        } else if ((prop === "scale" || prop === "scaleX" || prop === "scaleY") && val <= 0) {
          warn(
            "L207",
            joinPointer(pp, propPath),
            `Scale value ${val} in pose "${poseName}" ("${propPath}") is <= 0.`,
            "Keep scale values positive (> 0).",
          );
        } else if (
          (prop === "stroke.trimStart" || prop === "stroke.trimEnd" || prop === "stroke.trimOffset") &&
          (val < -1 || val > 2)
        ) {
          warn(
            "L207",
            joinPointer(pp, propPath),
            `Stroke trim value ${val} in pose "${poseName}" ("${propPath}") is outside -1..2.`,
            "Trim values are fractions of path length (normally 0..1; offsets up to -1..2).",
          );
        }
      }
    }
  }

  // ── Collect usage for L205 & bindings for L206/L211 ──
  const usedPoses = new Set<string>();
  const usedClips = new Set<string>();
  const usedInputs = new Set<string>();
  const triggersReadInWhen = new Set<string>();
  const bindingNodes = new Set<string>();

  const scanExpr = (
    src: string | undefined,
    isWhen: boolean,
  ): { readsPointer: boolean; worldQueryNodes: Set<string> } => {
    let readsPointer = false;
    const worldQueryNodes = new Set<string>();
    if (!src) return { readsPointer, worldQueryNodes };
    const pr = parseExpr(src);
    if (!pr.ok) return { readsPointer, worldQueryNodes };
    walkExpr(pr.ast, (node) => {
      if (node.kind === "ident") {
        if (node.name.startsWith("pointer.")) readsPointer = true;
        if (doc.machine?.inputs && hasOwn(doc.machine.inputs, node.name)) {
          usedInputs.add(node.name);
          if (isWhen) triggersReadInWhen.add(node.name);
        }
      } else if (node.kind === "call") {
        if (node.name === "lookX" || node.name === "lookY") readsPointer = true;
        if (
          (node.name === "wx" ||
            node.name === "wy" ||
            node.name === "lookX" ||
            node.name === "lookY" ||
            node.name === "aimX" ||
            node.name === "aimY") &&
          node.args[0]?.kind === "str"
        ) {
          worldQueryNodes.add(node.args[0].value);
        }
      }
    });
    return { readsPointer, worldQueryNodes };
  };

  const scanActions = (actions: Action[] | undefined): void => {
    if (!actions) return;
    for (const act of actions) {
      if ("fire" in act) {
        usedInputs.add(act.fire);
      } else if ("toggle" in act) {
        usedInputs.add(act.toggle);
      } else if ("set" in act) {
        for (const [k, v] of Object.entries(act.set)) {
          usedInputs.add(k);
          if (typeof v === "string") scanExpr(v, false);
        }
      }
    }
  };

  if (doc.poses) {
    for (const pose of Object.values(doc.poses)) {
      if (typeof pose.$extends === "string") usedPoses.add(pose.$extends);
    }
  }
  if (doc.clips) {
    for (const clip of Object.values(doc.clips)) {
      if (clip.poses) {
        for (const pk of clip.poses) usedPoses.add(pk.pose);
      }
    }
  }

  // Parent lookup for L212 ancestor feedback check
  const parentIdById = new Map<string, string | null>();
  for (let i = 0; i < indexedNodes.length; i++) {
    const infoItem = indexedNodes[i];
    parentIdById.set(
      infoItem.node.id,
      infoItem.parentIndex >= 0 ? indexedNodes[infoItem.parentIndex].node.id : null,
    );
  }
  const isSameOrAncestor = (possibleAncestor: string, nodeId: string): boolean => {
    let cur: string | null | undefined = nodeId;
    while (cur) {
      if (cur === possibleAncestor) return true;
      cur = parentIdById.get(cur);
    }
    return false;
  };
  const TRANSFORM_PROPS = new Set(["x", "y", "rotation", "scale", "scaleX", "scaleY", "skewX"]);

  // ── L206 & L212: pointer/feedback bindings without spring ──
  if (doc.bindings) {
    for (let i = 0; i < doc.bindings.length; i++) {
      const b = doc.bindings[i];
      const parsed = parsePropPath(b.target);
      if (parsed) bindingNodes.add(parsed.nodeId);
      const exprScan = scanExpr(b.expr, false);
      scanExpr(b.weight, false);
      if (!b.spring) {
        if (exprScan.readsPointer) {
          warn(
            "L206",
            joinPointer("/bindings", i),
            `Binding on "${b.target}" reads pointer/look without a spring.`,
            'Add a spring such as "spring": { "smooth": 0.12 } so pointer-driven motion feels organic.',
          );
        }
        if (parsed && TRANSFORM_PROPS.has(parsed.prop)) {
          for (const queriedId of exprScan.worldQueryNodes) {
            if (isSameOrAncestor(parsed.nodeId, queriedId)) {
              warn(
                "L212",
                joinPointer("/bindings", i),
                `Binding moves "${parsed.nodeId}" while reading wx/wy/look of "${queriedId}" with no spring (one-step feedback loop).`,
                'Add a "spring" to dampen the feedback loop, or query an unmoved parent/anchor node.',
              );
              break;
            }
          }
        }
      }
    }
  }

  // ── Machine lints: L203, L204, L211, and usage collection for L205 ──
  if (doc.machine) {
    if (doc.machine.listeners) {
      for (const ls of doc.machine.listeners) {
        scanExpr(ls.when, true);
        scanActions(ls.do);
      }
    }

    for (let li = 0; li < doc.machine.layers.length; li++) {
      const layer = doc.machine.layers[li];
      const lp = joinPointer("/machine/layers", li);
      const isAdd = layer.mode === "add";
      const stateNames = Object.keys(layer.states);

      // Scan states for usage
      for (const st of Object.values(layer.states)) {
        if (st.clip) usedClips.add(st.clip);
        if (st.pose) usedPoses.add(st.pose);
        if (st.blend) {
          usedInputs.add(st.blend.input);
          for (const bc of st.blend.clips) usedClips.add(bc.clip);
        }
        if (typeof st.speed === "string") scanExpr(st.speed, false);
        scanActions(st.onEnter);
        scanActions(st.onExit);
      }

      // Build transition graph for L204 and check L203
      const adj = new Map<string, Set<string>>();
      for (const s of stateNames) adj.set(s, new Set());

      const transitions = layer.transitions ?? [];
      for (let ti = 0; ti < transitions.length; ti++) {
        const tr = transitions[ti];
        const trp = joinPointer(lp, "transitions", ti);
        scanExpr(tr.when, true);

        const fromList = Array.isArray(tr.from) ? tr.from : [tr.from];
        const expandedFrom = fromList.includes("*")
          ? stateNames.filter((s) => s !== tr.to)
          : fromList.filter((s) => hasOwn(layer.states, s));

        for (const f of expandedFrom) {
          adj.get(f)?.add(tr.to);
        }

        // L203: duration === 0 between states driving different values
        if ((tr.duration ?? 0.2) === 0) {
          const toState = layer.states[tr.to];
          if (toState) {
            const toVals = sampleStateStatic(toState, false, compiledClips, compiledPoses);
            let causesPop = false;
            for (const fName of expandedFrom) {
              const fromState = layer.states[fName];
              if (!fromState) continue;
              const fromVals = sampleStateStatic(
                fromState,
                tr.onDone === true,
                compiledClips,
                compiledPoses,
              );
              const allProps = new Set<string>([...fromVals.keys(), ...toVals.keys()]);
              for (const p of allProps) {
                const fv = fromVals.get(p);
                const tv = toVals.get(p);
                const isRot = p.endsWith(".rotation");
                const angleDiff = (x: number, y: number): number => {
                  const d = Math.abs((((y - x) % 360) + 540) % 360 - 180);
                  return d;
                };
                if (isAdd) {
                  const a = (fv?.value as number | undefined) ?? 0;
                  const b = (tv?.value as number | undefined) ?? 0;
                  if ((isRot ? angleDiff(a, b) : Math.abs(a - b)) > 1e-6) {
                    causesPop = true;
                    break;
                  }
                } else {
                  const rest = getRestInternal(p, nodeById, doc.palette);
                  if (!rest) continue;
                  const a = fv?.value ?? rest.val;
                  const b = tv?.value ?? rest.val;
                  const equal = isRot
                    ? angleDiff(a as number, b as number) <= 1e-6
                    : internalValuesEqual(rest.kind, a, b);
                  if (!equal) {
                    causesPop = true;
                    break;
                  }
                }
              }
              if (causesPop) break;
            }
            if (causesPop) {
              warn(
                "L203",
                trp,
                `Transition to "${tr.to}" in layer "${layer.name}" has duration 0 between states driving different values (pop).`,
                'Set "duration" to at least 0.1–0.25 s to crossfade smoothly.',
              );
            }
          }
        }
      }

      // L204: BFS reachability & dead-end check
      const reachable = new Set<string>();
      const queue: string[] = [];
      if (hasOwn(layer.states, layer.initial)) {
        reachable.add(layer.initial);
        queue.push(layer.initial);
      }
      while (queue.length > 0) {
        const cur = queue.shift()!;
        const nexts = adj.get(cur);
        if (!nexts) continue;
        for (const nxt of nexts) {
          if (!reachable.has(nxt)) {
            reachable.add(nxt);
            queue.push(nxt);
          }
        }
      }

      for (const sName of stateNames) {
        const sp = joinPointer(lp, "states", sName);
        if (!reachable.has(sName)) {
          warn(
            "L204",
            sp,
            `State "${sName}" in layer "${layer.name}" is unreachable from initial state "${layer.initial}".`,
            `Add a transition targeting "${sName}" or remove the unreachable state.`,
          );
        } else if (sName !== layer.initial) {
          const outs = adj.get(sName);
          const hasExit = outs ? [...outs].some((t) => t !== sName) : false;
          if (!hasExit) {
            warn(
              "L204",
              sp,
              `State "${sName}" in layer "${layer.name}" has no outgoing transition (dead end).`,
              `Add a transition out of "${sName}" (e.g. back to "${layer.initial}" using onDone, after, or when).`,
            );
          }
        }
      }

      // L213: mutual simultaneous transitions or unconditional zero-delay transition cycles
      const isInstantUnconditional = (tr: (typeof transitions)[number]): boolean => {
        if (tr.onDone) return false;
        if (tr.after !== undefined) {
          const minAfter = Array.isArray(tr.after) ? tr.after[0] : tr.after;
          if (minAfter > 0) return false;
        }
        if (tr.when === undefined) return true;
        const p = parseExpr(tr.when);
        if (!p.ok) return false;
        if (p.ast.kind === "bool") return p.ast.value;
        if (p.ast.kind === "num") return p.ast.value !== 0;
        return false;
      };

      const instantAdj = new Map<string, { to: string; trIdx: number }[]>();
      for (const s of stateNames) instantAdj.set(s, []);
      for (let ti = 0; ti < transitions.length; ti++) {
        const tr = transitions[ti];
        if (!isInstantUnconditional(tr)) continue;
        const fromList = Array.isArray(tr.from) ? tr.from : [tr.from];
        const expanded = fromList.includes("*")
          ? stateNames.filter((s) => s !== tr.to)
          : fromList.filter((s) => hasOwn(layer.states, s));
        for (const f of expanded) {
          instantAdj.get(f)?.push({ to: tr.to, trIdx: ti });
        }
      }

      const color = new Map<string, 0 | 1 | 2>(); // 0=unvisited, 1=visiting, 2=done
      let reportedCycle = false;
      const dfsCycle = (u: string): void => {
        if (reportedCycle) return;
        color.set(u, 1);
        for (const edge of instantAdj.get(u) ?? []) {
          const c = color.get(edge.to) ?? 0;
          if (c === 1) {
            reportedCycle = true;
            warn(
              "L213",
              joinPointer(lp, "transitions", edge.trIdx),
              `Unconditional zero-delay transition cycle involving "${u}" -> "${edge.to}" in layer "${layer.name}".`,
              'Guard at least one transition in the cycle with a distinct condition ("when", positive "after", or "onDone").',
            );
            return;
          }
          if (c === 0) dfsCycle(edge.to);
        }
        color.set(u, 2);
      };
      for (const s of stateNames) {
        if ((color.get(s) ?? 0) === 0) dfsCycle(s);
      }
    }
  }

  // ── L211 (info, document-level per SPEC §11 rev 0.1.6): no always-on life ──
  {
    const clipHasAlwaysOnLife = (clipName: string | undefined): boolean => {
      if (!clipName) return false;
      const clip = doc.clips?.[clipName];
      if (!clip) return false;
      const isLooping = (clip.loop ?? "loop") !== "once";
      const hasOsc = !!clip.osc && Object.keys(clip.osc).length > 0;
      return isLooping || hasOsc;
    };
    const stateHasAlwaysOnLife = (st: State | undefined): boolean => {
      if (!st) return false;
      if (clipHasAlwaysOnLife(st.clip)) return true;
      if (st.blend) {
        for (const bc of st.blend.clips) {
          if (clipHasAlwaysOnLife(bc.clip)) return true;
        }
      }
      return false;
    };
    const hasInitialLoopOrOsc = (doc.machine?.layers ?? []).some((layer) =>
      stateHasAlwaysOnLife(layer.states[layer.initial]),
    );
    const hasBindings = (doc.bindings?.length ?? 0) > 0;
    if (!hasInitialLoopOrOsc && !hasBindings) {
      info(
        "L211",
        doc.machine ? "/machine" : "",
        "Document has no always-on life: no layer's initial state plays a looping clip or oscillator and there are no bindings.",
        "Add subtle idle motion (e.g. a looping clip or oscillator on an initial state) or a binding so the animation feels alive at rest.",
      );
    }
  }

  // ── L215: text character missing from font cmap, plus scan text template expressions for L205 ──
  for (const item of indexedNodes) {
    if (item.node.type !== "text") continue;
    const tn = item.node;
    const parsedTpl = parseTextTemplate(tn.text);
    const fontEntry = doc.fonts && hasOwn(doc.fonts, tn.font) ? doc.fonts[tn.font] : undefined;
    const fontRes = fontEntry ? parseTrueTypeBase64(fontEntry.data) : null;
    if (parsedTpl.ok) {
      const missingChars = new Set<string>();
      for (const part of parsedTpl.parts) {
        if (part.kind === "expr") {
          scanExpr(part.source, false);
        } else if (fontRes?.ok) {
          for (const ch of part.text) {
            if (ch === "\n" || ch === "\r") continue;
            const cp = ch.codePointAt(0)!;
            if (fontRes.font.glyphIndex(cp) === 0) {
              missingChars.add(ch);
            }
          }
        }
      }
      for (const ch of missingChars) {
        warn(
          "L215",
          joinPointer(item.pointer, "text"),
          `Character ${JSON.stringify(ch)} (U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}) has no glyph in font "${tn.font}".`,
          `Re-embed font "${tn.font}" with this character included, or choose a font that covers it.`,
        );
      }
    }
  }

  // ── L205: unused inputs, clips, poses, and triggers never read by any `when` ──
  if (doc.poses) {
    for (const poseName of Object.keys(doc.poses)) {
      if (!usedPoses.has(poseName)) {
        warn(
          "L205",
          joinPointer("/poses", poseName),
          `Pose "${poseName}" is defined but never used.`,
          `Reference "${poseName}" from a state, clip pose key, or "$extends", or remove it.`,
        );
      }
    }
  }
  if (doc.clips) {
    for (const clipName of Object.keys(doc.clips)) {
      if (!usedClips.has(clipName)) {
        warn(
          "L205",
          joinPointer("/clips", clipName),
          `Clip "${clipName}" is defined but never used.`,
          `Reference "${clipName}" from a state's "clip" or "blend", or remove it.`,
        );
      }
    }
  }
  if (doc.machine?.inputs) {
    for (const [inName, def] of Object.entries(doc.machine.inputs)) {
      const ip = joinPointer("/machine/inputs", inName);
      if (def.type === "trigger") {
        if (!triggersReadInWhen.has(inName)) {
          warn(
            "L205",
            ip,
            `Trigger input "${inName}" is never read by any "when" expression.`,
            `Use "${inName}" in a transition or listener "when" expression, or remove the trigger.`,
          );
        }
      } else if (!usedInputs.has(inName)) {
        warn(
          "L205",
          ip,
          `Input "${inName}" is defined but never used.`,
          `Read "${inName}" in an expression or blend, or remove the unused input.`,
        );
      }
    }
  }

  // ── L208: emitter can exceed max at highest keyed rate ──
  const highestRates = new Map<string, number>();
  for (const item of indexedNodes) {
    if (item.node.type === "emitter") {
      highestRates.set(item.node.id, item.node.rate ?? 0);
    }
  }
  const bumpRate = (propPath: string, v: unknown): void => {
    if (typeof v !== "number") return;
    const parsed = parsePropPath(propPath);
    if (!parsed || parsed.prop !== "rate") return;
    const prev = highestRates.get(parsed.nodeId);
    if (prev !== undefined && v > prev) highestRates.set(parsed.nodeId, v);
  };
  if (doc.poses) {
    for (const pose of Object.values(doc.poses)) {
      for (const [p, v] of Object.entries(pose)) {
        if (p !== "$extends") bumpRate(p, v);
      }
    }
  }
  if (doc.clips) {
    for (const clip of Object.values(doc.clips)) {
      if (clip.tracks) {
        for (const [p, tv] of Object.entries(clip.tracks)) {
          if (Array.isArray(tv)) {
            for (const kf of tv) bumpRate(p, kf.v);
          } else {
            bumpRate(p, tv);
          }
        }
      }
      if (clip.osc) {
        for (const [p, ov] of Object.entries(clip.osc)) {
          const parsed = parsePropPath(p);
          if (!parsed || parsed.prop !== "rate") continue;
          const prev = highestRates.get(parsed.nodeId);
          if (prev === undefined) continue;
          const list = Array.isArray(ov) ? ov : [ov];
          let oscPeak = 0;
          for (const o of list) oscPeak += (o.bias ?? 0) + Math.abs(o.amp);
          const candidate = prev + oscPeak;
          if (candidate > prev) highestRates.set(parsed.nodeId, candidate);
        }
      }
    }
  }
  for (const item of indexedNodes) {
    if (item.node.type !== "emitter") continue;
    const em = item.node as EmitterNode;
    const maxCap = em.max ?? 64;
    const lifeMax = Array.isArray(em.life) ? Math.max(em.life[0], em.life[1]) : em.life;
    const peakRate = highestRates.get(em.id) ?? 0;
    const expectedLive = peakRate * lifeMax;
    if (expectedLive > maxCap + 1e-6) {
      warn(
        "L208",
        item.pointer,
        `Emitter "${em.id}" can exceed max (${maxCap}) at peak rate ${peakRate}/s × ${lifeMax}s life ≈ ${expectedLive.toFixed(1)} live particles.`,
        `Raise "max" to at least ${Math.ceil(expectedLive)}, or lower "rate" or "life".`,
      );
    }
  }

  // ── L209: node drawn entirely outside the artboard at rest ──
  const worldMats: Mat[] = new Array(indexedNodes.length);
  const worldOps = new Float64Array(indexedNodes.length);
  const worldVis = new Uint8Array(indexedNodes.length);
  const artW = doc.artboard.width;
  const artH = doc.artboard.height;

  for (let i = 0; i < indexedNodes.length; i++) {
    const { node: n, parentIndex, pointer } = indexedNodes[i];
    const ox = n.origin?.[0] ?? (n.type === "text" ? (n.at?.[0] ?? 0) : 0);
    const oy = n.origin?.[1] ?? (n.type === "text" ? (n.at?.[1] ?? 0) : 0);
    const local = nodeLocalMatrix(
      n.x ?? 0,
      n.y ?? 0,
      ox,
      oy,
      n.rotation ?? 0,
      n.skewX ?? 0,
      n.scaleX ?? 1,
      n.scaleY ?? 1,
    );
    const world = parentIndex >= 0 ? mul(worldMats[parentIndex], local) : local;
    worldMats[i] = world;
    const op = clamp(n.opacity ?? 1, 0, 1);
    worldOps[i] = parentIndex >= 0 ? worldOps[parentIndex] * op : op;
    const vis = (n.visible ?? true) && (parentIndex < 0 || worldVis[parentIndex] === 1);
    worldVis[i] = vis ? 1 : 0;

    if (!vis || worldOps[i] <= 0) continue;
    if (n.type !== "path" && n.type !== "ellipse" && n.type !== "rect") continue;

    const shape = n as ShapeNode;
    const hasFill = shape.fill !== undefined && shape.fill !== null;
    const hasStroke = shape.stroke !== undefined && shape.stroke !== null && shape.stroke.width > 0;
    if (!hasFill && !hasStroke) continue;

    let segs;
    if (shape.type === "path") {
      const pr = parsePath(shape.d);
      segs = pr.ok ? pr.segs : [];
    } else if (shape.type === "ellipse") {
      segs = ellipseToPath(shape.cx ?? 0, shape.cy ?? 0, shape.rx, shape.ry);
    } else {
      segs = rectToPath(shape.cx ?? 0, shape.cy ?? 0, shape.width, shape.height, shape.radius ?? 0);
    }
    let b = pathBounds(segs, world);
    if (!b) continue;
    if (hasStroke && shape.stroke) {
      b = expandBounds(b, (shape.stroke.width * matrixMaxScale(world)) * 0.5);
    }
    if (b.x + b.width < 0 || b.x > artW || b.y + b.height < 0 || b.y > artH) {
      warn(
        "L209",
        pointer,
        `Node "${n.id}" is drawn entirely outside the ${artW}×${artH} artboard at rest.`,
        `Move "${n.id}" inside [0..${artW}, 0..${artH}] or hide it with "visible": false until needed.`,
      );
    }
  }

  return out;
}
