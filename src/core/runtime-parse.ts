import type { BoneNode, Diagnostic, InputDef, Node, ParseResult, PathSeg, WispDoc } from "./types.ts";
import { resolveColor } from "./color.ts";
import { resolveEaseOrNull } from "./ease.ts";
import { parseExpr } from "./expr.ts";
import { parseTextTemplate, parseTrueTypeBase64 } from "./font.ts";
import { parsePath } from "./path.ts";
import { getPropKind, parsePropPath } from "./props.ts";
import { defaultDetail, defaultFalloff, planSubdivision, runBoneIds, subdividedSegmentCount } from "./rig.ts";
import { ID_REGEX, isPlainObject, joinPointer } from "./util.ts";
import {
  MAX_COMPONENT_DEPTH,
  MAX_COMPONENT_INSTANCES,
  MAX_CONSTRAINTS,
  MAX_DOC_BYTES,
  MAX_KEYFRAMES_PER_TRACK,
  MAX_LAYERS,
  MAX_NODES,
  MAX_NUMBER_MAGNITUDE,
  MAX_PATH_SEGS_PER_SHAPE,
  MAX_SKIN_BONES,
  MAX_STATES_PER_LAYER,
  MAX_STRING_INPUTS,
  MAX_STRING_LENGTH,
  MAX_TOTAL_PATH_SEGS,
  MAX_TRANSITIONS_PER_LAYER,
  MAX_TREE_DEPTH,
  nullDict,
  utf8ByteLength,
} from "./limits.ts";

interface InstRef {
  of: string;
  path: string;
  depth: number;
}

interface ScopeInfo {
  nodes: number;
  nodeLim: boolean;
  depth: number;
  insts: InstRef[];
}

const TRANSFORM_NUM_KEYS = ["x", "y", "rotation", "skewX", "scaleX", "scaleY", "opacity"] as const;

/**
 * Slim runtime parser/validator for browser player bundles (SPEC 0.2.4).
 * Keeps error codes, JSON-pointer paths, and SPEC §17/§20/§21 safety limits
 * while omitting authoring-only prose hints and fuzzy-match tables.
 */
export function parseRuntime(input: string | unknown): ParseResult {
  const diagnostics: Diagnostic[] = [];
  const err = (code: string, path: string, message = code): void => {
    diagnostics.push({ severity: "error", code, path, message });
  };
  const num = (v: unknown, path: string, min?: number, gt?: number): boolean => {
    if (
      typeof v !== "number" ||
      !Number.isFinite(v) ||
      Math.abs(v) > MAX_NUMBER_MAGNITUDE ||
      (min !== undefined && v < min) ||
      (gt !== undefined && v <= gt)
    ) {
      err("E103", path);
      return false;
    }
    return true;
  };
  const range = (v: unknown, path: string, gt?: number): void => {
    if (typeof v === "number") {
      num(v, path, undefined, gt);
    } else if (Array.isArray(v) && v.length === 2) {
      const a = num(v[0], path, undefined, gt);
      const b = num(v[1], path, undefined, gt);
      if (a && b && (v[0] as number) > (v[1] as number)) err("E103", path);
    } else {
      err("E103", path);
    }
  };
  const optNum = (obj: Record<string, unknown>, path: string, key: string, min?: number, gt?: number): void => {
    if (obj[key] !== undefined) num(obj[key], `${path}/${key}`, min, gt);
  };
  const checkExpr = (src: unknown, path: string): void => {
    if (typeof src === "string") {
      const r = parseExpr(src);
      if (!r.ok) err("E150", path, `${r.error.column}`);
    }
  };
  const checkPropRef = (nodeMap: Map<string, Node>, pp: string, tp: string, needNum: boolean): string | undefined => {
    if (pp.includes("/")) { err("E193", tp); return undefined; }
    const parsed = parsePropPath(pp);
    const node = parsed ? nodeMap.get(parsed.nodeId) : undefined;
    const kind = node && parsed ? getPropKind(node, parsed.prop) : undefined;
    if (!parsed || !node) { err(parsed ? "E112" : "E120", tp); return undefined; }
    if (!kind) { err(needNum ? "E160" : "E120", tp); return undefined; }
    if (needNum && kind !== "number") { err("E160", tp); return undefined; }
    return kind;
  };

  let raw: unknown = input;
  if (typeof input === "string") {
    const bytes = input.length * 3 <= MAX_DOC_BYTES ? input.length : utf8ByteLength(input);
    if (bytes > MAX_DOC_BYTES) {
      err("E170", "");
      return { diagnostics };
    }
    try {
      raw = JSON.parse(input);
    } catch {
      err("E100", "");
      return { diagnostics };
    }
  }
  if (!isPlainObject(raw)) {
    err("E100", "");
    return { diagnostics };
  }
  if (raw.wisp !== "0.1") err("E101", "/wisp");
  if (typeof raw.name !== "string" || !raw.name) err("E103", "/name");

  let palette: Record<string, string> | undefined;
  if (isPlainObject(raw.palette)) {
    palette = nullDict<string>();
    for (const [k, v] of Object.entries(raw.palette)) {
      if (typeof v === "string") palette[k] = v;
    }
    for (const [k, v] of Object.entries(raw.palette)) {
      const p = joinPointer("/palette", k);
      if (typeof v !== "string") err("E103", p);
      else {
        const r = resolveColor(v, palette);
        if (typeof r === "string") err(r, p);
      }
    }
  }

  if (!isPlainObject(raw.artboard)) {
    err("E103", "/artboard");
  } else {
    num(raw.artboard.width, "/artboard/width", undefined, 0);
    num(raw.artboard.height, "/artboard/height", undefined, 0);
    if (typeof raw.artboard.background === "string") {
      const r = resolveColor(raw.artboard.background, palette);
      if (typeof r === "string") err(r, "/artboard/background");
    }
  }

  const fontNames = new Set<string>();
  if (raw.fonts !== undefined) {
    if (!isPlainObject(raw.fonts)) {
      err("E103", "/fonts");
    } else {
      for (const [fn, fv] of Object.entries(raw.fonts)) {
        fontNames.add(fn);
        if (!isPlainObject(fv) || typeof fv.data !== "string" || !parseTrueTypeBase64(fv.data).ok) {
          err("E181", joinPointer("/fonts", fn, "data"));
        }
      }
    }
  }

  let totalSegs = 0;
  let totalSegsReported = false;
  const checkSegs = (d: string, path: string): void => {
    const pr = parsePath(d);
    if (!pr.ok) {
      err("E115", path, `${pr.offset}`);
      return;
    }
    if (pr.segs.length > MAX_PATH_SEGS_PER_SHAPE) err("E170", path);
    totalSegs += pr.segs.length;
    if (totalSegs > MAX_TOTAL_PATH_SEGS && !totalSegsReported) {
      totalSegsReported = true;
      err("E170", path);
    }
  };

  const checkInputs = (rawInputs: unknown, basePath: string): Map<string, InputDef> => {
    const defs = new Map<string, InputDef>();
    if (rawInputs === undefined) return defs;
    const inpPath = joinPointer(basePath, "machine", "inputs");
    if (!isPlainObject(rawInputs)) {
      err("E103", inpPath);
      return defs;
    }
    let strCount = 0;
    let strLim = false;
    for (const [k, v] of Object.entries(rawInputs)) {
      const ip = joinPointer(inpPath, k);
      if (!ID_REGEX.test(k)) err("E111", ip);
      if (!isPlainObject(v)) {
        err("E103", ip);
        continue;
      }
      const t = v.type;
      if (t === "bool") {
        if (v.default !== undefined && typeof v.default !== "boolean") err("E103", `${ip}/default`);
      } else if (t === "number") {
        optNum(v, ip, "default");
        optNum(v, ip, "min");
        optNum(v, ip, "max");
        optNum(v, ip, "smooth", undefined, 0);
      } else if (t === "string") {
        if (++strCount > MAX_STRING_INPUTS && !strLim) {
          strLim = true;
          err("E170", ip);
        }
        if (v.default !== undefined && typeof v.default !== "string") err("E103", `${ip}/default`);
        if (v.maxLength !== undefined) {
          const ml = v.maxLength;
          if (typeof ml !== "number" || !Number.isInteger(ml) || ml < 1) err("E103", `${ip}/maxLength`);
          else if (ml > MAX_STRING_LENGTH) err("E170", `${ip}/maxLength`);
        }
      } else if (t !== "trigger") {
        err("E103", `${ip}/type`);
        continue;
      }
      defs.set(k, v as unknown as InputDef);
    }
    return defs;
  };

  // Pass 1: Pre-index components and their inputs
  const rawComps: Record<string, Record<string, unknown>> = nullDict();
  const compInputs = new Map<string, Map<string, InputDef>>();
  if (raw.components !== undefined) {
    if (!isPlainObject(raw.components)) {
      err("E103", "/components");
    } else {
      for (const [cn, cv] of Object.entries(raw.components)) {
        const cp = joinPointer("/components", cn);
        if (!ID_REGEX.test(cn)) err("E111", cp);
        if (!isPlainObject(cv)) {
          err("E103", cp);
          continue;
        }
        rawComps[cn] = cv;
        compInputs.set(cn, checkInputs(isPlainObject(cv.machine) ? cv.machine.inputs : undefined, cp));
      }
    }
  }

  const checkScope = (scopeRaw: Record<string, unknown>, basePath: string, hasInputs: boolean): ScopeInfo => {
    const sp = (...segs: (string | number)[]) => joinPointer(basePath, ...segs);
    const nodeMap = new Map<string, Node>();
    const insts: InstRef[] = [];
    let nodes = 0;
    let nodeLim = false;
    let maxDepth = 0;
    // Bones (SPEC §22). The engine skips a skin or a constraint it cannot make sense of (a list that
    // is not a tree, an ik over three bones, an unknown target), so this parser checks only what the
    // engine relies on: shapes, number ranges and limits.
    const boneLength = new Map<string, number>();
    const runs = new Map<string, string[]>();
    const skins: { path: string; skin: Record<string, unknown>; segs: PathSeg[] | null }[] = [];
    const pt = (v: unknown, path: string): [number, number] | null => {
      if (Array.isArray(v) && v.length === 2) return num(v[0], path) && num(v[1], path) ? (v as [number, number]) : null;
      err("E103", path);
      return null;
    };
    /** Register a bone; its length must be positive (E201). */
    const bone = (id: string | null, from: [number, number] | null, to: [number, number] | null, path: string): void => {
      const len = from && to ? Math.sqrt((to[0] - from[0]) ** 2 + (to[1] - from[1]) ** 2) : 0;
      if (!(len > 0)) err("E201", path);
      else if (id) boneLength.set(id, len);
    };
    const children = (n: Record<string, unknown>, path: string, depth: number, parentTo: [number, number] | null): void => {
      if (n.children === undefined) return;
      if (!Array.isArray(n.children)) err("E103", `${path}/children`);
      else n.children.forEach((c, i) => checkNode(c, `${path}/children/${i}`, depth, parentTo));
    };
    const spring = (v: unknown, path: string): void => {
      if (!isPlainObject(v)) err("E103", path);
      else if ("smooth" in v) num(v.smooth, `${path}/smooth`, undefined, 0);
      else {
        num(v.stiffness, `${path}/stiffness`, undefined, 0);
        num(v.damping, `${path}/damping`, 0);
        optNum(v, path, "mass", undefined, 0);
      }
    };

    const checkNode = (n: unknown, path: string, depth: number, parentTo: [number, number] | null = null): void => {
      if (depth > maxDepth) maxDepth = depth;
      if (depth > MAX_TREE_DEPTH) {
        err("E170", path);
        return;
      }
      if (++nodes > MAX_NODES) {
        if (!nodeLim) {
          nodeLim = true;
          err("E170", path);
        }
        return;
      }
      if (!isPlainObject(n)) {
        err("E103", path);
        return;
      }
      let id: string | null = null;
      if (typeof n.id !== "string" || !ID_REGEX.test(n.id)) err("E111", `${path}/id`);
      else if (nodeMap.has(n.id)) err("E110", `${path}/id`);
      else {
        id = n.id;
        nodeMap.set(n.id, n as unknown as Node);
      }

      for (const k of TRANSFORM_NUM_KEYS) optNum(n, path, k);

      const t = n.type;
      if (n.skin !== undefined && t !== "path") err("E202", `${path}/skin`);
      if (t === "group") {
        if (!Array.isArray(n.children)) err("E103", `${path}/children`);
        else children(n, path, depth + 1, null);
      } else if (t === "bone") {
        const to = pt(n.to, `${path}/to`);
        bone(id, n.from === undefined ? parentTo : pt(n.from, `${path}/from`), to, path);
        children(n, path, depth + 1, to ?? [0, 0]);
      } else if (t === "bones") {
        const pts = Array.isArray(n.points) ? n.points.map((v, i) => pt(v, `${path}/points/${i}`)) : [];
        const count = pts.length - 1;
        if (count < 1 || pts.includes(null)) {
          err("E103", `${path}/points`);
          return;
        }
        // A run of `count` bones is that many levels of the tree and that many nodes.
        if (depth + count - 1 > MAX_TREE_DEPTH) {
          err("E170", path);
          return;
        }
        if (depth + count - 1 > maxDepth) maxDepth = depth + count - 1;
        nodes += count - 1;
        const ids = id ? runBoneIds(id, pts.length) : [];
        if (id) runs.set(id, ids);
        ids.forEach((b, i) => {
          if (nodeMap.has(b)) err("E110", `${path}/id`);
          else nodeMap.set(b, { type: "bone", id: b, from: pts[i], to: pts[i + 1] } as BoneNode);
          bone(b, pts[i], pts[i + 1], `${path}/points/${i + 1}`);
        });
        children(n, path, depth + count, pts[count]);
      } else if (t === "path") {
        let segs: PathSeg[] | null = null;
        if (typeof n.d !== "string") err("E103", `${path}/d`);
        else {
          checkSegs(n.d, `${path}/d`);
          const pr = parsePath(n.d);
          if (pr.ok) segs = pr.segs;
        }
        if (n.skin !== undefined) {
          if (!isPlainObject(n.skin)) err("E103", `${path}/skin`);
          else skins.push({ path: `${path}/skin`, skin: n.skin, segs });
        }
      } else if (t === "ellipse") {
        optNum(n, path, "cx");
        optNum(n, path, "cy");
        num(n.rx, `${path}/rx`, 0);
        num(n.ry, `${path}/ry`, 0);
      } else if (t === "rect") {
        optNum(n, path, "cx");
        optNum(n, path, "cy");
        num(n.width, `${path}/width`, 0);
        num(n.height, `${path}/height`, 0);
        optNum(n, path, "radius", 0);
      } else if (t === "text") {
        if (typeof n.text !== "string") err("E103", `${path}/text`);
        else {
          const tp = parseTextTemplate(n.text);
          if (!tp.ok) err("E150", `${path}/text`, `${tp.offset}`);
        }
        if (typeof n.font !== "string" || !fontNames.has(n.font)) err("E180", `${path}/font`);
        num(n.size, `${path}/size`, undefined, 0);
        optNum(n, path, "letterSpacing");
        optNum(n, path, "lineHeight", undefined, 0);
        optNum(n, path, "maxWidth", undefined, 0);
      } else if (t === "emitter") {
        range(n.life, `${path}/life`, 0);
        optNum(n, path, "rate", 0);
        optNum(n, path, "max", 0);
        if (isPlainObject(n.particle) && n.particle.type === "path" && typeof n.particle.d === "string") {
          checkSegs(n.particle.d, `${path}/particle/d`);
        }
      } else if (t === "instance") {
        if (typeof n.of !== "string" || !n.of) err("E103", `${path}/of`);
        else if (!compInputs.has(n.of)) err("E190", `${path}/of`);
        else {
          insts.push({ of: n.of, path, depth });
          const targetDefs = compInputs.get(n.of)!;
          if (n.inputs !== undefined) {
            const ip = `${path}/inputs`;
            if (!isPlainObject(n.inputs)) err("E103", ip);
            else {
              for (const [ik, iv] of Object.entries(n.inputs)) {
                const kp = joinPointer(ip, ik);
                const def = targetDefs.get(ik);
                if (!def) {
                  err("E192", kp);
                  continue;
                }
                if (def.type === "string") {
                  if (typeof iv !== "string") err("E192", kp);
                  else {
                    const tp = parseTextTemplate(iv);
                    if (!tp.ok) err("E150", kp, `${tp.offset}`);
                  }
                } else if (typeof iv === "string") {
                  checkExpr(iv, kp);
                } else if (def.type === "number" && typeof iv === "number") {
                  num(iv, kp);
                } else if (!(def.type === "bool" && typeof iv === "boolean")) {
                  err("E192", kp);
                }
              }
            }
          }
        }
      } else {
        err("E103", `${path}/type`);
      }
    };

    if (!Array.isArray(scopeRaw.nodes)) err("E103", sp("nodes"));
    else scopeRaw.nodes.forEach((n, i) => checkNode(n, sp("nodes", i), 1));

    // Skins (SPEC §22.2): at most 32 bones, and the subdivided path within the segment limits.
    for (const { path, skin, segs } of skins) {
      optNum(skin, path, "falloff", undefined, 0);
      optNum(skin, path, "detail", 1);
      const listed = skin.bones;
      if (!Array.isArray(listed) || listed.length === 0 || listed.some((b) => typeof b !== "string")) {
        err("E202", `${path}/bones`);
        continue;
      }
      const ids = (listed as string[]).flatMap((b) => runs.get(b) ?? [b]);
      if (ids.length > MAX_SKIN_BONES) {
        err("E170", `${path}/bones`);
        continue;
      }
      const w = skin.weights;
      if (w !== undefined && !(Array.isArray(w) && w.every((row) => Array.isArray(row) && row.every((x) => typeof x === "number" && Number.isFinite(x))))) {
        err("E203", `${path}/weights`);
      }
      // What the engine will subdivide: only when every listed id is a bone.
      const lengths = ids.map((b) => boneLength.get(b) ?? 0);
      if (!segs || lengths.includes(0)) continue;
      const falloff = typeof skin.falloff === "number" && skin.falloff > 0 ? skin.falloff : defaultFalloff(lengths);
      const detail = typeof skin.detail === "number" && skin.detail >= 1 ? skin.detail : defaultDetail(falloff);
      const refined = subdividedSegmentCount(segs, planSubdivision(segs, detail));
      totalSegs += Math.max(0, refined - segs.length);
      if (refined > MAX_PATH_SEGS_PER_SHAPE || (totalSegs > MAX_TOTAL_PATH_SEGS && !totalSegsReported)) {
        if (totalSegs > MAX_TOTAL_PATH_SEGS) totalSegsReported = true;
        err("E170", path);
      }
    }

    if (isPlainObject(scopeRaw.poses)) {
      for (const [pn, pose] of Object.entries(scopeRaw.poses)) {
        if (!isPlainObject(pose)) continue;
        for (const pp of Object.keys(pose)) {
          if (pp !== "$extends" && pp.includes("/")) err("E193", sp("poses", pn, pp));
        }
      }
    }

    if (isPlainObject(scopeRaw.clips)) {
      for (const [cn, c] of Object.entries(scopeRaw.clips)) {
        const cp = sp("clips", cn);
        if (!isPlainObject(c) || !num(c.duration, joinPointer(cp, "duration"), undefined, 0)) continue;
        if (isPlainObject(c.tracks)) {
          for (const [pp, tv] of Object.entries(c.tracks)) {
            const tp = joinPointer(cp, "tracks", pp);
            const kind = checkPropRef(nodeMap, pp, tp, false);
            if (!kind) continue;
            if (Array.isArray(tv)) {
              if (tv.length > MAX_KEYFRAMES_PER_TRACK) {
                err("E170", tp);
                continue;
              }
              let prev = -Infinity;
              tv.forEach((kf, i) => {
                if (!isPlainObject(kf) || !num(kf.t, `${tp}/${i}/t`)) return;
                const kt = kf.t as number;
                if (kt < 0 || kt > (c.duration as number) || kt < prev) err("E131", `${tp}/${i}`);
                prev = kt;
                if (kind === "path" && typeof kf.v === "string") checkSegs(kf.v, `${tp}/${i}/v`);
                if (kf.ease !== undefined && !resolveEaseOrNull(kf.ease)) err("E132", `${tp}/${i}/ease`);
              });
            }
          }
        }
        if (isPlainObject(c.osc)) {
          for (const pp of Object.keys(c.osc)) {
            if (pp.includes("/")) err("E193", joinPointer(cp, "osc", pp));
          }
        }
      }
    }

    if (isPlainObject(scopeRaw.machine)) {
      if (!hasInputs) checkInputs(scopeRaw.machine.inputs, basePath);
      if (Array.isArray(scopeRaw.machine.layers)) {
        const layers = scopeRaw.machine.layers;
        if (layers.length > MAX_LAYERS) err("E170", sp("machine", "layers"));
        for (let i = 0; i < Math.min(layers.length, MAX_LAYERS); i++) {
          const l = layers[i];
          if (!isPlainObject(l)) continue;
          if (isPlainObject(l.states) && Object.keys(l.states).length > MAX_STATES_PER_LAYER) {
            err("E170", sp("machine", "layers", i, "states"));
          }
          if (Array.isArray(l.transitions) && l.transitions.length > MAX_TRANSITIONS_PER_LAYER) {
            err("E170", sp("machine", "layers", i, "transitions"));
          }
        }
      }
      if (Array.isArray(scopeRaw.machine.listeners)) {
        scopeRaw.machine.listeners.forEach((ls, i) => {
          if (isPlainObject(ls) && typeof ls.target === "string" && ls.target.includes("/")) {
            err("E193", sp("machine", "listeners", i, "target"));
          }
        });
      }
    }

    if (Array.isArray(scopeRaw.bindings)) {
      scopeRaw.bindings.forEach((b, i) => {
        const bp = sp("bindings", i);
        if (!isPlainObject(b)) {
          err("E103", bp);
          return;
        }
        if (typeof b.target === "string") checkPropRef(nodeMap, b.target, `${bp}/target`, true);
        checkExpr(b.expr, `${bp}/expr`);
        checkExpr(b.weight, `${bp}/weight`);
      });
    }

    // Constraints (SPEC §22.3): at most 256, each a known type with numbers where the engine expects them.
    const constraints = scopeRaw.constraints;
    if (constraints !== undefined) {
      const csp = sp("constraints");
      if (!Array.isArray(constraints)) err("E103", csp);
      else if (constraints.length > MAX_CONSTRAINTS) err("E170", csp);
      else {
        constraints.forEach((c, i) => {
          const cp = `${csp}/${i}`;
          if (!isPlainObject(c) || !Array.isArray(c.bones) || c.bones.some((b) => typeof b !== "string")) {
            err("E103", cp);
            return;
          }
          if (typeof c.mix === "string") checkExpr(c.mix, `${cp}/mix`);
          else optNum(c, cp, "mix");
          if (c.type === "ik") {
            if (isPlainObject(c.target) && typeof c.target.x === "string" && typeof c.target.y === "string") {
              checkExpr(c.target.x, `${cp}/target/x`);
              checkExpr(c.target.y, `${cp}/target/y`);
            } else if (typeof c.target !== "string") {
              err("E206", `${cp}/target`);
            }
            optNum(c, cp, "soften", 0);
            if (c.spring !== undefined) spring(c.spring, `${cp}/spring`);
          } else if (c.type === "follow") {
            optNum(c, cp, "gain");
            spring(c.spring, `${cp}/spring`);
          } else if (c.type === "wave") {
            if (Array.isArray(c.amp)) pt(c.amp, `${cp}/amp`);
            else num(c.amp, `${cp}/amp`);
            num(c.freq, `${cp}/freq`, 0);
            optNum(c, cp, "spread");
            optNum(c, cp, "phase");
          } else {
            err("E103", `${cp}/type`);
          }
        });
      }
    }

    return { nodes, nodeLim, depth: maxDepth, insts };
  };

  // Pass 2: Validate components then root
  const compInfo = new Map<string, ScopeInfo>();
  for (const [cn, cr] of Object.entries(rawComps)) {
    compInfo.set(cn, checkScope(cr, joinPointer("/components", cn), true));
  }
  const rootInfo = checkScope(raw, "", false);

  // Pass 3: Cycles, depth <= 4 (E191), and memoized DAG expansion limits (E170)
  if (compInfo.size > 0) {
    const color = new Map<string, 0 | 1 | 2>();
    const subDepth = new Map<string, number>();
    let hasCycle = false;

    const dfs = (cn: string): number => {
      if (color.get(cn) === 2) return subDepth.get(cn) ?? 1;
      color.set(cn, 1);
      let best = 1;
      for (const inst of compInfo.get(cn)?.insts ?? []) {
        if (!compInfo.has(inst.of)) continue;
        if (color.get(inst.of) === 1) {
          hasCycle = true;
          err("E191", inst.path);
        } else {
          best = Math.max(best, 1 + dfs(inst.of));
        }
      }
      color.set(cn, 2);
      subDepth.set(cn, best);
      return best;
    };

    for (const cn of compInfo.keys()) {
      if (!color.get(cn)) dfs(cn);
    }

    if (!hasCycle) {
      let depthErr = false;
      for (const inst of rootInfo.insts) {
        if ((subDepth.get(inst.of) ?? 1) > MAX_COMPONENT_DEPTH) {
          depthErr = true;
          err("E191", inst.path);
        }
      }
      if (!depthErr) {
        for (const [cn, d] of subDepth) {
          if (d > MAX_COMPONENT_DEPTH) err("E191", joinPointer("/components", cn));
        }
      }

      const expCache = new Map<string, [number, number, number]>();
      const sumInsts = (info: ScopeInfo, baseInst: number): [number, number, number] => {
        let ic = baseInst;
        let nc = info.nodes;
        let td = info.depth;
        for (const inst of info.insts) {
          const [ci, cn2, cd] = expand(inst.of);
          ic = Math.min(MAX_COMPONENT_INSTANCES + 1, ic + ci);
          nc = Math.min(MAX_NODES + 1, nc + cn2);
          td = Math.min(MAX_TREE_DEPTH + 1, Math.max(td, inst.depth + cd));
        }
        return [ic, nc, td];
      };
      const expand = (cn: string): [number, number, number] => {
        const hit = expCache.get(cn);
        if (hit) return hit;
        const info = compInfo.get(cn);
        const res = info ? sumInsts(info, 1) : ([1, 0, 0] as [number, number, number]);
        expCache.set(cn, res);
        return res;
      };
      const [totalInst, totalNodes, totalDepth] = sumInsts(rootInfo, 0);
      if (totalInst > MAX_COMPONENT_INSTANCES || (totalNodes > MAX_NODES && !rootInfo.nodeLim) || totalDepth > MAX_TREE_DEPTH) {
        err("E170", "/nodes");
      }
    }
  }

  return diagnostics.length > 0 ? { diagnostics } : { doc: raw as unknown as WispDoc, diagnostics };
}
