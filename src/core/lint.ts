import type {
  Action,
  ComponentDef,
  Diagnostic,
  EmitterNode,
  GroupNode,
  InstanceNode,
  Layer,
  Mat,
  Node,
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
import { layoutTextToSegs, parseTextTemplate, parseTrueTypeBase64, type ParsedFont } from "./font.ts";
import { mul, nodeLocalMatrix } from "./mat.ts";
import {
  ellipseToPath,
  expandBounds,
  matrixMaxScale,
  parsePath,
  pathBounds,
  rectToPath,
} from "./path.ts";
import { childNodes, getPropKind, getRestPropValue, parsePropPath, type PropKind } from "./props.ts";
import { collectBoneRuns, defaultBend, expandBoneList, expandBoneNodes, resolveDocSkins, segmentDistance } from "./rig.ts";
import { parseColor } from "./color.ts";
import { clamp, joinPointer } from "./util.ts";
import { hasOwn, MAX_PATH_SEGS_PER_SHAPE } from "./limits.ts";

const MIN_SEGMENT_SECONDS = 2 / 60 - 1e-6; // 2 frames at 60 fps

interface IndexedNodeInfo {
  node: Node;
  pointer: string;
  parentIndex: number;
}

function collectNodesWithPointers(nodes: Node[], basePath = ""): {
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
      const kids = childNodes(n);
      if (kids) walk(kids, joinPointer(ptr, "children"), idx);
    }
  };
  walk(nodes, joinPointer(basePath, "nodes"), -1);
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
 * Run static motion-quality lints (L201–L209, L211–L217) on a valid WispDoc (SPEC §11).
 * L210 is a simulation check owned by the CLI.
 */
export function lint(doc: WispDoc): Diagnostic[] {
  const out: Diagnostic[] = [];

  const warn = (code: string, path: string, message: string, hint: string): void => {
    out.push({ severity: "warning", code, path, message, hint });
  };
  const info = (code: string, path: string, message: string, hint: string): void => {
    out.push({ severity: "info", code, path, message, hint });
  };

  // Compute placed (reachable from root) components for L217 and L211
  const placedComponents = new Set<string>();
  if (doc.components) {
    const collectPlaced = (nodes: Node[]): void => {
      for (const n of nodes) {
        const kids = childNodes(n);
        if (kids) {
          collectPlaced(kids);
        } else if (n.type === "instance") {
          if (!placedComponents.has(n.of) && hasOwn(doc.components!, n.of)) {
            placedComponents.add(n.of);
            collectPlaced(doc.components![n.of].nodes);
          }
        }
      }
    };
    collectPlaced(doc.nodes);

    for (const compName of Object.keys(doc.components)) {
      if (!placedComponents.has(compName)) {
        warn(
          "L217",
          joinPointer("/components", compName),
          `Component "${compName}" is defined but never placed by any instance node.`,
          `Place "${compName}" with { "type": "instance", "of": "${compName}" } or remove the unused component.`,
        );
      }
    }
  }

  const lintScope = (
    authored: Pick<ComponentDef, "nodes" | "poses" | "clips" | "machine" | "bindings" | "constraints">,
    basePath: string,
    isRoot: boolean,
  ): boolean => {
    const sp = (...segs: (string | number)[]) => joinPointer(basePath, ...segs);
    // Rigs are linted in the form parse() leaves them: runs written out as nested bones, every `from`
    // filled in, run ids in `bones` lists replaced by their bones. A document that was not parsed is
    // brought to that form here, so a finding never depends on which of the two lint was handed.
    // (`origin` cannot be told apart after parse(): no lint may ask whether it was written.)
    const runs = collectBoneRuns(authored.nodes);
    const scene = {
      ...authored,
      nodes: expandBoneNodes(authored.nodes),
      ...(runs.size > 0 && authored.constraints
        ? { constraints: authored.constraints.map((c) => ({ ...c, bones: expandBoneList(c.bones, runs) })) }
        : {}),
    };
    const { list: indexedNodes, byId: nodeById } = collectNodesWithPointers(scene.nodes, basePath);
    const compiledPoses = compilePoses({ poses: scene.poses, palette: doc.palette }, nodeById);
    const compiledClips = compileClips({ clips: scene.clips, palette: doc.palette }, nodeById, compiledPoses);

    // ── L201 (loop seam), L202 (short segment), L207 (opacity/scale range) on clips ──
    const clipUsedAdd = new Set<string>();
    const clipUsedNonAdd = new Set<string>();
    if (scene.machine?.layers) {
      for (const layer of scene.machine.layers) {
        const bucket = layer.mode === "add" ? clipUsedAdd : clipUsedNonAdd;
        for (const st of Object.values(layer.states)) {
          if (st.clip) bucket.add(st.clip);
          if (st.blend) {
            for (const bc of st.blend.clips) bucket.add(bc.clip);
          }
        }
      }
    }
    if (scene.clips) {
      for (const [clipName, clip] of Object.entries(scene.clips)) {
        const cp = sp("clips", clipName);
        const compiled = compiledClips.get(clipName);
        const isLoop = (clip.loop ?? "loop") === "loop";
        const isAddOnlyClip = clipUsedAdd.has(clipName) && !clipUsedNonAdd.has(clipName);

        if (isLoop && compiled) {
          const reportedScaleNodes = new Set<string>();
          for (const [propPath, track] of compiled.tracks) {
            if (track.keys.length < 2) continue;
            const first = track.keys[0].v;
            const last = track.keys[track.keys.length - 1].v;
            if (!internalValuesEqual(track.kind, first, last)) {
              const parsed = parsePropPath(propPath);
              if (
                parsed?.prop === "stroke.trimOffset" &&
                typeof first === "number" &&
                typeof last === "number" &&
                Math.abs((last - first) - Math.round(last - first)) < 1e-6
              ) {
                continue;
              }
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

        if (clip.tracks) {
          for (const [propPath, rawTrack] of Object.entries(clip.tracks)) {
            const tp = joinPointer(cp, "tracks", propPath);
            const parsed = parsePropPath(propPath);
            const prop = parsed?.prop ?? "";

            const checkRangeVal = (val: unknown, ptr: string): void => {
              if (isAddOnlyClip || typeof val !== "number") return;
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
    if (scene.poses) {
      for (const [poseName, pose] of Object.entries(scene.poses)) {
        const pp = sp("poses", poseName);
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
          if (scene.machine?.inputs && hasOwn(scene.machine.inputs, node.name)) {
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

    const resolveActionTargetType = (key: string): string | undefined => {
      if (key.includes(".")) {
        const [instId, childIn] = key.split(".");
        const instNode = nodeById.get(instId);
        if (instNode?.type === "instance" && doc.components && hasOwn(doc.components, instNode.of)) {
          const compInputs = doc.components[instNode.of].machine?.inputs;
          if (compInputs && hasOwn(compInputs, childIn)) return compInputs[childIn].type;
        }
        return undefined;
      }
      return scene.machine?.inputs && hasOwn(scene.machine.inputs, key)
        ? scene.machine.inputs[key].type
        : undefined;
    };

    const scanActions = (actions: Action[] | undefined): void => {
      if (!actions) return;
      for (const act of actions) {
        if ("fire" in act) {
          if (!act.fire.includes(".")) usedInputs.add(act.fire);
        } else if ("toggle" in act) {
          if (!act.toggle.includes(".")) usedInputs.add(act.toggle);
        } else if ("set" in act) {
          for (const [k, v] of Object.entries(act.set)) {
            if (!k.includes(".")) usedInputs.add(k);
            const targetType = resolveActionTargetType(k);
            if (typeof v === "string" && targetType !== "string") scanExpr(v, false);
          }
        }
      }
    };

    // Scan instance.inputs mappings in parent scope for L205
    for (const item of indexedNodes) {
      if (item.node.type !== "instance") continue;
      const inst = item.node as InstanceNode;
      if (!inst.inputs || !doc.components || !hasOwn(doc.components, inst.of)) continue;
      const compInputs = doc.components[inst.of].machine?.inputs;
      if (!compInputs) continue;
      for (const [childIn, rawVal] of Object.entries(inst.inputs)) {
        if (typeof rawVal !== "string" || !hasOwn(compInputs, childIn)) continue;
        const def = compInputs[childIn];
        if (def.type === "string") {
          const tp = parseTextTemplate(rawVal);
          if (tp.ok) {
            for (const part of tp.parts) {
              if (part.kind !== "expr") continue;
              if (
                part.bareIdent !== undefined &&
                scene.machine?.inputs &&
                hasOwn(scene.machine.inputs, part.bareIdent) &&
                scene.machine.inputs[part.bareIdent]?.type === "string"
              ) {
                usedInputs.add(part.bareIdent);
              } else {
                scanExpr(part.source, false);
              }
            }
          }
        } else {
          scanExpr(rawVal, def.type === "trigger");
        }
      }
    }

    if (scene.poses) {
      for (const pose of Object.values(scene.poses)) {
        if (typeof pose.$extends === "string") usedPoses.add(pose.$extends);
      }
    }
    if (scene.clips) {
      for (const clip of Object.values(scene.clips)) {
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
    if (scene.bindings) {
      for (let i = 0; i < scene.bindings.length; i++) {
        const b = scene.bindings[i];
        const parsed = parsePropPath(b.target);
        const exprScan = scanExpr(b.expr, false);
        scanExpr(b.weight, false);
        if (!b.spring) {
          if (exprScan.readsPointer) {
            warn(
              "L206",
              sp("bindings", i),
              `Binding on "${b.target}" reads pointer/look without a spring.`,
              'Add a spring such as "spring": { "smooth": 0.12 } so pointer-driven motion feels organic.',
            );
          }
          if (parsed && TRANSFORM_PROPS.has(parsed.prop)) {
            for (const queriedId of exprScan.worldQueryNodes) {
              if (isSameOrAncestor(parsed.nodeId, queriedId)) {
                warn(
                  "L212",
                  sp("bindings", i),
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

    // ── Bones, skins and constraints (SPEC §22): L219–L224, and bones for L205 ──
    {
      const drivenProps = new Map<string, string>(); // prop path → where it is driven (first found)
      const drive = (propPath: string, where: string): void => {
        if (!drivenProps.has(propPath)) drivenProps.set(propPath, where);
      };
      /** Largest |rotation| any pose or clip keys on a bone, for L223. */
      const peakRotation = new Map<string, number>();
      for (const [poseName, pose] of compiledPoses) {
        for (const [propPath, v] of pose) {
          drive(propPath, `pose "${poseName}"`);
          if (propPath.endsWith(".rotation") && typeof v.value === "number") {
            peakRotation.set(propPath, Math.max(peakRotation.get(propPath) ?? 0, Math.abs(v.value)));
          }
        }
      }
      for (const [clipName, clip] of compiledClips) {
        for (const propPath of clip.drivenProps) drive(propPath, `clip "${clipName}"`);
        for (const [propPath, tr] of clip.tracks) {
          if (!propPath.endsWith(".rotation")) continue;
          for (const kf of tr.keys) {
            if (typeof kf.v === "number") {
              peakRotation.set(propPath, Math.max(peakRotation.get(propPath) ?? 0, Math.abs(kf.v)));
            }
          }
        }
      }
      if (scene.bindings) {
        for (let i = 0; i < scene.bindings.length; i++) drive(scene.bindings[i].target, `binding ${i}`);
      }

      const bonesInSkin = new Set<string>();
      const bonesInConstraint = new Set<string>();
      const ikBones = new Set<string>();
      const ikAlwaysOn = new Map<string, number>(); // bone → index of an ik whose mix is always 1
      const constraints = scene.constraints ?? [];
      for (let i = 0; i < constraints.length; i++) {
        const c = constraints[i];
        const cp = sp("constraints", i);
        for (const id of c.bones) bonesInConstraint.add(id);
        if (typeof c.mix === "string") scanExpr(c.mix, false);
        if (c.type !== "ik") continue;
        for (const id of c.bones) ikBones.add(id);
        if (c.mix === undefined || c.mix === 1) for (const id of c.bones) ikAlwaysOn.set(id, i);
        if (typeof c.target !== "string") {
          const sx = scanExpr(c.target.x, false);
          const sy = scanExpr(c.target.y, false);
          if (!c.spring && (sx.readsPointer || sy.readsPointer)) {
            warn(
              "L221",
              cp,
              `The ik on "${c.bones[0]}" follows the pointer with no spring, so the limb snaps to the cursor.`,
              'Add "spring": { "smooth": 0.1 } to the constraint: the target then eases toward the pointer.',
            );
          }
        }
        if (typeof c.target === "string") {
          const t = nodeById.get(c.target);
          // Asked of the value, not of the spelling: an omitted origin and a written [0, 0] are the same
          // target point, and after parse() the same document.
          const atZero = t !== undefined && (t.origin?.[0] ?? 0) === 0 && (t.origin?.[1] ?? 0) === 0;
          if (t && (t.type === "ellipse" || t.type === "rect") && atZero && ((t.cx ?? 0) !== 0 || (t.cy ?? 0) !== 0)) {
            warn(
              "L221",
              cp,
              `The ik on "${c.bones[0]}" reaches for "${c.target}", whose "origin" is (0, 0): a node's target point is its origin, here the (0, 0) of its own coordinates and not the centre of the shape at (${t.cx ?? 0}, ${t.cy ?? 0}).`,
              `Add "origin": [${t.cx ?? 0}, ${t.cy ?? 0}] to "${c.target}", or aim at a group placed where the hand should go.`,
            );
          }
        }
        if (c.bones.length === 2 && c.bend === undefined) {
          const u = nodeById.get(c.bones[0]);
          const v = nodeById.get(c.bones[1]);
          if (u?.type === "bone" && v?.type === "bone" && u.from && v.from) {
            const drawn = defaultBend(
              v.from[0] + (v.x ?? 0) - u.from[0], v.from[1] + (v.y ?? 0) - u.from[1],
              v.to[0] - v.from[0], v.to[1] - v.from[1],
            );
            if (drawn.inLine) {
              warn(
                "L220",
                cp,
                `"${c.bones[0]}" and "${c.bones[1]}" are drawn in line, so the ik cannot tell which way the joint bends; it bends clockwise.`,
                'Say which way: "bend": 1 turns the second bone clockwise from the first, "bend": -1 the other way. Check the result on a sheet with --bones.',
              );
            }
          }
        }
      }

      const SKIN_TRANSFORM_PROPS = ["x", "y", "rotation", "scaleX", "scaleY", "skewX"];
      // The authored nodes: a skin may still name a run, which only they can resolve.
      const skins = resolveDocSkins(authored.nodes, MAX_PATH_SEGS_PER_SHAPE);
      for (const skin of skins) {
        for (const id of skin.bones) bonesInSkin.add(id);
        const item = indexedNodes.find((x) => x.node.id === skin.pathId);
        if (!item || item.node.type !== "path") continue;
        const node = item.node;
        const skp = joinPointer(item.pointer, "skin");

        const geo = skin.geometry;
        if (geo) {
          const nBones = skin.bones.length;
          const used = new Array<boolean>(nBones).fill(false);
          let longest = 0;
          for (let k = 0; k < nBones; k++) {
            const o = k * 4;
            const len = Math.hypot(skin.boneSegs[o + 2] - skin.boneSegs[o], skin.boneSegs[o + 3] - skin.boneSegs[o + 1]);
            if (len > longest) longest = len;
          }
          let farthest = 0;
          for (let pi = 0; pi < geo.rows.length; pi++) {
            const row = geo.rows[pi];
            let nearest = Infinity;
            for (let k = 0; k < nBones; k++) {
              if (row[k] > 0) used[k] = true;
              const o = k * 4;
              const d = segmentDistance(geo.bindQ[pi * 2], geo.bindQ[pi * 2 + 1], skin.boneSegs[o], skin.boneSegs[o + 1], skin.boneSegs[o + 2], skin.boneSegs[o + 3]);
              if (d < nearest) nearest = d;
            }
            if (nearest > farthest) farthest = nearest;
          }
          for (let k = 0; k < nBones; k++) {
            if (!used[k]) {
              warn(
                "L219",
                joinPointer(skp, "bones"),
                `Bone "${skin.bones[k]}" moves no point of "${skin.pathId}": every point is nearer another bone.`,
                `Check that "${skin.bones[k]}" lies along the part of the path it should bend ("wisp render --bones" draws the bones over the picture), or remove it from the skin.`,
              );
            }
          }
          if (farthest > 2 * longest) {
            warn(
              "L219",
              skp,
              `A point of "${skin.pathId}" is ${Math.round(farthest)} px from its nearest bone, more than twice the longest listed bone (${Math.round(longest)} px).`,
              `The bones probably do not lie on the path. Bones and path share the coordinates of the group they are in; compare them with "wisp render --bones".`,
            );
          }
        }

        const drivenTransform = SKIN_TRANSFORM_PROPS.map((prop) => `${skin.pathId}.${prop}`).find((pp) => drivenProps.has(pp));
        if (drivenTransform) {
          warn(
            "L222",
            item.pointer,
            `${drivenProps.get(drivenTransform)} drives "${drivenTransform}", but "${skin.pathId}" is skinned: its bones place its points, so this moves nothing.`,
            `Animate the bones (${skin.bones.map((b) => `"${b}.rotation"`).join(", ")}) or a group that holds both the bones and the path.`,
          );
        }
        // L223: a closed skinned path whose fold will show.
        if (node.fillRule === "evenodd") {
          warn(
            "L223",
            item.pointer,
            `Skinned path "${skin.pathId}" uses fillRule "evenodd": where a bend folds the path over itself, the overlap shows as a hole.`,
            'Use the default "nonzero" fill rule on a skinned path.',
          );
        } else if (skin.closed) {
          const underIk = skin.bones.some((b) => ikBones.has(b));
          const peak = Math.max(0, ...skin.bones.map((b) => peakRotation.get(`${b}.rotation`) ?? 0));
          const stroked = node.stroke !== undefined && node.stroke !== null && node.stroke.width > 0;
          if (underIk || (stroked && peak >= 100)) {
            warn(
              "L223",
              item.pointer,
              underIk
                ? `"${skin.pathId}" is a closed outline bent by an ik: when the limb folds, the outline crosses itself${stroked ? " and its stroke shows inside the limb" : " and a small gap can open inside the joint"}.`
                : `"${skin.pathId}" is a closed, stroked outline bent by up to ${Math.round(peak)}°: past about 100° the outline crosses itself and the stroke shows inside the limb.`,
              `Draw a limb as an open centre line with a thick round stroke: "d": "M <shoulder> L <wrist>", "fill": null, "stroke": { "width": <thickness>, "cap": "round", "join": "round" }, and for an outline a second, wider stroke of the outline colour behind it. Keep filled skinned outlines for shapes that taper and bend gently, such as tails.`,
            );
          }
        }
      }

      for (const item of indexedNodes) {
        const n = item.node;
        if (n.type !== "bone") continue;
        const idx = constraints.length > 0 ? ikAlwaysOn.get(n.id) : undefined;
        const rotDriver = drivenProps.get(`${n.id}.rotation`);
        if (idx !== undefined && rotDriver) {
          warn(
            "L224",
            sp("constraints", idx),
            `${rotDriver} drives "${n.id}.rotation", but the ik at index ${idx} always takes the bone over ("mix" is 1), so that motion is never seen.`,
            `Give the ik a "mix" that lets the animation through (an expression such as "mix(\\"layer\\", \\"state\\")"), or remove the keys.`,
          );
        }
        const unused = !bonesInSkin.has(n.id) && !bonesInConstraint.has(n.id) && (n.children ?? []).length === 0;
        if (unused) {
          warn(
            "L205",
            item.pointer,
            `Bone "${n.id}" is never used: no skin lists it, no constraint names it and nothing rides it.`,
            `List "${n.id}" in a path's "skin.bones", give it "children", or remove it.`,
          );
        }
      }
    }

    // ── Machine lints: L203, L204, L213, and usage collection for L205 ──
    if (scene.machine) {
      if (scene.machine.listeners) {
        for (const ls of scene.machine.listeners) {
          scanExpr(ls.when, true);
          scanActions(ls.do);
        }
      }

      for (let li = 0; li < scene.machine.layers.length; li++) {
        const layer = scene.machine.layers[li];
        const lp = sp("machine", "layers", li);
        const isAdd = layer.mode === "add";
        const stateNames = Object.keys(layer.states);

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
                  `Transition to "${tr.to}" in layer "${layer.name}" has duration 0 between states driving different values (a step, not a pop-by-itself).`,
                  'If the destination\'s first frame is its visible pose, use 0.1–0.25 s; if that frame is the hidden or off-screen pose (an entrance), keep 0 — a crossfade would drag the incoming copy from the visible value and flash it.',
                );
              }
            }
          }
        }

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
          const stp = joinPointer(lp, "states", sName);
          if (!reachable.has(sName)) {
            warn(
              "L204",
              stp,
              `State "${sName}" in layer "${layer.name}" is unreachable from initial state "${layer.initial}".`,
              `Add a transition targeting "${sName}" or remove the unreachable state.`,
            );
          } else if (sName !== layer.initial) {
            const outs = adj.get(sName);
            const hasExit = outs ? [...outs].some((t) => t !== sName) : false;
            if (!hasExit) {
              warn(
                "L204",
                stp,
                `State "${sName}" in layer "${layer.name}" has no outgoing transition (dead end).`,
                `Add a transition out of "${sName}" (e.g. back to "${layer.initial}" using onDone, after, or when).`,
              );
            }
          }
        }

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

        const color = new Map<string, 0 | 1 | 2>();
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

    // ── L218: blend on a group or an instance has no effect ──
    for (const item of indexedNodes) {
      if ((item.node.type === "group" || item.node.type === "instance") && item.node.blend !== undefined) {
        warn(
          "L218",
          joinPointer(item.pointer, "blend"),
          `"blend" on ${item.node.type} "${item.node.id}" has no effect (blend applies only to drawn shapes).`,
          "Put \"blend\" on the shape nodes (path, ellipse, rect, text) inside instead.",
        );
      }
    }

    // ── L215 & L216 on text nodes ──
    for (const item of indexedNodes) {
      if (item.node.type !== "text") continue;
      const tn = item.node;
      const parsedTpl = parseTextTemplate(tn.text);
      const fontEntry = doc.fonts && hasOwn(doc.fonts, tn.font) ? doc.fonts[tn.font] : undefined;
      const fontRes = fontEntry ? parseTrueTypeBase64(fontEntry.data) : null;
      if (parsedTpl.ok) {
        const missingChars = new Set<string>();
        let showsStringInput = false;
        for (const part of parsedTpl.parts) {
          if (part.kind === "expr") {
            const isStringInput =
              part.bareIdent !== undefined &&
              scene.machine?.inputs !== undefined &&
              hasOwn(scene.machine.inputs, part.bareIdent) &&
              scene.machine.inputs[part.bareIdent]?.type === "string";
            if (isStringInput) {
              usedInputs.add(part.bareIdent!);
              showsStringInput = true;
            } else {
              scanExpr(part.source, false);
            }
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
        if (showsStringInput && fontRes?.ok) {
          const missingAscii: string[] = [];
          for (let cp = 0x20; cp <= 0x7e; cp++) {
            if (fontRes.font.glyphIndex(cp) === 0) {
              missingAscii.push(String.fromCodePoint(cp));
            }
          }
          if (missingAscii.length > 0) {
            const sample = missingAscii.slice(0, 6).map((c) => JSON.stringify(c)).join(", ");
            warn(
              "L216",
              joinPointer(item.pointer, "font"),
              `Text node "${tn.id}" displays a string input, but font "${tn.font}" is missing ${missingAscii.length} printable ASCII glyph(s) (e.g. ${sample}).`,
              `Embed printable ASCII with: wisp font embed <doc> --name ${tn.font} --file <font.ttf> --range ascii`,
            );
          }
        }
      }
    }

    // ── L205: unused inputs, clips, poses, and triggers never read by any `when` ──
    if (scene.poses) {
      for (const poseName of Object.keys(scene.poses)) {
        if (!usedPoses.has(poseName)) {
          warn(
            "L205",
            sp("poses", poseName),
            `Pose "${poseName}" is defined but never used.`,
            `Reference "${poseName}" from a state, clip pose key, or "$extends", or remove it.`,
          );
        }
      }
    }
    if (scene.clips) {
      for (const clipName of Object.keys(scene.clips)) {
        if (!usedClips.has(clipName)) {
          warn(
            "L205",
            sp("clips", clipName),
            `Clip "${clipName}" is defined but never used.`,
            `Reference "${clipName}" from a state's "clip" or "blend", or remove it.`,
          );
        }
      }
    }
    if (scene.machine?.inputs) {
      for (const [inName, def] of Object.entries(scene.machine.inputs)) {
        const ip = sp("machine", "inputs", inName);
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
    if (scene.poses) {
      for (const pose of Object.values(scene.poses)) {
        for (const [p, v] of Object.entries(pose)) {
          if (p !== "$extends") bumpRate(p, v);
        }
      }
    }
    if (scene.clips) {
      for (const clip of Object.values(scene.clips)) {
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

    // ── L209: root node drawn entirely outside the artboard at rest when nothing can bring it in ──
    if (isRoot) {
      const MOVE_PROPS = new Set(["x", "y", "cx", "cy", "rotation", "scale", "scaleX", "scaleY"]);
      const movedNodes = new Set<string>();
      const markMovedProp = (propPath: string): void => {
        const parsed = parsePropPath(propPath);
        if (parsed && MOVE_PROPS.has(parsed.prop)) movedNodes.add(parsed.nodeId);
      };
      if (scene.poses) {
        for (const pose of Object.values(scene.poses)) {
          for (const p of Object.keys(pose)) {
            if (p !== "$extends") markMovedProp(p);
          }
        }
      }
      for (const poseMap of compiledPoses.values()) {
        for (const p of poseMap.keys()) markMovedProp(p);
      }
      if (scene.clips) {
        for (const clip of Object.values(scene.clips)) {
          if (clip.tracks) {
            for (const p of Object.keys(clip.tracks)) markMovedProp(p);
          }
          if (clip.osc) {
            for (const p of Object.keys(clip.osc)) markMovedProp(p);
          }
        }
      }
      if (scene.bindings) {
        for (const b of scene.bindings) markMovedProp(b.target);
      }
      // A constraint turns its bones, and with them whatever rides them.
      for (const c of scene.constraints ?? []) {
        for (const id of c.bones) movedNodes.add(id);
      }

      const worldMats: Mat[] = new Array(indexedNodes.length);
      const worldOps = new Float64Array(indexedNodes.length);
      const worldVis = new Uint8Array(indexedNodes.length);
      const indexByNodeId = new Map<string, number>();
      const artW = doc.artboard.width;
      const artH = doc.artboard.height;

      const parsedFonts = new Map<string, ParsedFont>();
      if (doc.fonts) {
        for (const [fName, fDef] of Object.entries(doc.fonts)) {
          const res = parseTrueTypeBase64(fDef.data);
          if (res.ok) parsedFonts.set(fName, res.font);
        }
      }

      for (let i = 0; i < indexedNodes.length; i++) {
        const { node: n, parentIndex } = indexedNodes[i];
        indexByNodeId.set(n.id, i);
        const ox = n.origin?.[0] ?? (n.type === "text" ? (n.at?.[0] ?? 0) : n.type === "bone" ? (n.from?.[0] ?? 0) : 0);
        const oy = n.origin?.[1] ?? (n.type === "text" ? (n.at?.[1] ?? 0) : n.type === "bone" ? (n.from?.[1] ?? 0) : 0);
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
      }

      const stranded: { node: Node; pointer: string; drawn: number }[] = [];

      const visitStranded = (
        node: Node,
        pointer: string,
        ancestorMoves: boolean,
      ): [number, number] => {
        const idx = indexByNodeId.get(node.id);
        if (idx === undefined || worldVis[idx] === 0 || worldOps[idx] <= 0) {
          return [0, 0];
        }
        const moves = ancestorMoves || movedNodes.has(node.id);
        const first = stranded.length;
        let drawn = 0;
        let outside = 0;

        const kids = childNodes(node);
        if (kids) {
          for (let ci = 0; ci < kids.length; ci++) {
            const [d, o] = visitStranded(
              kids[ci],
              joinPointer(pointer, "children", ci),
              moves,
            );
            drawn += d;
            outside += o;
          }
        } else if (
          node.type === "path" ||
          node.type === "ellipse" ||
          node.type === "rect" ||
          node.type === "text"
        ) {
          const hasFill = node.fill !== undefined && node.fill !== null;
          const hasStroke =
            node.stroke !== undefined && node.stroke !== null && node.stroke.width > 0;
          if (hasFill || hasStroke) {
            const world = worldMats[idx];
            let segs;
            if (node.type === "path") {
              const pr = parsePath(node.d);
              segs = pr.ok ? pr.segs : [];
            } else if (node.type === "ellipse") {
              segs = ellipseToPath(node.cx ?? 0, node.cy ?? 0, node.rx, node.ry);
            } else if (node.type === "rect") {
              segs = rectToPath(
                node.cx ?? 0,
                node.cy ?? 0,
                node.width,
                node.height,
                node.radius ?? 0,
              );
            } else {
              const font = parsedFonts.get(node.font);
              segs = font
                ? layoutTextToSegs(font, node.text, {
                    size: node.size,
                    atX: node.at?.[0] ?? 0,
                    atY: node.at?.[1] ?? 0,
                    align: node.align ?? "left",
                    letterSpacing: node.letterSpacing ?? 0,
                    lineHeight: node.lineHeight ?? 1.2,
                    maxWidth: node.maxWidth,
                  })
                : [];
            }
            let b = pathBounds(segs, world);
            if (b) {
              if (hasStroke && node.stroke) {
                b = expandBounds(b, node.stroke.width * matrixMaxScale(world) * 0.5);
              }
              drawn = 1;
              if (!moves && (b.x + b.width < 0 || b.x > artW || b.y + b.height < 0 || b.y > artH)) {
                outside = 1;
              }
            }
          }
        }

        if (drawn > 0 && drawn === outside) {
          stranded.length = first;
          stranded.push({ node, pointer, drawn });
        }
        return [drawn, outside];
      };

      for (let i = 0; i < scene.nodes.length; i++) {
        visitStranded(scene.nodes[i], joinPointer("/nodes", i), false);
      }

      for (const { node, pointer, drawn } of stranded) {
        const isShape =
          node.type === "path" ||
          node.type === "ellipse" ||
          node.type === "rect" ||
          node.type === "text";
        const message =
          drawn === 1 && isShape
            ? `Node "${node.id}" is drawn entirely outside the ${artW}×${artH} artboard at rest.`
            : `Node "${node.id}" has ${drawn} drawn descendants entirely outside the ${artW}×${artH} artboard at rest.`;
        warn(
          "L209",
          pointer,
          message,
          `Move "${node.id}" inside [0..${artW}, 0..${artH}], or drive its position/scale/rotation (a binding or clip that slides it in), or hold it hidden with "visible": false until something drives it.`,
        );
      }
    }

    // Compute whether this scope contributes always-on life (for L211)
    const clipHasAlwaysOnLife = (clipName: string | undefined): boolean => {
      if (!clipName) return false;
      const clip = scene.clips?.[clipName];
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
    const hasInitialLoopOrOsc = (scene.machine?.layers ?? []).some((layer) =>
      stateHasAlwaysOnLife(layer.states[layer.initial]),
    );
    const hasBindings = (scene.bindings?.length ?? 0) > 0;
    const hasConstraints = (scene.constraints?.length ?? 0) > 0;
    return hasInitialLoopOrOsc || hasBindings || hasConstraints;
  };

  let hasAnyAlwaysOnLife = lintScope(doc, "", true);
  if (doc.components) {
    for (const [compName, comp] of Object.entries(doc.components)) {
      const compLife = lintScope(comp, joinPointer("/components", compName), false);
      if (placedComponents.has(compName) && compLife) {
        hasAnyAlwaysOnLife = true;
      }
    }
  }

  // ── L211 (info, document-level per SPEC §11 rev 0.1.6): no always-on life ──
  if (!hasAnyAlwaysOnLife) {
    info(
      "L211",
      doc.machine ? "/machine" : "",
      "Document has no always-on life: no layer's initial state plays a looping clip or oscillator and there are no bindings or constraints.",
      "Add subtle idle motion (e.g. a looping clip or oscillator on an initial state) or a binding so the animation feels alive at rest.",
    );
  }

  return out;
}
