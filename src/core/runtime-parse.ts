import type { Diagnostic, Node, ParseResult, WispDoc } from "./types.ts";
import { parseColor } from "./color.ts";
import { parseEase } from "./ease.ts";
import { parseExpr } from "./expr.ts";
import { parseTextTemplate, parseTrueTypeBase64 } from "./font.ts";
import { parsePath } from "./path.ts";
import { getPropKind, parsePropPath } from "./props.ts";
import { ID_REGEX, isPlainObject, joinPointer } from "./util.ts";
import {
  MAX_DOC_BYTES,
  MAX_KEYFRAMES_PER_TRACK,
  MAX_LAYERS,
  MAX_NODES,
  MAX_NUMBER_MAGNITUDE,
  MAX_PATH_SEGS_PER_SHAPE,
  MAX_STATES_PER_LAYER,
  MAX_TOTAL_PATH_SEGS,
  MAX_TRANSITIONS_PER_LAYER,
  MAX_TREE_DEPTH,
  nullDict,
  utf8ByteLength,
} from "./limits.ts";

/**
 * Slim runtime parser/validator for browser player bundles.
 * Keeps error codes, JSON-pointer paths, and SPEC §17 safety limits while
 * omitting authoring-only prose hints and fuzzy-match tables.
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

  const nodeMap = new Map<string, Node>();
  let nodeCount = 0;
  let nodeLimitReported = false;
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

  const checkNode = (n: unknown, path: string, depth: number): void => {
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
      checkBoundedNum(n.rx, joinPointer(path, "rx"), { min: 0 });
      checkBoundedNum(n.ry, joinPointer(path, "ry"), { min: 0 });
    } else if (n.type === "rect") {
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
    } else {
      err("E103", joinPointer(path, "type"), "Invalid type");
    }
  };

  if (!Array.isArray(raw.nodes)) err("E103", "/nodes", "Invalid nodes");
  else raw.nodes.forEach((n, i) => checkNode(n, joinPointer("/nodes", i), 1));

  if (isPlainObject(raw.clips)) {
    for (const [cn, c] of Object.entries(raw.clips)) {
      const cp = joinPointer("/clips", cn);
      if (!isPlainObject(c) || !checkBoundedNum(c.duration, joinPointer(cp, "duration"), { gt: 0 })) {
        continue;
      }
      if (isPlainObject(c.tracks)) {
        for (const [pp, tv] of Object.entries(c.tracks)) {
          const tp = joinPointer(cp, "tracks", pp);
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
    }
  }

  if (isPlainObject(raw.machine)) {
    if (isPlainObject(raw.machine.inputs)) {
      for (const [inName, inVal] of Object.entries(raw.machine.inputs)) {
        if (!isPlainObject(inVal)) continue;
        if (inVal.type === "number" && inVal.smooth !== undefined) {
          checkBoundedNum(inVal.smooth, joinPointer("/machine/inputs", inName, "smooth"), { gt: 0 });
        }
      }
    }
  }
  if (isPlainObject(raw.machine) && Array.isArray(raw.machine.layers)) {
    const layers = raw.machine.layers;
    if (layers.length > MAX_LAYERS) err("E170", "/machine/layers", `Layers ${layers.length} > ${MAX_LAYERS}`);
    const layerLimit = Math.min(layers.length, MAX_LAYERS);
    for (let i = 0; i < layerLimit; i++) {
      const l = layers[i];
      if (!isPlainObject(l)) continue;
      if (isPlainObject(l.states)) {
        const stCount = Object.keys(l.states).length;
        if (stCount > MAX_STATES_PER_LAYER) {
          err("E170", joinPointer("/machine/layers", i, "states"), `States ${stCount} > ${MAX_STATES_PER_LAYER}`);
        }
      }
      if (Array.isArray(l.transitions) && l.transitions.length > MAX_TRANSITIONS_PER_LAYER) {
        err(
          "E170",
          joinPointer("/machine/layers", i, "transitions"),
          `Transitions ${l.transitions.length} > ${MAX_TRANSITIONS_PER_LAYER}`,
        );
      }
    }
  }

  if (Array.isArray(raw.bindings)) {
    raw.bindings.forEach((b, i) => {
      const bp = joinPointer("/bindings", i);
      if (!isPlainObject(b)) {
        err("E103", bp, "Invalid binding");
        return;
      }
      if (typeof b.target === "string") {
        const parsed = parsePropPath(b.target);
        const node = parsed ? nodeMap.get(parsed.nodeId) : undefined;
        const kind = node && parsed ? getPropKind(node, parsed.prop) : undefined;
        if (!parsed || !node) err(parsed ? "E112" : "E120", joinPointer(bp, "target"), "Invalid target");
        else if (kind !== "number") err("E160", joinPointer(bp, "target"), "Non-numeric binding");
      }
      if (typeof b.expr === "string") {
        const pr = parseExpr(b.expr);
        if (!pr.ok) err("E150", joinPointer(bp, "expr"), `Col ${pr.error.column}`);
      }
    });
  }

  if (diagnostics.length > 0) return { diagnostics };
  return { doc: raw as unknown as WispDoc, diagnostics };
}
