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
    // Bones (SPEC §22): pivot, tip and parent bone; runs; skins to resolve once every node is known.
    const bones = new Map<string, { from: [number, number]; to: [number, number]; parent: string | null }>();
    const runs = new Map<string, string[]>();
    const parentOf = new Map<string, string | null>();
    const skins: { path: string; skin: Record<string, unknown>; segs: PathSeg[] | null }[] = [];
    const pt = (v: unknown, path: string): [number, number] | null => {
      if (!Array.isArray(v) || v.length !== 2 || !num(v[0], path) || !num(v[1], path)) {
        if (!Array.isArray(v) || v.length !== 2) err("E103", path);
        return null;
      }
      return [v[0] as number, v[1] as number];
    };
    const boneList = (v: unknown, path: string, code: string): string[] | null => {
      if (!Array.isArray(v) || v.length === 0) { err(code, path); return null; }
      const out: string[] = [];
      for (let i = 0; i < v.length; i++) {
        const id = v[i];
        const run = typeof id === "string" ? runs.get(id) : undefined;
        if (run) out.push(...run);
        else if (typeof id === "string" && bones.has(id)) out.push(id);
        else { err(typeof id === "string" && id.includes("/") ? "E193" : "E200", `${path}/${i}`); return null; }
      }
      return out;
    };

    const checkNode = (n: unknown, path: string, depth: number, parentId: string | null = null, parentTo: [number, number] | null = null): void => {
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
        parentOf.set(n.id, parentId);
      }

      for (const k of TRANSFORM_NUM_KEYS) optNum(n, path, k);

      const t = n.type;
      if (n.skin !== undefined && t !== "path") err("E202", `${path}/skin`);
      if (t === "group") {
        if (!Array.isArray(n.children)) err("E103", `${path}/children`);
        else n.children.forEach((c, i) => checkNode(c, `${path}/children/${i}`, depth + 1, id));
      } else if (t === "bone") {
        let from: [number, number] | null = null;
        if (n.from !== undefined) from = pt(n.from, `${path}/from`);
        else if (parentTo) from = parentTo;
        else err("E201", path);
        let to = pt(n.to, `${path}/to`);
        if (from && to && from[0] === to[0] && from[1] === to[1]) {
          err("E201", `${path}/to`);
          to = null;
        }
        if (id && from && to) bones.set(id, { from, to, parent: parentTo ? parentId : null });
        if (n.children !== undefined) {
          if (!Array.isArray(n.children)) err("E103", `${path}/children`);
          else n.children.forEach((c, i) => checkNode(c, `${path}/children/${i}`, depth + 1, id, to ?? [0, 0]));
        }
      } else if (t === "bones") {
        const pts: [number, number][] = [];
        let ok = Array.isArray(n.points) && n.points.length >= 2;
        if (!ok) err("E103", `${path}/points`);
        else {
          (n.points as unknown[]).forEach((v, i) => {
            const p = pt(v, `${path}/points/${i}`);
            const prev = pts[pts.length - 1];
            if (!p) ok = false;
            else {
              if (prev && prev[0] === p[0] && prev[1] === p[1]) { ok = false; err("E201", `${path}/points/${i}`); }
              pts.push(p);
            }
          });
        }
        const levels = ok ? pts.length - 1 : 1;
        if (depth + levels - 1 > MAX_TREE_DEPTH) { err("E170", path); return; }
        if (depth + levels - 1 > maxDepth) maxDepth = depth + levels - 1;
        let lastId: string | null = null;
        let lastTo: [number, number] = [0, 0];
        if (id && ok) {
          const ids = runBoneIds(id, pts.length);
          nodes += ids.length - 1;
          if (ids.some((b) => nodeMap.has(b))) err("E110", `${path}/id`);
          else {
            runs.set(id, ids);
            ids.forEach((b, i) => {
              nodeMap.set(b, { type: "bone", id: b, from: pts[i], to: pts[i + 1] } as BoneNode);
              bones.set(b, { from: pts[i], to: pts[i + 1], parent: i > 0 ? ids[i - 1] : parentTo ? parentId : null });
              parentOf.set(b, i > 0 ? ids[i - 1] : parentId);
            });
            lastId = ids[ids.length - 1];
            lastTo = pts[pts.length - 1];
          }
        }
        if (n.children !== undefined) {
          if (!Array.isArray(n.children)) err("E103", `${path}/children`);
          else n.children.forEach((c, i) => checkNode(c, `${path}/children/${i}`, depth + levels, lastId, lastTo));
        }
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

    // Skins (SPEC §22.2): the bones exist and form one tree under the first; the subdivided path stays within limits.
    for (const { path, skin, segs } of skins) {
      if (skin.falloff !== undefined) num(skin.falloff, `${path}/falloff`, undefined, 0);
      if (skin.detail !== undefined) num(skin.detail, `${path}/detail`, 1);
      const list = boneList(skin.bones, `${path}/bones`, "E202");
      if (!list) continue;
      if (list.length > MAX_SKIN_BONES) { err("E170", `${path}/bones`); continue; }
      const seen = new Set<string>();
      let ok = true;
      let shortest = Infinity;
      for (let k = 0; k < list.length && ok; k++) {
        const b = bones.get(list[k])!;
        if (seen.has(list[k]) || (k > 0 && (b.parent === null || !seen.has(b.parent)))) ok = false;
        seen.add(list[k]);
        const len = Math.sqrt((b.to[0] - b.from[0]) ** 2 + (b.to[1] - b.from[1]) ** 2);
        if (len < shortest) shortest = len;
      }
      if (!ok) { err("E202", `${path}/bones`); continue; }
      if (!segs) continue;
      const falloff = typeof skin.falloff === "number" && skin.falloff > 0 ? skin.falloff : defaultFalloff([shortest]);
      const detail = typeof skin.detail === "number" && skin.detail >= 1 ? skin.detail : defaultDetail(falloff);
      const refined = subdividedSegmentCount(segs, planSubdivision(segs, detail));
      if (refined > MAX_PATH_SEGS_PER_SHAPE) { err("E170", path); continue; }
      totalSegs += refined - segs.length;
      if (totalSegs > MAX_TOTAL_PATH_SEGS && !totalSegsReported) {
        totalSegsReported = true;
        err("E170", path);
      }
      if (skin.weights !== undefined) {
        const rows = skin.weights;
        let good = Array.isArray(rows);
        if (good) {
          for (const row of rows as unknown[]) {
            if (!Array.isArray(row) || row.length !== list.length) { good = false; break; }
            let sum = 0;
            for (const w of row) {
              if (typeof w !== "number" || !Number.isFinite(w) || w < 0) good = false;
              else sum += w;
            }
            if (Math.abs(sum - 1) > 1e-6) good = false;
            if (!good) break;
          }
        }
        if (!good) err("E203", `${path}/weights`);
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

    // Constraints (SPEC §22.3)
    if (scopeRaw.constraints !== undefined) {
      const csp = sp("constraints");
      if (!Array.isArray(scopeRaw.constraints)) err("E103", csp);
      else if (scopeRaw.constraints.length > MAX_CONSTRAINTS) err("E170", csp);
      else {
        const ikBones = new Set<string>();
        scopeRaw.constraints.forEach((c, i) => {
          const cp = `${csp}/${i}`;
          if (!isPlainObject(c)) { err("E103", cp); return; }
          const t = c.type;
          if (t !== "ik" && t !== "follow" && t !== "wave") { err("E103", `${cp}/type`); return; }
          const list = boneList(c.bones, `${cp}/bones`, t === "ik" ? "E205" : "E103");
          if (typeof c.mix === "string") checkExpr(c.mix, `${cp}/mix`);
          else if (c.mix !== undefined) num(c.mix, `${cp}/mix`);
          const isRun = (l: string[]): boolean => l.every((b, k) => k === 0 || bones.get(b)?.parent === l[k - 1]);
          if (t === "ik") {
            if (list) {
              if (list.length > 2 || !isRun(list) || list.some((b) => ikBones.has(b))) err("E205", `${cp}/bones`);
              else list.forEach((b) => ikBones.add(b));
            }
            const tp = `${cp}/target`;
            if (typeof c.target === "string") {
              if (c.target.includes("/")) err("E193", tp);
              else if (!nodeMap.has(c.target) || runs.has(c.target)) err("E112", tp);
              else if (list && list.length > 0) {
                let inside = list.includes(c.target);
                for (let cur: string | null | undefined = c.target, g = 0; cur && !inside && g < 4096; g++) {
                  cur = parentOf.get(cur);
                  if (cur === list[0]) inside = true;
                }
                if (inside) err("E206", tp);
              }
            } else if (isPlainObject(c.target) && typeof c.target.x === "string" && typeof c.target.y === "string") {
              checkExpr(c.target.x, `${tp}/x`);
              checkExpr(c.target.y, `${tp}/y`);
            } else {
              err("E206", tp);
            }
            if (c.bend !== undefined && c.bend !== 1 && c.bend !== -1) err("E103", `${cp}/bend`);
            optNum(c, cp, "soften", 0);
          } else {
            if (list && !isRun(list)) err("E207", `${cp}/bones`);
            if (t === "follow") {
              if (!isPlainObject(c.spring)) err("E103", `${cp}/spring`);
              optNum(c, cp, "gain");
            } else {
              if (Array.isArray(c.amp)) pt(c.amp, `${cp}/amp`);
              else num(c.amp, `${cp}/amp`);
              num(c.freq, `${cp}/freq`, 0);
              optNum(c, cp, "spread");
              optNum(c, cp, "phase");
            }
          }
          if (isPlainObject(c.spring)) {
            if ("smooth" in c.spring) num(c.spring.smooth, `${cp}/spring/smooth`, undefined, 0);
            else {
              num(c.spring.stiffness, `${cp}/spring/stiffness`, undefined, 0);
              num(c.spring.damping, `${cp}/spring/damping`, 0);
              if (c.spring.mass !== undefined) num(c.spring.mass, `${cp}/spring/mass`, undefined, 0);
            }
          } else if (c.spring !== undefined) {
            err("E103", `${cp}/spring`);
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
