import type { Diagnostic, InputDef, Node, ParseResult, WispDoc } from "./types.ts";
import { parseColor } from "./color.ts";
import { parseEase } from "./ease.ts";
import { parseExpr } from "./expr.ts";
import { parseTextTemplate, parseTrueTypeBase64 } from "./font.ts";
import { parsePath } from "./path.ts";
import { getPropKind, parsePropPath } from "./props.ts";
import { ID_REGEX, isPlainObject, joinPointer } from "./util.ts";
import {
  MAX_COMPONENT_DEPTH,
  MAX_COMPONENT_INSTANCES,
  MAX_DOC_BYTES,
  MAX_KEYFRAMES_PER_TRACK,
  MAX_LAYERS,
  MAX_NODES,
  MAX_NUMBER_MAGNITUDE,
  MAX_PATH_SEGS_PER_SHAPE,
  MAX_STATES_PER_LAYER,
  MAX_STRING_INPUTS,
  MAX_STRING_LENGTH,
  MAX_TOTAL_PATH_SEGS,
  MAX_TRANSITIONS_PER_LAYER,
  MAX_TREE_DEPTH,
  nullDict,
  utf8ByteLength,
} from "./limits.ts";

interface RuntimeInstanceRef {
  of: string;
  path: string;
  depthInScope: number;
}

interface RuntimeScopeSummary {
  nodeCount: number;
  nodeLimitReported: boolean;
  maxTreeDepth: number;
  instances: RuntimeInstanceRef[];
}

/**
 * Slim runtime parser/validator for browser player bundles (SPEC 0.2.4).
 * Keeps error codes, JSON-pointer paths, and SPEC §17/§20/§21 safety limits
 * while omitting authoring-only prose hints and fuzzy-match tables.
 */
export function parseRuntime(input: string | unknown): ParseResult {
  const diagnostics: Diagnostic[] = [];
  const err = (code: string, path: string, message: string): void => {
    diagnostics.push({ severity: "error", code, path, message });
  };
  const checkBoundedNum = (v: unknown, path: string, opts?: { min?: number; gt?: number }): boolean => {
    if (typeof v !== "number" || !Number.isFinite(v) || Math.abs(v) > MAX_NUMBER_MAGNITUDE) {
      err("E103", path, "Invalid number");
      return false;
    }
    if (opts?.min !== undefined && v < opts.min) {
      err("E103", path, `Must be >= ${opts.min}`);
      return false;
    }
    if (opts?.gt !== undefined && v <= opts.gt) {
      err("E103", path, `Must be > ${opts.gt}`);
      return false;
    }
    return true;
  };
  const checkRange = (v: unknown, path: string, gt?: number): void => {
    if (typeof v === "number") {
      checkBoundedNum(v, path, gt !== undefined ? { gt } : undefined);
      return;
    }
    if (Array.isArray(v) && v.length === 2) {
      const a = checkBoundedNum(v[0], path, gt !== undefined ? { gt } : undefined);
      const b = checkBoundedNum(v[1], path, gt !== undefined ? { gt } : undefined);
      if (a && b && (v[0] as number) > (v[1] as number)) err("E103", path, "Inverted range");
      return;
    }
    err("E103", path, "Invalid range");
  };

  let raw: unknown = input;
  if (typeof input === "string") {
    const bytes = input.length * 3 <= MAX_DOC_BYTES ? input.length : utf8ByteLength(input);
    if (bytes > MAX_DOC_BYTES) {
      err("E170", "", `Document size ${bytes} > ${MAX_DOC_BYTES}`);
      return { diagnostics };
    }
    try {
      raw = JSON.parse(input);
    } catch {
      err("E100", "", "Invalid JSON");
      return { diagnostics };
    }
  }
  if (!isPlainObject(raw)) {
    err("E100", "", "Root must be object");
    return { diagnostics };
  }
  if (raw.wisp !== "0.1") err("E101", "/wisp", "Expected wisp 0.1");
  if (typeof raw.name !== "string" || !raw.name) err("E103", "/name", "Invalid name");

  let palette: Record<string, string> | undefined;
  if (isPlainObject(raw.palette)) {
    palette = nullDict<string>();
    for (const [k, v] of Object.entries(raw.palette)) {
      if (typeof v === "string") palette[k] = v;
    }
    for (const [k, v] of Object.entries(raw.palette)) {
      if (typeof v !== "string") {
        err("E103", joinPointer("/palette", k), "Expected color string");
        continue;
      }
      const r = parseColor(v, palette);
      if (!r.ok) err(r.code, joinPointer("/palette", k), r.code);
    }
  }

  if (!isPlainObject(raw.artboard)) {
    err("E103", "/artboard", "Invalid artboard");
  } else {
    checkBoundedNum(raw.artboard.width, "/artboard/width", { gt: 0 });
    checkBoundedNum(raw.artboard.height, "/artboard/height", { gt: 0 });
    if (typeof raw.artboard.background === "string") {
      const r = parseColor(raw.artboard.background, palette);
      if (!r.ok) err(r.code, "/artboard/background", r.code);
    }
  }

  const fontNames = new Set<string>();
  if (raw.fonts !== undefined) {
    if (!isPlainObject(raw.fonts)) {
      err("E103", "/fonts", "Invalid fonts");
    } else {
      for (const [fn, fv] of Object.entries(raw.fonts)) {
        fontNames.add(fn);
        if (!isPlainObject(fv) || typeof fv.data !== "string" || !parseTrueTypeBase64(fv.data).ok) {
          err("E181", joinPointer("/fonts", fn, "data"), "Invalid font");
        }
      }
    }
  }

  let totalSegs = 0;
  let totalSegsReported = false;
  const checkSegBudget = (count: number, path: string): void => {
    if (count > MAX_PATH_SEGS_PER_SHAPE) err("E170", path, `Path segments ${count} > ${MAX_PATH_SEGS_PER_SHAPE}`);
    totalSegs += count;
    if (totalSegs > MAX_TOTAL_PATH_SEGS && !totalSegsReported) {
      totalSegsReported = true;
      err("E170", path, `Total path segments ${totalSegs} > ${MAX_TOTAL_PATH_SEGS}`);
    }
  };

  const checkInputsBlock = (rawInputs: unknown, basePath: string): Map<string, InputDef> => {
    const defs = new Map<string, InputDef>();
    if (rawInputs === undefined) return defs;
    const inpPath = joinPointer(basePath, "machine", "inputs");
    if (!isPlainObject(rawInputs)) {
      err("E103", inpPath, "Invalid inputs");
      return defs;
    }
    let stringCount = 0;
    let stringLimitReported = false;
    for (const [inName, inVal] of Object.entries(rawInputs)) {
      const ip = joinPointer(inpPath, inName);
      if (!ID_REGEX.test(inName)) {
        err("E111", ip, "Invalid input id");
      }
      if (!isPlainObject(inVal)) {
        err("E103", ip, "Invalid input");
        continue;
      }
      const t = inVal.type;
      if (t === "bool") {
        if (inVal.default !== undefined && typeof inVal.default !== "boolean") {
          err("E103", joinPointer(ip, "default"), "Invalid bool default");
        }
        defs.set(inName, inVal as unknown as InputDef);
      } else if (t === "number") {
        if (inVal.default !== undefined) checkBoundedNum(inVal.default, joinPointer(ip, "default"));
        if (inVal.min !== undefined) checkBoundedNum(inVal.min, joinPointer(ip, "min"));
        if (inVal.max !== undefined) checkBoundedNum(inVal.max, joinPointer(ip, "max"));
        if (inVal.smooth !== undefined) checkBoundedNum(inVal.smooth, joinPointer(ip, "smooth"), { gt: 0 });
        defs.set(inName, inVal as unknown as InputDef);
      } else if (t === "trigger") {
        defs.set(inName, inVal as unknown as InputDef);
      } else if (t === "string") {
        stringCount++;
        if (stringCount > MAX_STRING_INPUTS && !stringLimitReported) {
          stringLimitReported = true;
          err("E170", ip, `String inputs ${stringCount} > ${MAX_STRING_INPUTS}`);
        }
        if (inVal.default !== undefined && typeof inVal.default !== "string") {
          err("E103", joinPointer(ip, "default"), "Invalid string default");
        }
        if (inVal.maxLength !== undefined) {
          const ml = inVal.maxLength;
          if (typeof ml !== "number" || !Number.isInteger(ml) || ml < 1) {
            err("E103", joinPointer(ip, "maxLength"), "Invalid maxLength");
          } else if (ml > MAX_STRING_LENGTH) {
            err("E170", joinPointer(ip, "maxLength"), `maxLength ${ml} > ${MAX_STRING_LENGTH}`);
          }
        }
        defs.set(inName, inVal as unknown as InputDef);
      } else {
        err("E103", joinPointer(ip, "type"), "Invalid input type");
      }
    }
    return defs;
  };

  // Pass 1: Pre-index component definitions and their machine.inputs so instance mappings can validate against them.
  const rawComponents: Record<string, Record<string, unknown>> = nullDict();
  const compInputDefs = new Map<string, Map<string, InputDef>>();
  if (raw.components !== undefined) {
    if (!isPlainObject(raw.components)) {
      err("E103", "/components", "Invalid components");
    } else {
      for (const [compName, compVal] of Object.entries(raw.components)) {
        const cp = joinPointer("/components", compName);
        if (!ID_REGEX.test(compName)) {
          err("E111", cp, "Invalid component id");
        }
        if (!isPlainObject(compVal)) {
          err("E103", cp, "Invalid component");
          continue;
        }
        rawComponents[compName] = compVal;
        const m = isPlainObject(compVal.machine) ? compVal.machine : undefined;
        compInputDefs.set(compName, checkInputsBlock(m?.inputs, cp));
      }
    }
  }

  const checkScope = (
    scopeRaw: Record<string, unknown>,
    basePath: string,
    prevalidatedInputs?: Map<string, InputDef>,
  ): RuntimeScopeSummary => {
    const sp = (...segs: (string | number)[]) => joinPointer(basePath, ...segs);
    const nodeMap = new Map<string, Node>();
    const instances: RuntimeInstanceRef[] = [];
    let nodeCount = 0;
    let nodeLimitReported = false;
    let maxTreeDepth = 0;

    const checkNode = (n: unknown, path: string, depth: number): void => {
      if (depth > maxTreeDepth) maxTreeDepth = depth;
      if (depth > MAX_TREE_DEPTH) {
        err("E170", path, `Tree depth ${depth} > ${MAX_TREE_DEPTH}`);
        return;
      }
      nodeCount++;
      if (nodeCount > MAX_NODES) {
        if (!nodeLimitReported) {
          nodeLimitReported = true;
          err("E170", path, `Node count ${nodeCount} > ${MAX_NODES}`);
        }
        return;
      }
      if (!isPlainObject(n)) {
        err("E103", path, "Invalid node");
        return;
      }
      if (typeof n.id !== "string" || !ID_REGEX.test(n.id)) {
        err("E111", joinPointer(path, "id"), "Invalid id");
      } else if (nodeMap.has(n.id)) {
        err("E110", joinPointer(path, "id"), "Duplicate id");
      } else {
        nodeMap.set(n.id, n as unknown as Node);
      }
      if (n.x !== undefined) checkBoundedNum(n.x, joinPointer(path, "x"));
      if (n.y !== undefined) checkBoundedNum(n.y, joinPointer(path, "y"));
      if (n.rotation !== undefined) checkBoundedNum(n.rotation, joinPointer(path, "rotation"));
      if (n.skewX !== undefined) checkBoundedNum(n.skewX, joinPointer(path, "skewX"));
      if (n.scaleX !== undefined) checkBoundedNum(n.scaleX, joinPointer(path, "scaleX"));
      if (n.scaleY !== undefined) checkBoundedNum(n.scaleY, joinPointer(path, "scaleY"));
      if (n.opacity !== undefined) checkBoundedNum(n.opacity, joinPointer(path, "opacity"));

      if (n.type === "group") {
        if (!Array.isArray(n.children)) err("E103", joinPointer(path, "children"), "Invalid children");
        else n.children.forEach((c, i) => checkNode(c, joinPointer(path, "children", i), depth + 1));
      } else if (n.type === "path") {
        if (typeof n.d !== "string") err("E103", joinPointer(path, "d"), "Invalid d");
        else {
          const pr = parsePath(n.d);
          if (!pr.ok) err("E115", joinPointer(path, "d"), `Offset ${pr.offset}`);
          else checkSegBudget(pr.segs.length, joinPointer(path, "d"));
        }
      } else if (n.type === "ellipse") {
        if (n.cx !== undefined) checkBoundedNum(n.cx, joinPointer(path, "cx"));
        if (n.cy !== undefined) checkBoundedNum(n.cy, joinPointer(path, "cy"));
        checkBoundedNum(n.rx, joinPointer(path, "rx"), { min: 0 });
        checkBoundedNum(n.ry, joinPointer(path, "ry"), { min: 0 });
      } else if (n.type === "rect") {
        if (n.cx !== undefined) checkBoundedNum(n.cx, joinPointer(path, "cx"));
        if (n.cy !== undefined) checkBoundedNum(n.cy, joinPointer(path, "cy"));
        checkBoundedNum(n.width, joinPointer(path, "width"), { min: 0 });
        checkBoundedNum(n.height, joinPointer(path, "height"), { min: 0 });
        if (n.radius !== undefined) checkBoundedNum(n.radius, joinPointer(path, "radius"), { min: 0 });
      } else if (n.type === "text") {
        if (typeof n.text !== "string") err("E103", joinPointer(path, "text"), "Invalid text");
        else {
          const tp = parseTextTemplate(n.text);
          if (!tp.ok) err("E150", joinPointer(path, "text"), `Offset ${tp.offset}`);
        }
        if (typeof n.font !== "string" || !fontNames.has(n.font)) {
          err("E180", joinPointer(path, "font"), "Unknown font");
        }
        checkBoundedNum(n.size, joinPointer(path, "size"), { gt: 0 });
        if (n.letterSpacing !== undefined) checkBoundedNum(n.letterSpacing, joinPointer(path, "letterSpacing"));
        if (n.lineHeight !== undefined) checkBoundedNum(n.lineHeight, joinPointer(path, "lineHeight"), { gt: 0 });
      } else if (n.type === "emitter") {
        checkRange(n.life, joinPointer(path, "life"), 0);
        if (n.rate !== undefined) checkBoundedNum(n.rate, joinPointer(path, "rate"), { min: 0 });
        if (n.max !== undefined) checkBoundedNum(n.max, joinPointer(path, "max"), { min: 0 });
        if (isPlainObject(n.particle) && n.particle.type === "path" && typeof n.particle.d === "string") {
          const pr = parsePath(n.particle.d);
          if (!pr.ok) err("E115", joinPointer(path, "particle", "d"), `Offset ${pr.offset}`);
          else checkSegBudget(pr.segs.length, joinPointer(path, "particle", "d"));
        }
      } else if (n.type === "instance") {
        if (typeof n.of !== "string" || !n.of) {
          err("E103", joinPointer(path, "of"), "Invalid component ref");
        } else if (!compInputDefs.has(n.of)) {
          err("E190", joinPointer(path, "of"), "Unknown component");
        } else {
          instances.push({ of: n.of, path, depthInScope: depth });
          const targetDefs = compInputDefs.get(n.of)!;
          if (n.inputs !== undefined) {
            const ip = joinPointer(path, "inputs");
            if (!isPlainObject(n.inputs)) {
              err("E103", ip, "Invalid instance inputs");
            } else {
              for (const [inKey, inExpr] of Object.entries(n.inputs)) {
                const kp = joinPointer(ip, inKey);
                const def = targetDefs.get(inKey);
                if (!def) {
                  err("E192", kp, "Unknown component input");
                  continue;
                }
                if (def.type === "number") {
                  if (typeof inExpr === "number") checkBoundedNum(inExpr, kp);
                  else if (typeof inExpr === "string") {
                    const pr = parseExpr(inExpr);
                    if (!pr.ok) err("E150", kp, `Col ${pr.error.column}`);
                  } else err("E192", kp, "Expected number or expression");
                } else if (def.type === "bool") {
                  if (typeof inExpr === "boolean") {
                    // ok
                  } else if (typeof inExpr === "string") {
                    const pr = parseExpr(inExpr);
                    if (!pr.ok) err("E150", kp, `Col ${pr.error.column}`);
                  } else err("E192", kp, "Expected boolean or expression");
                } else if (def.type === "trigger") {
                  if (typeof inExpr === "string") {
                    const pr = parseExpr(inExpr);
                    if (!pr.ok) err("E150", kp, `Col ${pr.error.column}`);
                  } else err("E192", kp, "Expected trigger expression");
                } else if (def.type === "string") {
                  if (typeof inExpr === "string") {
                    const tp = parseTextTemplate(inExpr);
                    if (!tp.ok) err("E150", kp, `Offset ${tp.offset}`);
                  } else err("E192", kp, "Expected string template");
                }
              }
            }
          }
        }
      } else {
        err("E103", joinPointer(path, "type"), "Invalid type");
      }
    };

    if (!Array.isArray(scopeRaw.nodes)) err("E103", sp("nodes"), "Invalid nodes");
    else scopeRaw.nodes.forEach((n, i) => checkNode(n, sp("nodes", i), 1));

    if (isPlainObject(scopeRaw.poses)) {
      for (const [pn, pose] of Object.entries(scopeRaw.poses)) {
        if (!isPlainObject(pose)) continue;
        for (const pp of Object.keys(pose)) {
          if (pp !== "$extends" && pp.includes("/")) {
            err("E193", sp("poses", pn, pp), "Cannot target inside instance");
          }
        }
      }
    }

    if (isPlainObject(scopeRaw.clips)) {
      for (const [cn, c] of Object.entries(scopeRaw.clips)) {
        const cp = sp("clips", cn);
        if (!isPlainObject(c) || !checkBoundedNum(c.duration, joinPointer(cp, "duration"), { gt: 0 })) {
          continue;
        }
        if (isPlainObject(c.tracks)) {
          for (const [pp, tv] of Object.entries(c.tracks)) {
            const tp = joinPointer(cp, "tracks", pp);
            if (pp.includes("/")) {
              err("E193", tp, "Cannot target inside instance");
              continue;
            }
            const parsed = parsePropPath(pp);
            const node = parsed ? nodeMap.get(parsed.nodeId) : undefined;
            if (!parsed || !node) {
              err(parsed ? "E112" : "E120", tp, "Invalid target");
              continue;
            }
            const kind = getPropKind(node, parsed.prop);
            if (!kind) {
              err("E120", tp, "Invalid prop");
              continue;
            }
            if (Array.isArray(tv)) {
              if (tv.length > MAX_KEYFRAMES_PER_TRACK) {
                err("E170", tp, `Keyframes ${tv.length} > ${MAX_KEYFRAMES_PER_TRACK}`);
                continue;
              }
              let prev = -Infinity;
              tv.forEach((kf, i) => {
                if (!isPlainObject(kf) || !checkBoundedNum(kf.t, joinPointer(tp, i, "t"))) {
                  return;
                }
                const kt = kf.t as number;
                if (kt < 0 || kt > (c.duration as number) || kt < prev) {
                  err("E131", joinPointer(tp, i), "Key out of range");
                }
                prev = kt;
                if (kind === "path" && typeof kf.v === "string") {
                  const pr = parsePath(kf.v);
                  if (!pr.ok) err("E115", joinPointer(tp, i, "v"), `Offset ${pr.offset}`);
                  else checkSegBudget(pr.segs.length, joinPointer(tp, i, "v"));
                }
                if (kf.ease !== undefined && !parseEase(kf.ease).ok) {
                  err("E132", joinPointer(tp, i, "ease"), "Invalid ease");
                }
              });
            }
          }
        }
        if (isPlainObject(c.osc)) {
          for (const pp of Object.keys(c.osc)) {
            if (pp.includes("/")) err("E193", joinPointer(cp, "osc", pp), "Cannot target inside instance");
          }
        }
      }
    }

    if (isPlainObject(scopeRaw.machine)) {
      if (!prevalidatedInputs) {
        checkInputsBlock(scopeRaw.machine.inputs, basePath);
      }
      if (Array.isArray(scopeRaw.machine.layers)) {
        const layers = scopeRaw.machine.layers;
        if (layers.length > MAX_LAYERS) err("E170", sp("machine", "layers"), `Layers ${layers.length} > ${MAX_LAYERS}`);
        const layerLimit = Math.min(layers.length, MAX_LAYERS);
        for (let i = 0; i < layerLimit; i++) {
          const l = layers[i];
          if (!isPlainObject(l)) continue;
          if (isPlainObject(l.states)) {
            const stCount = Object.keys(l.states).length;
            if (stCount > MAX_STATES_PER_LAYER) {
              err("E170", sp("machine", "layers", i, "states"), `States ${stCount} > ${MAX_STATES_PER_LAYER}`);
            }
          }
          if (Array.isArray(l.transitions) && l.transitions.length > MAX_TRANSITIONS_PER_LAYER) {
            err(
              "E170",
              sp("machine", "layers", i, "transitions"),
              `Transitions ${l.transitions.length} > ${MAX_TRANSITIONS_PER_LAYER}`,
            );
          }
        }
      }
      if (Array.isArray(scopeRaw.machine.listeners)) {
        scopeRaw.machine.listeners.forEach((ls, i) => {
          if (!isPlainObject(ls)) return;
          if (typeof ls.target === "string" && ls.target.includes("/")) {
            err("E193", sp("machine", "listeners", i, "target"), "Cannot target inside instance");
          }
        });
      }
    }

    if (Array.isArray(scopeRaw.bindings)) {
      scopeRaw.bindings.forEach((b, i) => {
        const bp = sp("bindings", i);
        if (!isPlainObject(b)) {
          err("E103", bp, "Invalid binding");
          return;
        }
        if (typeof b.target === "string") {
          if (b.target.includes("/")) {
            err("E193", joinPointer(bp, "target"), "Cannot target inside instance");
          } else {
            const parsed = parsePropPath(b.target);
            const node = parsed ? nodeMap.get(parsed.nodeId) : undefined;
            const kind = node && parsed ? getPropKind(node, parsed.prop) : undefined;
            if (!parsed || !node) err(parsed ? "E112" : "E120", joinPointer(bp, "target"), "Invalid target");
            else if (kind !== "number") err("E160", joinPointer(bp, "target"), "Non-numeric binding");
          }
        }
        if (typeof b.expr === "string") {
          const pr = parseExpr(b.expr);
          if (!pr.ok) err("E150", joinPointer(bp, "expr"), `Col ${pr.error.column}`);
        }
        if (typeof b.weight === "string") {
          const pr = parseExpr(b.weight);
          if (!pr.ok) err("E150", joinPointer(bp, "weight"), `Col ${pr.error.column}`);
        }
      });
    }

    return { nodeCount, nodeLimitReported, maxTreeDepth, instances };
  };

  // Pass 2: validate each component scope, then root scope.
  const compSummaries = new Map<string, RuntimeScopeSummary>();
  for (const [compName, compRaw] of Object.entries(rawComponents)) {
    compSummaries.set(compName, checkScope(compRaw, joinPointer("/components", compName), compInputDefs.get(compName)));
  }
  const rootSummary = checkScope(raw, "");

  // Pass 3: component cycles, nesting depth (E191), and memoized DAG expansion limits (E170).
  if (compSummaries.size > 0) {
    const color = new Map<string, 0 | 1 | 2>();
    const maxSubDepth = new Map<string, number>();
    let hasCycle = false;

    const dfsComp = (compName: string): number => {
      const c = color.get(compName) ?? 0;
      if (c === 2) return maxSubDepth.get(compName) ?? 1;
      color.set(compName, 1);
      let best = 1;
      const summary = compSummaries.get(compName);
      if (summary) {
        for (const inst of summary.instances) {
          if (!compSummaries.has(inst.of)) continue;
          const childColor = color.get(inst.of) ?? 0;
          if (childColor === 1) {
            hasCycle = true;
            err("E191", inst.path, "Circular component nesting");
          } else {
            const sub = dfsComp(inst.of);
            if (1 + sub > best) best = 1 + sub;
          }
        }
      }
      color.set(compName, 2);
      maxSubDepth.set(compName, best);
      return best;
    };

    for (const compName of compSummaries.keys()) {
      if ((color.get(compName) ?? 0) === 0) dfsComp(compName);
    }

    if (!hasCycle) {
      let depthErrorReported = false;
      for (const inst of rootSummary.instances) {
        const depth = maxSubDepth.get(inst.of) ?? 1;
        if (depth > MAX_COMPONENT_DEPTH) {
          depthErrorReported = true;
          err("E191", inst.path, `Component depth ${depth} > ${MAX_COMPONENT_DEPTH}`);
        }
      }
      if (!depthErrorReported) {
        for (const [compName, depth] of maxSubDepth) {
          if (depth > MAX_COMPONENT_DEPTH) {
            err("E191", joinPointer("/components", compName), `Component depth ${depth} > ${MAX_COMPONENT_DEPTH}`);
          }
        }
      }

      const expandedCache = new Map<string, { instances: number; nodes: number; maxTreeDepth: number }>();
      const getExpanded = (compName: string): { instances: number; nodes: number; maxTreeDepth: number } => {
        const cached = expandedCache.get(compName);
        if (cached) return cached;
        const summary = compSummaries.get(compName);
        if (!summary) return { instances: 1, nodes: 0, maxTreeDepth: 0 };
        let instances = 1;
        let nodes = summary.nodeCount;
        let maxTreeDepth = summary.maxTreeDepth;
        for (const inst of summary.instances) {
          const child = getExpanded(inst.of);
          instances = Math.min(MAX_COMPONENT_INSTANCES + 1, instances + child.instances);
          nodes = Math.min(MAX_NODES + 1, nodes + child.nodes);
          maxTreeDepth = Math.min(MAX_TREE_DEPTH + 1, Math.max(maxTreeDepth, inst.depthInScope + child.maxTreeDepth));
        }
        const res = { instances, nodes, maxTreeDepth };
        expandedCache.set(compName, res);
        return res;
      };

      let totalInstances = 0;
      let totalNodes = rootSummary.nodeCount;
      let totalTreeDepth = rootSummary.maxTreeDepth;
      for (const inst of rootSummary.instances) {
        const exp = getExpanded(inst.of);
        totalInstances = Math.min(MAX_COMPONENT_INSTANCES + 1, totalInstances + exp.instances);
        totalNodes = Math.min(MAX_NODES + 1, totalNodes + exp.nodes);
        totalTreeDepth = Math.min(MAX_TREE_DEPTH + 1, Math.max(totalTreeDepth, inst.depthInScope + exp.maxTreeDepth));
      }

      if (totalInstances > MAX_COMPONENT_INSTANCES) {
        err("E170", "/nodes", `Expanded instances ${totalInstances} > ${MAX_COMPONENT_INSTANCES}`);
      }
      if (totalNodes > MAX_NODES && !rootSummary.nodeLimitReported) {
        err("E170", "/nodes", `Expanded nodes ${totalNodes} > ${MAX_NODES}`);
      }
      if (totalTreeDepth > MAX_TREE_DEPTH) {
        err("E170", "/nodes", `Expanded tree depth ${totalTreeDepth} > ${MAX_TREE_DEPTH}`);
      }
    }
  }

  if (diagnostics.length > 0) return { diagnostics };
  return { doc: raw as unknown as WispDoc, diagnostics };
}
