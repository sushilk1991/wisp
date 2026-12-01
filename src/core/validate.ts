import type {
  Action,
  Binding,
  BoneNode,
  Clip,
  Color,
  ComponentDef,
  Constraint,
  Diagnostic,
  Ease,
  EmitterNode,
  GroupNode,
  InputDef,
  InstanceNode,
  Keyframe,
  Layer,
  Listener,
  Machine,
  Node,
  Osc,
  Paint,
  ParseResult,
  PathNode,
  PathSeg,
  Pose,
  ShapeNode,
  Skin,
  State,
  Stroke,
  TextNode,
  Transition,
  Value,
  WispDoc,
} from "./types.ts";
import { formatExprError, formatFontError, formatPathError, formatTemplateError } from "./authoring-messages.ts";
import { parseColor } from "./color.ts";
import { parseEase } from "./ease.ts";
import { parseExpr, validateExprAst, walkExpr, type ExprNode } from "./expr.ts";
import { parseTextTemplate, parseTrueTypeBase64 } from "./font.ts";
import { arePathsMorphCompatible, parsePath, pathStructure } from "./path.ts";
import { animatablePropsForNode, getPropKind, hasGradientFill, parseGradientProp, parsePropPath } from "./props.ts";
import {
  collectBoneRuns,
  defaultDetail,
  defaultFalloff,
  expandBoneList,
  expandBoneNodes,
  planSubdivision,
  pointCount,
  runBoneIds,
  subdivide,
  subdividedSegmentCount,
} from "./rig.ts";
import { closestMatch, closestMatches, ID_REGEX, isPlainObject, joinPointer } from "./util.ts";
import {
  DEFAULT_STRING_MAX_LENGTH,
  hasOwn,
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

// ─────────────────────────── Allowed Key Sets ───────────────────────────

const ROOT_KEYS = [
  "wisp",
  "name",
  "description",
  "artboard",
  "palette",
  "components",
  "fonts",
  "nodes",
  "poses",
  "clips",
  "machine",
  "bindings",
  "constraints",
];
const COMPONENT_KEYS = ["nodes", "poses", "clips", "machine", "bindings", "constraints", "note"];
const FONT_KEYS = ["data"];
const TEXT_ALIGNS = new Set(["left", "center", "right"]);
const ARTBOARD_KEYS = ["width", "height", "background"];
const NODE_BASE_KEYS = [
  "id",
  "type",
  "x",
  "y",
  "rotation",
  "scaleX",
  "scaleY",
  "skewX",
  "origin",
  "opacity",
  "visible",
  "clip",
  "blend",
  "note",
];
const SHAPE_STYLE_KEYS = ["fill", "stroke", "fillRule", "shadow"];
const TEXT_STYLE_KEYS = ["fill", "stroke", "shadow"];
const GROUP_KEYS = [...NODE_BASE_KEYS, "children"];
const INSTANCE_KEYS = [...NODE_BASE_KEYS, "of", "inputs"];
const PATH_KEYS = [...NODE_BASE_KEYS, ...SHAPE_STYLE_KEYS, "d", "skin"];
const BONE_KEYS = ["id", "type", "from", "to", "children", "x", "y", "rotation", "opacity", "visible", "clip", "note"];
const BONES_KEYS = ["id", "type", "points", "children", "opacity", "visible", "clip", "note"];
const SKIN_KEYS = ["bones", "falloff", "detail", "weights"];
const IK_KEYS = ["type", "bones", "target", "bend", "mix", "spring", "soften", "note"];
const IK_TARGET_KEYS = ["x", "y"];
const FOLLOW_KEYS = ["type", "bones", "spring", "gain", "mix", "note"];
const WAVE_KEYS = ["type", "bones", "amp", "freq", "spread", "phase", "mix", "note"];
const NODE_TYPES = ["group", "path", "ellipse", "rect", "emitter", "text", "instance", "bone", "bones"];
const CONSTRAINT_TYPES = ["ik", "follow", "wave"];
const ELLIPSE_KEYS = [...NODE_BASE_KEYS, ...SHAPE_STYLE_KEYS, "cx", "cy", "rx", "ry"];
const RECT_KEYS = [...NODE_BASE_KEYS, ...SHAPE_STYLE_KEYS, "cx", "cy", "width", "height", "radius"];
const TEXT_KEYS = [
  ...NODE_BASE_KEYS,
  ...TEXT_STYLE_KEYS,
  "text",
  "font",
  "size",
  "at",
  "align",
  "letterSpacing",
  "lineHeight",
  "maxWidth",
];
const EMITTER_KEYS = [
  ...NODE_BASE_KEYS,
  "particle",
  "rate",
  "max",
  "life",
  "speed",
  "angle",
  "spawnX",
  "spawnY",
  "gravity",
  "drag",
  "spin",
  "scaleOverLife",
  "opacityOverLife",
  "colors",
];
const PARTICLE_PATH_KEYS = PATH_KEYS.filter((k) => k !== "id" && k !== "skin");
const PARTICLE_ELLIPSE_KEYS = ELLIPSE_KEYS.filter((k) => k !== "id");
const PARTICLE_RECT_KEYS = RECT_KEYS.filter((k) => k !== "id");

const STROKE_KEYS = ["color", "width", "cap", "join", "dash", "dashOffset", "trimStart", "trimEnd", "trimOffset"];
const SHADOW_KEYS = ["color", "blur", "x", "y"];
const LINEAR_GRAD_KEYS = ["type", "x1", "y1", "x2", "y2", "stops"];
const RADIAL_GRAD_KEYS = ["type", "cx", "cy", "r", "fx", "fy", "stops"];
const STOP_KEYS = ["offset", "color"];

const CLIP_KEYS = ["duration", "loop", "tracks", "poses", "osc", "oscEnvelope", "events", "note"];
const KEYFRAME_KEYS = ["t", "v", "ease"];
const OSC_KEYS = ["wave", "amp", "freq", "phase", "bias"];
const OSC_ENV_KEYS = ["in", "out"];
const POSE_KEY_KEYS = ["t", "pose", "ease"];
const CLIP_EVENT_KEYS = ["t", "name", "data"];

const MACHINE_KEYS = ["inputs", "layers", "listeners"];
const INPUT_BOOL_KEYS = ["type", "default", "note"];
const INPUT_NUM_KEYS = ["type", "default", "min", "max", "smooth", "note"];
const INPUT_TRIG_KEYS = ["type", "note"];
const INPUT_STRING_KEYS = ["type", "default", "maxLength", "note"];
const LAYER_KEYS = ["name", "mode", "initial", "states", "transitions"];
const STATE_KEYS = ["clip", "pose", "blend", "speed", "onEnter", "onExit", "note"];
const BLEND_KEYS = ["input", "clips"];
const BLEND_CLIP_KEYS = ["clip", "at"];
const TRANSITION_KEYS = ["from", "to", "when", "after", "onDone", "duration", "ease"];
const POINTER_LISTENER_KEYS = ["on", "target", "when", "do", "pass"];
const EVENT_LISTENER_KEYS = ["on", "from", "name", "when", "do"];
const BINDING_KEYS = ["target", "expr", "mode", "weight", "spring", "clamp", "output", "gain", "note"];
const SPRING_PHYS_KEYS = ["stiffness", "damping", "mass"];
const SPRING_SMOOTH_KEYS = ["smooth"];

const POINTER_EVENTS = new Set([
  "pointerdown",
  "pointerup",
  "click",
  "pointerenter",
  "pointerleave",
  "pointermove",
]);
const LISTENER_EVENTS = new Set([...POINTER_EVENTS, "event"]);
const OSC_WAVES = new Set(["sine", "triangle", "square", "saw", "noise"]);
const LOOP_MODES = new Set(["loop", "once", "pingpong"]);
const LAYER_MODES = new Set(["override", "add"]);
const BINDING_MODES = new Set(["set", "add", "mul"]);
const STROKE_CAPS = new Set(["butt", "round", "square"]);
const STROKE_JOINS = new Set(["miter", "round", "bevel"]);
const FILL_RULES = new Set(["nonzero", "evenodd"]);

// ─────────────────────────── Validator State ───────────────────────────

class Validator {
  readonly diagnostics: Diagnostic[] = [];
  palette: Record<string, string> | undefined;
  readonly fontNames = new Set<string>();
  readonly componentNames = new Set<string>();
  readonly compInputDefs = new Map<string, Map<string, InputDef>>();
  readonly compStringInputs = new Map<string, Set<string>>();
  readonly deferredTemplateExprs: { expr: string; path: string; bareIdent?: string }[] = [];
  readonly deferredInstanceInputs: { of: string; rawInputs: Record<string, unknown>; path: string }[] = [];
  readonly scopeInstances: { of: string; path: string; depthInScope: number }[] = [];
  readonly nodeMap = new Map<string, Node>();
  readonly pathBaseSegs = new Map<string, PathSeg[]>();
  readonly clipNames = new Set<string>();
  readonly poseNames = new Set<string>();
  readonly inputDefs = new Map<string, InputDef>();
  readonly stringInputs = new Set<string>();
  readonly layerStates = new Map<string, Set<string>>();
  readonly resolvedPoses = new Map<string, Record<string, Value>>();
  readonly posePathStructs = new Map<string, Map<string, string>>(); // poseName -> (propPath -> struct)
  readonly poseFillIntents = new Map<string, Map<string, { kind: "solid" | "linear" | "radial" | "gradient"; minStops: number }>>();
  readonly clipDrivenProps = new Map<string, Map<string, string>>(); // clipName -> (propPath -> pointer)
  readonly clipPathStructs = new Map<string, Map<string, string>>(); // clipName -> (propPath -> struct)
  readonly clipFillIntents = new Map<string, Map<string, { kind: "solid" | "linear" | "radial" | "gradient"; minStops: number }>>();
  readonly clipLoops = new Map<string, "loop" | "once" | "pingpong">();
  /** Bones of the scope: pivot, tip and parent bone (null when the parent node is not a bone). */
  readonly bones = new Map<string, { from: [number, number]; to: [number, number]; parentBone: string | null }>();
  /** `bones` runs: run id → the ids of the bones it expands to. */
  readonly boneRuns = new Map<string, string[]>();
  /** Parent node id of every node of the scope (null at the top). */
  readonly parentOf = new Map<string, string | null>();
  readonly skinRefs: { nodeId: string | null; path: string; skin: Record<string, unknown> }[] = [];
  /** Paths with a valid skin: their ids (for E204). */
  readonly skinnedPaths = new Set<string>();
  nodeCount = 0;
  nodeLimitReported = false;
  maxTreeDepthInScope = 0;
  totalPathSegs = 0;
  totalPathSegsLimitReported = false;

  resetScope(): void {
    this.deferredTemplateExprs.length = 0;
    this.deferredInstanceInputs.length = 0;
    this.scopeInstances.length = 0;
    this.nodeMap.clear();
    this.pathBaseSegs.clear();
    this.clipNames.clear();
    this.poseNames.clear();
    this.inputDefs.clear();
    this.stringInputs.clear();
    this.layerStates.clear();
    this.resolvedPoses.clear();
    this.posePathStructs.clear();
    this.poseFillIntents.clear();
    this.clipDrivenProps.clear();
    this.clipPathStructs.clear();
    this.clipFillIntents.clear();
    this.clipLoops.clear();
    this.bones.clear();
    this.boneRuns.clear();
    this.parentOf.clear();
    this.skinRefs.length = 0;
    this.skinnedPaths.clear();
    this.nodeCount = 0;
    this.nodeLimitReported = false;
    this.maxTreeDepthInScope = 0;
  }

  recordPathSegs(segs: PathSeg[], pointer: string): void {
    if (segs.length > MAX_PATH_SEGS_PER_SHAPE) {
      this.err(
        "E170",
        pointer,
        `Path segment count (${segs.length}) exceeds per-shape limit (${MAX_PATH_SEGS_PER_SHAPE}).`,
        `Simplify the path to at most ${MAX_PATH_SEGS_PER_SHAPE} segments.`,
      );
    }
    this.totalPathSegs += segs.length;
    if (this.totalPathSegs > MAX_TOTAL_PATH_SEGS && !this.totalPathSegsLimitReported) {
      this.totalPathSegsLimitReported = true;
      this.err(
        "E170",
        pointer,
        `Total path segment count (${this.totalPathSegs}) exceeds document limit (${MAX_TOTAL_PATH_SEGS}).`,
        `Reduce total path segments across the document to at most ${MAX_TOTAL_PATH_SEGS}.`,
      );
    }
  }

  err(code: string, path: string, message: string, hint: string): void {
    this.diagnostics.push({ severity: "error", code, path, message, hint });
  }

  warn(code: string, path: string, message: string, hint: string): void {
    this.diagnostics.push({ severity: "warning", code, path, message, hint });
  }

  checkUnknownKeys(obj: Record<string, unknown>, allowed: string[], basePath: string): void {
    const allowedSet = new Set(allowed);
    for (const key of Object.keys(obj)) {
      if (!allowedSet.has(key)) {
        const close = closestMatch(key, allowed);
        const closePart = close ? `Did you mean "${close}"? ` : "";
        this.err(
          "E102",
          joinPointer(basePath, key),
          `Unknown key "${key}".`,
          `${closePart}Allowed keys: ${allowed.join(", ")}.`,
        );
      }
    }
  }

  isFiniteNum(v: unknown): v is number {
    return typeof v === "number" && Number.isFinite(v);
  }

  checkNum(v: unknown, path: string, label: string, opts?: { min?: number; gt?: number }): boolean {
    if (!this.isFiniteNum(v)) {
      this.err("E103", path, `${label} must be a finite number.`, `Set ${label} to a number.`);
      return false;
    }
    if (Math.abs(v) > MAX_NUMBER_MAGNITUDE) {
      this.err(
        "E103",
        path,
        `${label} magnitude (${v}) exceeds limit (${MAX_NUMBER_MAGNITUDE}).`,
        `Keep numeric values within [-${MAX_NUMBER_MAGNITUDE}, ${MAX_NUMBER_MAGNITUDE}].`,
      );
      return false;
    }
    if (opts?.min !== undefined && v < opts.min) {
      this.err(
        "E103",
        path,
        `${label} must be >= ${opts.min}, got ${v}.`,
        `Use a value >= ${opts.min}.`,
      );
      return false;
    }
    if (opts?.gt !== undefined && v <= opts.gt) {
      this.err(
        "E103",
        path,
        `${label} must be > ${opts.gt}, got ${v}.`,
        `Use a positive value > ${opts.gt}.`,
      );
      return false;
    }
    return true;
  }

  checkNumOrRange(v: unknown, path: string, label: string, opts?: { gt?: number }): boolean {
    if (this.isFiniteNum(v)) {
      if (Math.abs(v) > MAX_NUMBER_MAGNITUDE) {
        this.err("E103", path, `${label} magnitude (${v}) exceeds limit (${MAX_NUMBER_MAGNITUDE}).`, `Keep values within [-${MAX_NUMBER_MAGNITUDE}, ${MAX_NUMBER_MAGNITUDE}].`);
        return false;
      }
      if (opts?.gt !== undefined && v <= opts.gt) {
        this.err("E103", path, `${label} must be > ${opts.gt}.`, `Use a positive number.`);
        return false;
      }
      return true;
    }
    if (
      Array.isArray(v) &&
      v.length === 2 &&
      this.isFiniteNum(v[0]) &&
      this.isFiniteNum(v[1])
    ) {
      if (Math.abs(v[0]) > MAX_NUMBER_MAGNITUDE || Math.abs(v[1]) > MAX_NUMBER_MAGNITUDE) {
        this.err("E103", path, `${label} range magnitude exceeds limit (${MAX_NUMBER_MAGNITUDE}).`, `Keep values within [-${MAX_NUMBER_MAGNITUDE}, ${MAX_NUMBER_MAGNITUDE}].`);
        return false;
      }
      if (opts?.gt !== undefined && (v[0] <= opts.gt || v[1] <= opts.gt)) {
        this.err(
          "E103",
          path,
          `${label} range values must be > ${opts.gt}.`,
          `Use positive bounds [min, max].`,
        );
        return false;
      }
      if (v[0] > v[1]) {
        this.err(
          "E103",
          path,
          `${label} range min (${v[0]}) exceeds max (${v[1]}).`,
          `Order range as [min, max] with min <= max.`,
        );
        return false;
      }
      return true;
    }
    this.err(
      "E103",
      path,
      `${label} must be a number or [min, max] tuple.`,
      `Set ${label} to a number or [min, max].`,
    );
    return false;
  }

  checkTuple2(v: unknown, path: string, label: string): boolean {
    if (
      Array.isArray(v) &&
      v.length === 2 &&
      this.isFiniteNum(v[0]) &&
      this.isFiniteNum(v[1]) &&
      Math.abs(v[0]) <= MAX_NUMBER_MAGNITUDE &&
      Math.abs(v[1]) <= MAX_NUMBER_MAGNITUDE
    ) {
      return true;
    }
    this.err(
      "E103",
      path,
      `${label} must be a [number, number] tuple.`,
      `Provide two finite numbers like [0, 0].`,
    );
    return false;
  }

  checkColor(v: unknown, path: string): boolean {
    if (typeof v !== "string") {
      this.err(
        "E114",
        path,
        `Color must be a string, got ${typeof v}.`,
        'Use "#rgb", "#rrggbb", "#rrggbbaa", "rgb()", "rgba()", or "$paletteName".',
      );
      return false;
    }
    const r = parseColor(v, this.palette);
    if (!r.ok) {
      this.err(r.code, path, r.message, r.hint);
      return false;
    }
    return true;
  }

  checkEase(v: unknown, path: string): boolean {
    const r = parseEase(v);
    if (!r.ok) {
      this.err("E132", path, r.message, r.hint);
      return false;
    }
    return true;
  }

  checkPaint(v: unknown, path: string): void {
    if (v === null || v === undefined) return;
    if (typeof v === "string") {
      this.checkColor(v, path);
      return;
    }
    if (!isPlainObject(v)) {
      this.err(
        "E103",
        path,
        "Paint must be a color string, linear/radial gradient object, or null.",
        'Provide a color string like "#fff" or a gradient { type: "linear"|"radial", ..., stops: [...] }.',
      );
      return;
    }
    const type = v.type;
    if (type === "linear") {
      this.checkUnknownKeys(v, LINEAR_GRAD_KEYS, path);
      this.checkNum(v.x1, joinPointer(path, "x1"), "x1");
      this.checkNum(v.y1, joinPointer(path, "y1"), "y1");
      this.checkNum(v.x2, joinPointer(path, "x2"), "x2");
      this.checkNum(v.y2, joinPointer(path, "y2"), "y2");
      this.checkStops(v.stops, joinPointer(path, "stops"));
    } else if (type === "radial") {
      this.checkUnknownKeys(v, RADIAL_GRAD_KEYS, path);
      this.checkNum(v.cx, joinPointer(path, "cx"), "cx");
      this.checkNum(v.cy, joinPointer(path, "cy"), "cy");
      this.checkNum(v.r, joinPointer(path, "r"), "r", { min: 0 });
      if (v.fx !== undefined) this.checkNum(v.fx, joinPointer(path, "fx"), "fx");
      if (v.fy !== undefined) this.checkNum(v.fy, joinPointer(path, "fy"), "fy");
      this.checkStops(v.stops, joinPointer(path, "stops"));
    } else {
      this.err(
        "E103",
        joinPointer(path, "type"),
        `Gradient type must be "linear" or "radial", got ${JSON.stringify(type)}.`,
        'Set "type" to "linear" or "radial".',
      );
    }
  }

  checkStops(v: unknown, path: string): void {
    if (!Array.isArray(v) || v.length === 0) {
      this.err(
        "E103",
        path,
        "Gradient stops must be a non-empty array.",
        'Provide at least one stop: [{ "offset": 0, "color": "#000" }, { "offset": 1, "color": "#fff" }].',
      );
      return;
    }
    for (let i = 0; i < v.length; i++) {
      const sp = joinPointer(path, i);
      const stop = v[i];
      if (!isPlainObject(stop)) {
        this.err("E103", sp, "Gradient stop must be an object.", 'Use { "offset": 0..1, "color": "#rrggbb" }.');
        continue;
      }
      this.checkUnknownKeys(stop, STOP_KEYS, sp);
      this.checkNum(stop.offset, joinPointer(sp, "offset"), "offset");
      this.checkColor(stop.color, joinPointer(sp, "color"));
    }
  }

  checkStroke(v: unknown, path: string): void {
    if (v === null || v === undefined) return;
    if (!isPlainObject(v)) {
      this.err(
        "E103",
        path,
        "stroke must be an object or null.",
        'Use { "color": "#000", "width": 2 }.',
      );
      return;
    }
    this.checkUnknownKeys(v, STROKE_KEYS, path);
    this.checkColor(v.color, joinPointer(path, "color"));
    this.checkNum(v.width, joinPointer(path, "width"), "stroke.width", { min: 0 });
    if (v.cap !== undefined && (typeof v.cap !== "string" || !STROKE_CAPS.has(v.cap))) {
      this.err(
        "E103",
        joinPointer(path, "cap"),
        `Invalid stroke cap ${JSON.stringify(v.cap)}.`,
        'Use "butt", "round", or "square".',
      );
    }
    if (v.join !== undefined && (typeof v.join !== "string" || !STROKE_JOINS.has(v.join))) {
      this.err(
        "E103",
        joinPointer(path, "join"),
        `Invalid stroke join ${JSON.stringify(v.join)}.`,
        'Use "miter", "round", or "bevel".',
      );
    }
    if (v.dash !== undefined) {
      if (!Array.isArray(v.dash) || !v.dash.every((n) => this.isFiniteNum(n) && n >= 0)) {
        this.err(
          "E103",
          joinPointer(path, "dash"),
          "stroke.dash must be an array of non-negative numbers.",
          "Use e.g. [6, 4].",
        );
      }
    }
    if (v.dashOffset !== undefined) {
      this.checkNum(v.dashOffset, joinPointer(path, "dashOffset"), "stroke.dashOffset");
    }
    if (v.trimStart !== undefined) {
      this.checkNum(v.trimStart, joinPointer(path, "trimStart"), "stroke.trimStart");
    }
    if (v.trimEnd !== undefined) {
      this.checkNum(v.trimEnd, joinPointer(path, "trimEnd"), "stroke.trimEnd");
    }
    if (v.trimOffset !== undefined) {
      this.checkNum(v.trimOffset, joinPointer(path, "trimOffset"), "stroke.trimOffset");
    }
  }

  checkShadow(v: unknown, path: string): void {
    if (v === undefined) return;
    if (!isPlainObject(v)) {
      this.err(
        "E103",
        path,
        "shadow must be an object.",
        'Use { "color": "rgba(0,0,0,0.3)", "blur": 8, "x": 0, "y": 4 }.',
      );
      return;
    }
    this.checkUnknownKeys(v, SHADOW_KEYS, path);
    this.checkColor(v.color, joinPointer(path, "color"));
    this.checkNum(v.blur, joinPointer(path, "blur"), "shadow.blur", { min: 0 });
    if (v.x !== undefined) this.checkNum(v.x, joinPointer(path, "x"), "shadow.x");
    if (v.y !== undefined) this.checkNum(v.y, joinPointer(path, "y"), "shadow.y");
  }

  checkNodeBaseFields(obj: Record<string, unknown>, path: string, requireId: boolean): string | null {
    let id: string | null = null;
    if (requireId) {
      if (typeof obj.id !== "string") {
        this.err("E103", joinPointer(path, "id"), "Node id must be a string.", 'Give each node a unique string id like "head".');
      } else if (!ID_REGEX.test(obj.id)) {
        this.err(
          "E111",
          joinPointer(path, "id"),
          `Invalid node id "${obj.id}".`,
          "Node ids must match /^[A-Za-z_][A-Za-z0-9_]*$/ (letters, digits, underscores, starting with a letter or underscore).",
        );
      } else if (this.nodeMap.has(obj.id)) {
        this.err(
          "E110",
          joinPointer(path, "id"),
          `Duplicate node id "${obj.id}".`,
          `Rename one of the nodes so every node id is unique in the document.`,
        );
      } else {
        id = obj.id;
      }
    }

    if (obj.x !== undefined) this.checkNum(obj.x, joinPointer(path, "x"), "x");
    if (obj.y !== undefined) this.checkNum(obj.y, joinPointer(path, "y"), "y");
    if (obj.rotation !== undefined) this.checkNum(obj.rotation, joinPointer(path, "rotation"), "rotation");
    if (obj.scaleX !== undefined) this.checkNum(obj.scaleX, joinPointer(path, "scaleX"), "scaleX");
    if (obj.scaleY !== undefined) this.checkNum(obj.scaleY, joinPointer(path, "scaleY"), "scaleY");
    if (obj.skewX !== undefined) this.checkNum(obj.skewX, joinPointer(path, "skewX"), "skewX");
    if (obj.origin !== undefined) this.checkTuple2(obj.origin, joinPointer(path, "origin"), "origin");
    if (obj.opacity !== undefined) this.checkNum(obj.opacity, joinPointer(path, "opacity"), "opacity");
    if (obj.visible !== undefined && typeof obj.visible !== "boolean") {
      this.err("E103", joinPointer(path, "visible"), "visible must be a boolean.", "Use true or false.");
    }
    if (obj.clip !== undefined && typeof obj.clip !== "string") {
      this.err("E103", joinPointer(path, "clip"), "clip must be a shape node id string.", 'Set clip to the id of a path, ellipse, or rect node.');
    }
    if (obj.blend !== undefined && typeof obj.blend !== "string") {
      this.err("E103", joinPointer(path, "blend"), "blend must be a string.", 'Use a canvas composite mode like "multiply" or "screen".');
    }
    if (obj.note !== undefined && typeof obj.note !== "string") {
      this.err("E103", joinPointer(path, "note"), "note must be a string.", "Use a string for notes.");
    }
    return id;
  }

  checkShapeStyleFields(obj: Record<string, unknown>, path: string, allowFillRule = true): void {
    if (obj.fill !== undefined) this.checkPaint(obj.fill, joinPointer(path, "fill"));
    if (obj.stroke !== undefined) this.checkStroke(obj.stroke, joinPointer(path, "stroke"));
    if (allowFillRule && obj.fillRule !== undefined && (typeof obj.fillRule !== "string" || !FILL_RULES.has(obj.fillRule))) {
      this.err(
        "E103",
        joinPointer(path, "fillRule"),
        `Invalid fillRule ${JSON.stringify(obj.fillRule)}.`,
        'Use "nonzero" or "evenodd".',
      );
    }
    if (obj.shadow !== undefined) this.checkShadow(obj.shadow, joinPointer(path, "shadow"));
  }

  validateNode(
    raw: unknown,
    path: string,
    clipRefs: { clipId: string; path: string }[],
    depth = 1,
    parent: { id: string | null; boneTo: [number, number] | null } = { id: null, boneTo: null },
  ): void {
    if (depth > MAX_TREE_DEPTH) {
      this.err(
        "E170",
        path,
        `Node tree depth (${depth}) exceeds limit (${MAX_TREE_DEPTH}).`,
        `Flatten nested groups to stay within depth ${MAX_TREE_DEPTH}.`,
      );
      return;
    }
    if (depth > this.maxTreeDepthInScope) this.maxTreeDepthInScope = depth;
    this.nodeCount++;
    if (this.nodeCount > MAX_NODES) {
      if (!this.nodeLimitReported) {
        this.nodeLimitReported = true;
        this.err(
          "E170",
          path,
          `Node count (${this.nodeCount}) exceeds limit (${MAX_NODES}).`,
          `Keep total nodes in the document at or below ${MAX_NODES}.`,
        );
      }
      return;
    }
    if (!isPlainObject(raw)) {
      this.err("E103", path, "Node must be an object.", 'Provide a node object with "id" and "type".');
      return;
    }
    const type = raw.type;
    if (typeof type !== "string" || !NODE_TYPES.includes(type)) {
      const close = typeof type === "string" ? closestMatch(type, NODE_TYPES) : undefined;
      this.err(
        "E103",
        joinPointer(path, "type"),
        `Invalid node type ${JSON.stringify(type)}.`,
        `${close ? `Did you mean "${close}"? ` : ""}Allowed node types: ${NODE_TYPES.join(", ")}.`,
      );
      return;
    }

    const allowed =
      type === "group"
        ? GROUP_KEYS
        : type === "instance"
          ? INSTANCE_KEYS
          : type === "path"
            ? PATH_KEYS
            : type === "ellipse"
              ? ELLIPSE_KEYS
              : type === "rect"
                ? RECT_KEYS
                : type === "text"
                  ? TEXT_KEYS
                  : type === "bone"
                    ? BONE_KEYS
                    : type === "bones"
                      ? BONES_KEYS
                      : EMITTER_KEYS;
    if (raw.skin !== undefined && type !== "path") {
      // E202 says it better than "unknown key": only a path can be skinned.
      this.err(
        "E202",
        joinPointer(path, "skin"),
        `Only a path can have a "skin"; this node is a "${type}".`,
        type === "ellipse" || type === "rect"
          ? `Write the shape as a "path" with the same outline, then add the skin.`
          : `Put "skin" on the path node the bones should bend. To make a node ride a bone rigidly, make it a child of the bone.`,
      );
      this.checkUnknownKeys(raw, [...allowed, "skin"], path);
    } else {
      this.checkUnknownKeys(raw, allowed, path);
    }
    const id = this.checkNodeBaseFields(raw, path, true);
    if (id) this.parentOf.set(id, parent.id);

    if (typeof raw.clip === "string") {
      clipRefs.push({ clipId: raw.clip, path: joinPointer(path, "clip") });
    }

    if (type === "group") {
      if (!Array.isArray(raw.children)) {
        this.err("E103", joinPointer(path, "children"), 'Group node requires a "children" array.', 'Add "children": [] to the group.');
      } else {
        for (let i = 0; i < raw.children.length; i++) {
          this.validateNode(raw.children[i], joinPointer(path, "children", i), clipRefs, depth + 1, { id, boneTo: null });
        }
      }
    } else if (type === "bone") {
      let from: [number, number] | null = null;
      let to: [number, number] | null = null;
      if (raw.from !== undefined) {
        if (this.checkTuple2(raw.from, joinPointer(path, "from"), "bone.from")) from = raw.from as [number, number];
      } else if (parent.boneTo) {
        from = parent.boneTo;
      } else {
        this.err(
          "E201",
          path,
          `Bone ${JSON.stringify(raw.id)} has no "from", and its parent is not a bone.`,
          `Add "from": [x, y], the bone's pivot. Only a bone directly inside another bone may leave it out (it then starts at the parent's "to").`,
        );
      }
      if (this.checkTuple2(raw.to, joinPointer(path, "to"), "bone.to")) to = raw.to as [number, number];
      if (from && to && from[0] === to[0] && from[1] === to[1]) {
        this.err(
          "E201",
          joinPointer(path, "to"),
          `Bone ${JSON.stringify(raw.id)} has zero length: "from" and "to" are both [${to[0]}, ${to[1]}].`,
          `Set "to" to the bone's tip, a different point from its pivot.`,
        );
        to = null;
      }
      if (id && from && to) {
        this.bones.set(id, { from: [from[0], from[1]], to: [to[0], to[1]], parentBone: parent.boneTo ? parent.id : null });
      }
      if (raw.children !== undefined) {
        if (!Array.isArray(raw.children)) {
          this.err("E103", joinPointer(path, "children"), 'Bone "children" must be an array of nodes.', 'Use "children": [ … ] or leave it out.');
        } else {
          for (let i = 0; i < raw.children.length; i++) {
            this.validateNode(raw.children[i], joinPointer(path, "children", i), clipRefs, depth + 1, { id, boneTo: to ?? [0, 0] });
          }
        }
      }
    } else if (type === "bones") {
      const pts: [number, number][] = [];
      let pointsOk = true;
      if (!Array.isArray(raw.points) || raw.points.length < 2) {
        pointsOk = false;
        this.err(
          "E103",
          joinPointer(path, "points"),
          'A "bones" run requires "points": at least two [x, y] joints.',
          'List the joints from root to tip, e.g. "points": [[130, 130], [165, 130], [200, 130]] for two bones.',
        );
      } else {
        for (let i = 0; i < raw.points.length; i++) {
          const pp = joinPointer(path, "points", i);
          if (!this.checkTuple2(raw.points[i], pp, "bones.points")) {
            pointsOk = false;
            continue;
          }
          const pt = raw.points[i] as [number, number];
          const prev = pts[pts.length - 1];
          if (prev && prev[0] === pt[0] && prev[1] === pt[1]) {
            pointsOk = false;
            this.err(
              "E201",
              pp,
              `Joints ${i - 1} and ${i} of run ${JSON.stringify(raw.id)} are the same point, which makes a bone of zero length.`,
              "Give every joint a different position from the one before it.",
            );
          }
          pts.push([pt[0], pt[1]]);
        }
      }
      let lastId: string | null = null;
      let lastTo: [number, number] = [0, 0];
      const levels = pointsOk ? pts.length - 1 : 1;
      if (depth + levels - 1 > MAX_TREE_DEPTH) {
        this.err(
          "E170",
          path,
          `Node tree depth (${depth + levels - 1}) exceeds limit (${MAX_TREE_DEPTH}).`,
          `A run nests one level per bone; use fewer joints or flatten the groups around it to stay within depth ${MAX_TREE_DEPTH}.`,
        );
        return;
      }
      if (depth + levels - 1 > this.maxTreeDepthInScope) this.maxTreeDepthInScope = depth + levels - 1;
      if (id && pointsOk) {
        const ids = runBoneIds(id, pts.length);
        this.nodeCount += ids.length - 1;
        let clash = false;
        for (const bid of ids) {
          if (this.nodeMap.has(bid)) {
            clash = true;
            this.err(
              "E110",
              joinPointer(path, "id"),
              `Run "${id}" makes a bone with id "${bid}", which another node already has.`,
              `Rename the run or the other node: a run "${id}" owns the ids ${ids[0]} … ${ids[ids.length - 1]}.`,
            );
          }
        }
        if (!clash) {
          this.boneRuns.set(id, ids);
          for (let i = 0; i < ids.length; i++) {
            const bone = { type: "bone", id: ids[i], from: pts[i], to: pts[i + 1] } as BoneNode;
            this.nodeMap.set(ids[i], bone);
            this.bones.set(ids[i], { from: pts[i], to: pts[i + 1], parentBone: i > 0 ? ids[i - 1] : parent.boneTo ? parent.id : null });
            this.parentOf.set(ids[i], i > 0 ? ids[i - 1] : parent.id);
          }
          lastId = ids[ids.length - 1];
          lastTo = pts[pts.length - 1];
        }
      }
      if (raw.children !== undefined) {
        if (!Array.isArray(raw.children)) {
          this.err("E103", joinPointer(path, "children"), 'Run "children" must be an array of nodes.', 'Use "children": [ … ] (they ride the last bone) or leave it out.');
        } else {
          for (let i = 0; i < raw.children.length; i++) {
            this.validateNode(raw.children[i], joinPointer(path, "children", i), clipRefs, depth + levels, { id: lastId, boneTo: lastTo });
          }
        }
      }
    } else if (type === "instance") {
      let validComp = false;
      if (typeof raw.of !== "string" || raw.of.length === 0) {
        this.err("E103", joinPointer(path, "of"), 'Instance node requires component name string "of".', 'Set "of" to a key of top-level "components".');
      } else if (!this.componentNames.has(raw.of)) {
        const close = closestMatches(raw.of, this.componentNames, 3);
        this.err(
          "E190",
          joinPointer(path, "of"),
          `Unknown component "${raw.of}".`,
          close.length > 0
            ? `Did you mean ${close.map((c) => `"${c}"`).join(", ")}?`
            : `Define component "${raw.of}" under top-level "components".`,
        );
      } else {
        validComp = true;
        this.scopeInstances.push({ of: raw.of, path, depthInScope: depth });
      }
      if (raw.inputs !== undefined) {
        const ip = joinPointer(path, "inputs");
        if (!isPlainObject(raw.inputs)) {
          this.err("E103", ip, '"inputs" on an instance must be an object mapping component input names to values or expressions.', 'Use e.g. "inputs": { "on": "rating >= 1" }.');
        } else if (validComp) {
          this.deferredInstanceInputs.push({
            of: raw.of as string,
            rawInputs: raw.inputs,
            path: ip,
          });
        }
      }
    } else if (type === "path") {
      this.checkShapeStyleFields(raw, path);
      if (typeof raw.d !== "string") {
        this.err("E103", joinPointer(path, "d"), 'Path node requires SVG path string "d".', 'Set "d" to an SVG path like "M 0 0 L 10 10 Z".');
      } else {
        const pr = parsePath(raw.d);
        if (!pr.ok) {
          const { message, hint } = formatPathError(pr);
          this.err("E115", joinPointer(path, "d"), message, hint);
        } else {
          this.recordPathSegs(pr.segs, joinPointer(path, "d"));
          if (id) this.pathBaseSegs.set(id, pr.segs);
        }
      }
      if (raw.skin !== undefined) {
        const skp = joinPointer(path, "skin");
        if (!isPlainObject(raw.skin)) {
          this.err("E103", skp, '"skin" must be an object.', 'Use "skin": { "bones": ["upperArm", "forearm"] }.');
        } else {
          this.checkUnknownKeys(raw.skin, SKIN_KEYS, skp);
          this.skinRefs.push({ nodeId: id, path: skp, skin: raw.skin });
        }
      }
    } else if (type === "ellipse") {
      this.checkShapeStyleFields(raw, path);
      if (raw.cx !== undefined) this.checkNum(raw.cx, joinPointer(path, "cx"), "cx");
      if (raw.cy !== undefined) this.checkNum(raw.cy, joinPointer(path, "cy"), "cy");
      this.checkNum(raw.rx, joinPointer(path, "rx"), "rx", { min: 0 });
      this.checkNum(raw.ry, joinPointer(path, "ry"), "ry", { min: 0 });
    } else if (type === "rect") {
      this.checkShapeStyleFields(raw, path);
      if (raw.cx !== undefined) this.checkNum(raw.cx, joinPointer(path, "cx"), "cx");
      if (raw.cy !== undefined) this.checkNum(raw.cy, joinPointer(path, "cy"), "cy");
      this.checkNum(raw.width, joinPointer(path, "width"), "width", { min: 0 });
      this.checkNum(raw.height, joinPointer(path, "height"), "height", { min: 0 });
      if (raw.radius !== undefined) this.checkNum(raw.radius, joinPointer(path, "radius"), "radius", { min: 0 });
    } else if (type === "emitter") {
      this.validateParticle(raw.particle, joinPointer(path, "particle"), clipRefs);
      if (raw.rate !== undefined) this.checkNum(raw.rate, joinPointer(path, "rate"), "rate", { min: 0 });
      if (raw.max !== undefined) {
        if (this.checkNum(raw.max, joinPointer(path, "max"), "max", { min: 0 }) && !Number.isInteger(raw.max)) {
          this.err("E103", joinPointer(path, "max"), "emitter.max must be an integer.", "Use a non-negative integer like 64.");
        }
      }
      this.checkNumOrRange(raw.life, joinPointer(path, "life"), "life", { gt: 0 });
      if (raw.speed !== undefined) this.checkNumOrRange(raw.speed, joinPointer(path, "speed"), "speed");
      if (raw.angle !== undefined) this.checkNumOrRange(raw.angle, joinPointer(path, "angle"), "angle");
      if (raw.spawnX !== undefined) this.checkNumOrRange(raw.spawnX, joinPointer(path, "spawnX"), "spawnX");
      if (raw.spawnY !== undefined) this.checkNumOrRange(raw.spawnY, joinPointer(path, "spawnY"), "spawnY");
      if (raw.gravity !== undefined) this.checkTuple2(raw.gravity, joinPointer(path, "gravity"), "gravity");
      if (raw.drag !== undefined) this.checkNum(raw.drag, joinPointer(path, "drag"), "drag", { min: 0 });
      if (raw.spin !== undefined) this.checkNumOrRange(raw.spin, joinPointer(path, "spin"), "spin");
      if (raw.scaleOverLife !== undefined) {
        this.checkTuple2(raw.scaleOverLife, joinPointer(path, "scaleOverLife"), "scaleOverLife");
      }
      if (raw.opacityOverLife !== undefined) {
        this.checkTuple2(raw.opacityOverLife, joinPointer(path, "opacityOverLife"), "opacityOverLife");
      }
      if (raw.colors !== undefined) {
        const cp = joinPointer(path, "colors");
        if (!Array.isArray(raw.colors) || raw.colors.length === 0) {
          this.err(
            "E103",
            cp,
            "emitter.colors must be a non-empty array of color strings.",
            'Provide one or more colors, e.g. ["#ff5e7e", "#ffd166", "$accent"].',
          );
        } else {
          for (let i = 0; i < raw.colors.length; i++) {
            this.checkColor(raw.colors[i], joinPointer(cp, i));
          }
        }
      }
    } else if (type === "text") {
      this.checkShapeStyleFields(raw, path, false);
      if (typeof raw.text !== "string") {
        this.err("E103", joinPointer(path, "text"), 'Text node requires string "text".', 'Set "text" to a string (may contain "${expr}" templates).');
      } else {
        const tp = parseTextTemplate(raw.text);
        if (!tp.ok) {
          this.err(
            "E150",
            joinPointer(path, "text"),
            formatTemplateError(tp),
            'Fix the "${expr}" or "${expr:N}" template syntax (use "$${" for a literal "${").',
          );
        } else {
          for (const part of tp.parts) {
            if (part.kind === "expr") {
              this.deferredTemplateExprs.push({
                expr: part.source,
                path: joinPointer(path, "text"),
                bareIdent: part.bareIdent,
              });
            }
          }
        }
      }
      if (typeof raw.font !== "string" || !this.fontNames.has(raw.font)) {
        const close = typeof raw.font === "string" ? closestMatches(raw.font, this.fontNames, 3) : [];
        this.err(
          "E180",
          joinPointer(path, "font"),
          `Unknown font ${JSON.stringify(raw.font)}.`,
          close.length > 0
            ? `Did you mean ${close.map((c) => `"${c}"`).join(", ")}?`
            : 'Define the font under top-level "fonts": { "<name>": { "data": "<base64 ttf>" } }.',
        );
      }
      this.checkNum(raw.size, joinPointer(path, "size"), "text.size", { gt: 0 });
      if (raw.at !== undefined) this.checkTuple2(raw.at, joinPointer(path, "at"), "text.at");
      if (raw.align !== undefined && (typeof raw.align !== "string" || !TEXT_ALIGNS.has(raw.align))) {
        this.err("E103", joinPointer(path, "align"), `Invalid text align ${JSON.stringify(raw.align)}.`, 'Use "left", "center", or "right".');
      }
      if (raw.letterSpacing !== undefined) this.checkNum(raw.letterSpacing, joinPointer(path, "letterSpacing"), "text.letterSpacing");
      if (raw.lineHeight !== undefined) this.checkNum(raw.lineHeight, joinPointer(path, "lineHeight"), "text.lineHeight", { gt: 0 });
      if (raw.maxWidth !== undefined) this.checkNum(raw.maxWidth, joinPointer(path, "maxWidth"), "text.maxWidth", { gt: 0 });
    }

    if (id) {
      this.nodeMap.set(id, raw as unknown as Node);
    }
  }

  /** `{ smooth }` or `{ stiffness, damping, mass? }` (SPEC §7). */
  checkSpring(raw: unknown, spPath: string, owner: string): void {
    if (!isPlainObject(raw)) {
      this.err("E103", spPath, `${owner}.spring must be an object.`, 'Use { "smooth": 0.12 } or { "stiffness": 180, "damping": 20 }.');
    } else if ("smooth" in raw) {
      this.checkUnknownKeys(raw, SPRING_SMOOTH_KEYS, spPath);
      this.checkNum(raw.smooth, joinPointer(spPath, "smooth"), "spring.smooth", { gt: 0 });
    } else {
      this.checkUnknownKeys(raw, SPRING_PHYS_KEYS, spPath);
      this.checkNum(raw.stiffness, joinPointer(spPath, "stiffness"), "spring.stiffness", { gt: 0 });
      this.checkNum(raw.damping, joinPointer(spPath, "damping"), "spring.damping", { min: 0 });
      if (raw.mass !== undefined) {
        this.checkNum(raw.mass, joinPointer(spPath, "mass"), "spring.mass", { gt: 0 });
      }
    }
  }

  /** A `bones` list: run ids expand to their bones; every entry must be a bone of this scope (E200). */
  resolveBoneList(raw: unknown, pointer: string, owner: string): string[] | null {
    if (!Array.isArray(raw) || raw.length === 0) {
      this.err(
        owner === "skin" ? "E202" : owner === "ik" ? "E205" : "E103",
        pointer,
        `${owner} "bones" must be a non-empty list of bone ids.`,
        'Name the bones, root first, e.g. "bones": ["upperArm", "forearm"].',
      );
      return null;
    }
    const out: string[] = [];
    let ok = true;
    for (let i = 0; i < raw.length; i++) {
      const ip = joinPointer(pointer, i);
      const id = raw[i];
      if (typeof id !== "string") {
        this.err("E103", ip, "A bone is named by its id string.", 'Use the id of a "bone" node, e.g. "forearm".');
        ok = false;
        continue;
      }
      const run = this.boneRuns.get(id);
      if (run) {
        out.push(...run);
        continue;
      }
      if (this.bones.has(id)) {
        out.push(id);
        continue;
      }
      ok = false;
      if (id.includes("/")) {
        this.err("E193", ip, `Cannot use a bone inside an instance ("${id}").`, "Bones, skins and constraints belong to one scope; name a bone of this one.");
        continue;
      }
      const other = this.nodeMap.get(id);
      const all = [...this.bones.keys(), ...this.boneRuns.keys()];
      const close = closestMatches(id, all, 3);
      this.err(
        "E200",
        ip,
        other ? `"${id}" is a ${other.type}, not a bone.` : `Unknown bone "${id}".`,
        close.length > 0
          ? `Did you mean ${close.map((c) => `"${c}"`).join(", ")}? Bones here: ${all.join(", ")}.`
          : all.length > 0
            ? `Bones here: ${all.join(", ")}.`
            : `This scope has no bones. Add one: { "id": "${id}", "type": "bone", "from": [x, y], "to": [x, y] }.`,
      );
    }
    return ok ? out : null;
  }

  /** Every bone must be a child bone of the one before it. */
  isBoneRun(list: string[]): { ok: true } | { ok: false; index: number } {
    for (let i = 1; i < list.length; i++) {
      if (this.bones.get(list[i])?.parentBone !== list[i - 1]) return { ok: false, index: i };
    }
    return { ok: true };
  }

  /** Resolve every `skin` of the scope once all nodes are known (E200, E202, E203, E170). */
  resolveSkins(): void {
    for (const ref of this.skinRefs) {
      const { skin, path } = ref;
      const list = this.resolveBoneList(skin.bones, joinPointer(path, "bones"), "skin");
      let falloff: number | undefined;
      let detail: number | undefined;
      if (skin.falloff !== undefined && this.checkNum(skin.falloff, joinPointer(path, "falloff"), "skin.falloff", { gt: 0 })) {
        falloff = skin.falloff as number;
      }
      if (skin.detail !== undefined && this.checkNum(skin.detail, joinPointer(path, "detail"), "skin.detail", { min: 1 })) {
        detail = skin.detail as number;
      }
      if (!list) continue;
      const bp = joinPointer(path, "bones");
      let ok = true;
      if (list.length > MAX_SKIN_BONES) {
        ok = false;
        this.err(
          "E170",
          bp,
          `A skin lists ${list.length} bones, exceeding the limit (${MAX_SKIN_BONES}).`,
          `Split the path, or use at most ${MAX_SKIN_BONES} bones for it.`,
        );
      }
      const seen = new Set<string>();
      for (let k = 0; k < list.length && ok; k++) {
        const id = list[k];
        if (seen.has(id)) {
          ok = false;
          this.err("E202", bp, `Bone "${id}" is listed twice in this skin.`, "List each bone once.");
          break;
        }
        const parentBone = this.bones.get(id)?.parentBone ?? null;
        if (k > 0 && (parentBone === null || !seen.has(parentBone))) {
          ok = false;
          this.err(
            "E202",
            bp,
            parentBone === null
              ? `Bone "${id}" is not below "${list[0]}": its parent is not a bone.`
              : `Bone "${id}" is listed before its parent bone "${parentBone}", or the parent is not listed.`,
            `A skin lists one bone and bones below it: "${list[0]}" first, then each bone after the bone it is a child of. Use a second path for a separate chain.`,
          );
          break;
        }
        seen.add(id);
      }
      if (!ok || !ref.nodeId) continue;
      const segs = this.pathBaseSegs.get(ref.nodeId);
      if (!segs) continue;

      let shortest = Infinity;
      for (const id of list) {
        const b = this.bones.get(id)!;
        const len = Math.sqrt((b.to[0] - b.from[0]) ** 2 + (b.to[1] - b.from[1]) ** 2);
        if (len < shortest) shortest = len;
      }
      const f = falloff ?? defaultFalloff([shortest]);
      const dt = detail ?? defaultDetail(f);
      const counts = planSubdivision(segs, dt);
      const refined = subdividedSegmentCount(segs, counts);
      if (refined > MAX_PATH_SEGS_PER_SHAPE) {
        this.err(
          "E170",
          path,
          `The skinned path subdivides into ${refined} segments, exceeding the per-shape limit (${MAX_PATH_SEGS_PER_SHAPE}).`,
          `Raise "detail" (now ${dt}) so the pieces are longer, or simplify the path.`,
        );
        continue;
      }
      this.totalPathSegs += refined - segs.length;
      if (this.totalPathSegs > MAX_TOTAL_PATH_SEGS && !this.totalPathSegsLimitReported) {
        this.totalPathSegsLimitReported = true;
        this.err(
          "E170",
          path,
          `Total path segment count (${this.totalPathSegs}) exceeds document limit (${MAX_TOTAL_PATH_SEGS}).`,
          `Reduce total path segments across the document to at most ${MAX_TOTAL_PATH_SEGS}; a larger skin "detail" subdivides less.`,
        );
      }
      this.skinnedPaths.add(ref.nodeId);

      if (skin.weights !== undefined) {
        const wp = joinPointer(path, "weights");
        const points = pointCount(subdivide(segs, counts));
        const want = `${points} rows (one per point of the subdivided path) of ${list.length} weights (one per listed bone)`;
        if (!Array.isArray(skin.weights) || skin.weights.length !== points) {
          this.err(
            "E203",
            wp,
            `"weights" must have ${want}; got ${Array.isArray(skin.weights) ? `${skin.weights.length} rows` : typeof skin.weights}.`,
            `Print the points and their automatic weights with "wisp inspect <file> --skin ${ref.nodeId}", edit the rows you need, and paste the array back. The row count depends on "detail".`,
          );
          continue;
        }
        let reported = 0;
        for (let r = 0; r < skin.weights.length && reported < 3; r++) {
          const row = skin.weights[r];
          const rp = joinPointer(wp, r);
          if (!Array.isArray(row) || row.length !== list.length) {
            reported++;
            this.err("E203", rp, `Weight row ${r} must have ${list.length} numbers, one per listed bone (${list.join(", ")}).`, `"weights" needs ${want}.`);
            continue;
          }
          let sum = 0;
          let bad = false;
          for (const w of row) {
            if (typeof w !== "number" || !Number.isFinite(w) || w < 0) bad = true;
            else sum += w;
          }
          if (bad) {
            reported++;
            this.err("E203", rp, `Weight row ${r} has a weight that is negative or not a number.`, "Every weight is a number from 0 to 1.");
          } else if (Math.abs(sum - 1) > 1e-6) {
            reported++;
            this.err(
              "E203",
              rp,
              `Weight row ${r} sums to ${Number(sum.toFixed(6))}, not 1.`,
              `Make the ${list.length} weights of each row add up to 1 (bones: ${list.join(", ")}).`,
            );
          }
        }
      }
    }
  }

  /** `mix`: a number or an expression. */
  checkMix(raw: unknown, pointer: string): void {
    if (typeof raw === "number") this.checkNum(raw, pointer, "mix");
    else if (typeof raw === "string") this.validateExpression(raw, pointer, {});
    else this.err("E103", pointer, "mix must be a number or an expression string.", 'Use a number from 0 to 1, or an expression such as "mix(\\"reach\\", \\"out\\")".');
  }

  /** `constraints` of a scope (SPEC §22.3): E200, E205, E206, E207, E112, E170. */
  validateConstraints(raw: unknown, basePath: string): void {
    if (!Array.isArray(raw)) {
      this.err("E103", basePath, '"constraints" must be an array.', 'Provide an array of { "type": "ik" | "follow" | "wave", "bones": [...] } entries.');
      return;
    }
    if (raw.length > MAX_CONSTRAINTS) {
      this.err(
        "E170",
        basePath,
        `Constraint count (${raw.length}) exceeds limit (${MAX_CONSTRAINTS}).`,
        `Keep constraints in one scope at or below ${MAX_CONSTRAINTS}.`,
      );
      return;
    }
    const ikBones = new Map<string, number>();
    for (let i = 0; i < raw.length; i++) {
      const cp = joinPointer(basePath, i);
      const c = raw[i];
      if (!isPlainObject(c)) {
        this.err("E103", cp, "A constraint must be an object.", 'Use { "type": "ik", "bones": ["upperArm", "forearm"], "target": "hand" }.');
        continue;
      }
      const type = c.type;
      if (type !== "ik" && type !== "follow" && type !== "wave") {
        const close = typeof type === "string" ? closestMatch(type, CONSTRAINT_TYPES) : undefined;
        this.err(
          "E103",
          joinPointer(cp, "type"),
          `Invalid constraint type ${JSON.stringify(type)}.`,
          `${close ? `Did you mean "${close}"? ` : ""}Constraint types: ik (reach a target), follow (trail with a spring), wave (travelling wave).`,
        );
        continue;
      }
      this.checkUnknownKeys(c, type === "ik" ? IK_KEYS : type === "follow" ? FOLLOW_KEYS : WAVE_KEYS, cp);
      const bp = joinPointer(cp, "bones");
      const list = this.resolveBoneList(c.bones, bp, type);
      if (c.mix !== undefined) this.checkMix(c.mix, joinPointer(cp, "mix"));
      if (c.note !== undefined && typeof c.note !== "string") {
        this.err("E103", joinPointer(cp, "note"), "note must be a string.", "Use a string.");
      }

      if (type === "ik") {
        if (list) {
          if (list.length > 2) {
            this.err(
              "E205",
              bp,
              `An ik constraint takes one bone (aim) or two (a limb); got ${list.length}.`,
              "Name the upper and the lower bone of the limb. Longer chains are not solved; use follow or wave for a tail.",
            );
          } else if (list.length === 2 && this.bones.get(list[1])?.parentBone !== list[0]) {
            this.err(
              "E205",
              bp,
              `"${list[1]}" is not a child bone of "${list[0]}".`,
              `The two bones of an ik must be parent and child: put the "${list[1]}" bone directly inside "${list[0]}"'s "children", and list the parent first.`,
            );
          } else {
            for (const id of list) {
              const prev = ikBones.get(id);
              if (prev !== undefined) {
                this.err(
                  "E205",
                  bp,
                  `Bone "${id}" is already placed by the ik at index ${prev}.`,
                  "A bone can belong to one ik. Remove it from one of them.",
                );
              } else {
                ikBones.set(id, i);
              }
            }
          }
        }
        const tp = joinPointer(cp, "target");
        if (typeof c.target === "string") {
          if (c.target.includes("/")) {
            this.err("E193", tp, `Cannot target a node inside an instance ("${c.target}").`, "Target a node of this scope, or a point { x, y }.");
          } else if (!this.nodeMap.has(c.target) || this.boneRuns.has(c.target)) {
            const close = closestMatches(c.target, this.nodeMap.keys(), 3);
            this.err(
              "E112",
              tp,
              `Unknown target node "${c.target}".`,
              close.length > 0
                ? `Did you mean ${close.map((x) => `"${x}"`).join(", ")}?`
                : 'Name a node of this scope, or give a point: { "x": "pointer.x", "y": "pointer.y" }.',
            );
          } else if (list && list.length > 0) {
            // Inside its own chain: one of the bones, or anything under the first of them.
            let inside = list.includes(c.target);
            for (let cur: string | null | undefined = c.target, guard = 0; cur && !inside && guard < 4096; guard++) {
              cur = this.parentOf.get(cur);
              if (cur === list[0]) inside = true;
            }
            if (inside) {
              this.err(
                "E206",
                tp,
                `Target "${c.target}" is inside the chain it should place: it moves with "${list[0]}".`,
                `Move the target node out of "${list[0]}" (a sibling of the root bone works), or use a point { "x": …, "y": … }.`,
              );
            }
          }
        } else if (isPlainObject(c.target)) {
          this.checkUnknownKeys(c.target, IK_TARGET_KEYS, tp);
          this.validateExpression(c.target.x, joinPointer(tp, "x"), {});
          this.validateExpression(c.target.y, joinPointer(tp, "y"), {});
        } else {
          this.err(
            "E206",
            tp,
            'An ik needs a "target": a node id, or a point { "x": expr, "y": expr }.',
            'For the pointer use { "x": "pointer.x", "y": "pointer.y" }.',
          );
        }
        if (c.bend !== undefined && c.bend !== 1 && c.bend !== -1) {
          this.err("E103", joinPointer(cp, "bend"), `bend must be 1 or -1, got ${JSON.stringify(c.bend)}.`, "1 turns the second bone clockwise from the first, -1 the other way.");
        }
        if (c.spring !== undefined) this.checkSpring(c.spring, joinPointer(cp, "spring"), "ik");
        if (c.soften !== undefined) this.checkNum(c.soften, joinPointer(cp, "soften"), "ik.soften", { min: 0 });
      } else {
        if (list) {
          const run = this.isBoneRun(list);
          if (!run.ok) {
            this.err(
              "E207",
              bp,
              `"${list[run.index]}" is not a child bone of "${list[run.index - 1]}", so these bones are not a run.`,
              `A ${type} takes a run: each bone directly inside the one before it, listed root first.`,
            );
          }
        }
        if (type === "follow") {
          if (c.spring === undefined) {
            this.err("E103", joinPointer(cp, "spring"), 'A follow constraint requires a "spring".', 'Add e.g. "spring": { "stiffness": 90, "damping": 7 } (lower damping whips more).');
          } else {
            this.checkSpring(c.spring, joinPointer(cp, "spring"), "follow");
          }
          if (c.gain !== undefined) this.checkNum(c.gain, joinPointer(cp, "gain"), "follow.gain");
        } else {
          const ap = joinPointer(cp, "amp");
          if (Array.isArray(c.amp)) this.checkTuple2(c.amp, ap, "wave.amp");
          else this.checkNum(c.amp, ap, "wave.amp");
          this.checkNum(c.freq, joinPointer(cp, "freq"), "wave.freq", { min: 0 });
          if (c.spread !== undefined) this.checkNum(c.spread, joinPointer(cp, "spread"), "wave.spread");
          if (c.phase !== undefined) this.checkNum(c.phase, joinPointer(cp, "phase"), "wave.phase");
        }
      }
    }
  }

  validateParticle(raw: unknown, path: string, clipRefs: { clipId: string; path: string }[]): void {
    if (!isPlainObject(raw)) {
      this.err("E103", path, "emitter.particle must be a shape object (path, ellipse, or rect).", 'Provide e.g. { "type": "ellipse", "rx": 4, "ry": 4, "fill": "#fff" }.');
      return;
    }
    const type = raw.type;
    if (type !== "path" && type !== "ellipse" && type !== "rect") {
      this.err("E103", joinPointer(path, "type"), `emitter.particle.type must be "path", "ellipse", or "rect".`, 'Use "ellipse", "rect", or "path".');
      return;
    }
    const allowed =
      type === "path"
        ? PARTICLE_PATH_KEYS
        : type === "ellipse"
          ? PARTICLE_ELLIPSE_KEYS
          : PARTICLE_RECT_KEYS;
    this.checkUnknownKeys(raw, allowed, path);
    this.checkNodeBaseFields(raw, path, false);
    this.checkShapeStyleFields(raw, path);
    if (typeof raw.clip === "string") {
      clipRefs.push({ clipId: raw.clip, path: joinPointer(path, "clip") });
    }
    if (type === "path") {
      if (typeof raw.d !== "string") {
        this.err("E103", joinPointer(path, "d"), 'Particle path requires SVG string "d".', 'Provide "d": "M ...".');
      } else {
        const pr = parsePath(raw.d);
        if (!pr.ok) {
          const { message, hint } = formatPathError(pr);
          this.err("E115", joinPointer(path, "d"), message, hint);
        } else this.recordPathSegs(pr.segs, joinPointer(path, "d"));
      }
    } else if (type === "ellipse") {
      if (raw.cx !== undefined) this.checkNum(raw.cx, joinPointer(path, "cx"), "cx");
      if (raw.cy !== undefined) this.checkNum(raw.cy, joinPointer(path, "cy"), "cy");
      this.checkNum(raw.rx, joinPointer(path, "rx"), "rx", { min: 0 });
      this.checkNum(raw.ry, joinPointer(path, "ry"), "ry", { min: 0 });
    } else if (type === "rect") {
      if (raw.cx !== undefined) this.checkNum(raw.cx, joinPointer(path, "cx"), "cx");
      if (raw.cy !== undefined) this.checkNum(raw.cy, joinPointer(path, "cy"), "cy");
      this.checkNum(raw.width, joinPointer(path, "width"), "width", { min: 0 });
      this.checkNum(raw.height, joinPointer(path, "height"), "height", { min: 0 });
      if (raw.radius !== undefined) this.checkNum(raw.radius, joinPointer(path, "radius"), "radius", { min: 0 });
    }
  }

  /** Validate a property path and return its Node + PropKind if valid. */
  validatePropTarget(
    propPath: string,
    pointer: string,
  ): { node: Node; nodeId: string; prop: string; kind: "number" | "color" | "path" | "boolean" } | null {
    if (propPath.includes("/")) {
      this.err(
        "E193",
        pointer,
        `Cannot target node inside an instance ("${propPath}").`,
        "Clips, poses, and bindings cannot reach inside a component instance; drive it through its declared inputs.",
      );
      return null;
    }
    const parsed = parsePropPath(propPath);
    if (!parsed) {
      this.err(
        "E120",
        pointer,
        `Invalid property path "${propPath}".`,
        'Use "<nodeId>.<prop>", e.g. "head.rotation", "mouth.d", or "iris.stroke.width".',
      );
      return null;
    }
    const { nodeId, prop } = parsed;
    const node = this.nodeMap.get(nodeId);
    if (!node) {
      const close = closestMatches(nodeId, this.nodeMap.keys(), 3);
      const hint =
        close.length > 0
          ? `Did you mean ${close.map((c) => `"${c}.${prop}"`).join(", ")}?`
          : `Define a node with id "${nodeId}" in "nodes".`;
      this.err("E112", pointer, `Unknown node id "${nodeId}" in property path "${propPath}".`, hint);
      return null;
    }
    const kind = getPropKind(node, prop);
    if (!kind) {
      if (node.type === "bones") {
        const ids = this.boneRuns.get(nodeId) ?? [];
        this.err(
          "E120",
          pointer,
          `"${nodeId}" is a run of bones, not one node: it has no "${prop}".`,
          `Animate its bones, "${ids[0] ?? `${nodeId}1`}.${prop}" … "${ids[ids.length - 1] ?? `${nodeId}N`}.${prop}", or move the whole run with a "wave" or "follow" constraint.`,
        );
        return null;
      }
      const allowed = animatablePropsForNode(node);
      const close = closestMatch(prop, allowed);
      const closePart = close ? `Did you mean "${nodeId}.${close}"? ` : "";
      const bonePart =
        node.type === "bone" && (prop === "scale" || prop === "scaleX" || prop === "scaleY" || prop === "skewX")
          ? "A bone is rigid: put a group inside it to scale what it carries. "
          : node.type === "bone" && (prop === "tipX" || prop === "tipY" || prop === "from" || prop === "to")
            ? `"${prop}" can be read (in a sim "expect" or with value()) but not driven; rotate or move the bone instead. `
            : "";
      this.err(
        "E120",
        pointer,
        `Property "${prop}" is not animatable (or unknown) on ${node.type} node "${nodeId}".`,
        `${bonePart}${closePart}Animatable properties on ${node.type} "${nodeId}": ${allowed.join(", ")}.`,
      );
      return null;
    }
    if (prop === "fill" && hasGradientFill(node)) {
      this.err(
        "E120",
        pointer,
        `Cannot animate "${propPath}" as a solid color because "${nodeId}.fill" is a gradient.`,
        'Animate gradient parts instead: "fill.stops.<i>.color", "fill.stops.<i>.offset", "fill.x1|y1|x2|y2" (linear) or "fill.cx|cy|r|fx|fy" (radial).',
      );
      return null;
    }
    return { node, nodeId, prop, kind };
  }

  /** Validate a value assigned to a property path (handles E121, E113, E114, E115, E130). */
  validatePropValue(
    propPath: string,
    target: { node: Node; nodeId: string; prop: string; kind: "number" | "color" | "path" | "boolean" },
    value: unknown,
    pointer: string,
  ): PathSeg[] | null {
    switch (target.kind) {
      case "number":
        if (!this.isFiniteNum(value)) {
          this.err(
            "E121",
            pointer,
            `Property "${propPath}" expects a finite number, got ${typeof value}.`,
            `Set "${propPath}" to a numeric value.`,
          );
        } else if (Math.abs(value) > MAX_NUMBER_MAGNITUDE) {
          this.err(
            "E103",
            pointer,
            `Property "${propPath}" magnitude (${value}) exceeds limit (${MAX_NUMBER_MAGNITUDE}).`,
            `Keep numeric values within [-${MAX_NUMBER_MAGNITUDE}, ${MAX_NUMBER_MAGNITUDE}].`,
          );
        }
        return null;
      case "boolean":
        if (typeof value !== "boolean") {
          this.err(
            "E121",
            pointer,
            `Property "${propPath}" expects a boolean, got ${typeof value}.`,
            `Set "${propPath}" to true or false.`,
          );
        }
        return null;
      case "color":
        if (typeof value !== "string") {
          this.err(
            "E121",
            pointer,
            `Property "${propPath}" expects a solid color string, got ${typeof value}.`,
            'Use a solid color string like "#rrggbb", "rgba(...)", or "$paletteName".',
          );
          return null;
        }
        this.checkColor(value, pointer);
        return null;
      case "path": {
        if (typeof value !== "string") {
          this.err(
            "E121",
            pointer,
            `Property "${propPath}" expects an SVG path string, got ${typeof value}.`,
            'Provide an SVG path string structurally compatible with the base path.',
          );
          return null;
        }
        const pr = parsePath(value);
        if (!pr.ok) {
          const { message, hint } = formatPathError(pr);
          this.err("E115", pointer, message, hint);
          return null;
        }
        this.recordPathSegs(pr.segs, pointer);
        return pr.segs;
      }
    }
  }

  /** Validate an expression string + semantic references (E150, E151, E152, E112, E141, E142). */
  validateExpression(
    raw: unknown,
    pointer: string,
    opts: { allowStateVars?: boolean; allowRand?: boolean },
  ): ExprNode | null {
    if (typeof raw !== "string") {
      this.err("E103", pointer, `Expression must be a string, got ${typeof raw}.`, "Provide an expression string.");
      return null;
    }
    const pr = parseExpr(raw);
    if (!pr.ok) {
      const { message, hint } = formatExprError(pr.error);
      this.err(pr.error.code, pointer, message, hint);
      return null;
    }
    const numericInputs: string[] = [];
    for (const [k, def] of this.inputDefs) {
      if (def.type !== "string") numericInputs.push(k);
    }
    const errs = validateExprAst(pr.ast, {
      inputs: numericInputs,
      stringInputs: this.stringInputs,
      allowStateVars: opts.allowStateVars,
      allowRand: opts.allowRand,
    });
    for (const e of errs) {
      this.err(e.code, pointer, e.message, e.hint);
    }

    // Semantic checks on string arguments to is(), mix(), wx(), wy(), lookX(), lookY()
    walkExpr(pr.ast, (node) => {
      if (node.kind !== "call") return;
      if (node.name === "is" || node.name === "mix") {
        const layerArg = node.args[0];
        const stateArg = node.args[1];
        if (layerArg?.kind === "str") {
          const states = this.layerStates.get(layerArg.value);
          if (!states) {
            const close = closestMatches(layerArg.value, this.layerStates.keys(), 3);
            this.err(
              "E142",
              pointer,
              `Unknown layer "${layerArg.value}" in ${node.name}().`,
              close.length > 0
                ? `Did you mean ${close.map((c) => `"${c}"`).join(", ")}?`
                : `Defined layers: ${[...this.layerStates.keys()].join(", ") || "(none)"}.`,
            );
          } else if (stateArg?.kind === "str" && !states.has(stateArg.value)) {
            const close = closestMatches(stateArg.value, states, 3);
            this.err(
              "E141",
              pointer,
              `Unknown state "${stateArg.value}" in layer "${layerArg.value}" (inside ${node.name}()).`,
              close.length > 0
                ? `Did you mean ${close.map((c) => `"${c}"`).join(", ")}?`
                : `States in "${layerArg.value}": ${[...states].join(", ")}.`,
            );
          }
        }
      } else if (
        node.name === "wx" ||
        node.name === "wy" ||
        node.name === "lookX" ||
        node.name === "lookY" ||
        node.name === "aimX" ||
        node.name === "aimY"
      ) {
        const nodeArg = node.args[0];
        if (nodeArg?.kind === "str") {
          if (nodeArg.value.includes("/")) {
            this.err(
              "E193",
              pointer,
              `Cannot query node inside an instance ("${nodeArg.value}") in ${node.name}().`,
              `Target a node in the current scope instead of reaching inside a component instance.`,
            );
          } else if (!this.nodeMap.has(nodeArg.value)) {
            const close = closestMatches(nodeArg.value, this.nodeMap.keys(), 3);
            this.err(
              "E112",
              pointer,
              `Unknown node id "${nodeArg.value}" in ${node.name}().`,
              close.length > 0
                ? `Did you mean ${close.map((c) => `"${c}"`).join(", ")}?`
                : `Define a node with id "${nodeArg.value}" in "nodes".`,
            );
          }
        }
      } else if (node.name === "prop") {
        const pathArg = node.args[0];
        if (pathArg?.kind === "str") {
          if (pathArg.value.includes("/")) {
            this.err(
              "E193",
              pointer,
              `Cannot read property inside an instance ("${pathArg.value}") in prop().`,
              "Drive components through their inputs rather than reading internal properties.",
            );
          } else {
            const parsed = parsePropPath(pathArg.value);
            const targetNode = parsed ? this.nodeMap.get(parsed.nodeId) : undefined;
            const kind = targetNode && parsed ? getPropKind(targetNode, parsed.prop) : undefined;
            if (!parsed || !targetNode || kind !== "number") {
              this.err(
                "E152",
                pointer,
                `prop("${pathArg.value}") must reference a known numeric property path.`,
                'Pass a numeric "<nodeId>.<prop>" path such as prop("head.rotation").',
              );
            }
          }
        }
      }
    });

    return pr.ast;
  }

  /** Resolve an action input target: either a local input or `instanceId.inputName` (SPEC §21). */
  resolveActionInput(
    targetName: string,
    pointer: string,
    actionKind: "fire" | "toggle" | "set",
  ): InputDef | null {
    if (targetName.includes("/")) {
      this.err(
        "E193",
        pointer,
        `Cannot address nested instance input "${targetName}" directly in ${actionKind} action.`,
        'Only direct child instances may be driven via "<instanceId>.<inputName>".',
      );
      return null;
    }
    if (targetName.includes(".")) {
      const parts = targetName.split(".");
      if (parts.length !== 2 || !parts[0] || !parts[1]) {
        this.err(
          "E193",
          pointer,
          `Invalid instance input target "${targetName}" in ${actionKind} action.`,
          'Use "<instanceId>.<inputName>", e.g. "s1.on".',
        );
        return null;
      }
      const [instId, childInName] = parts;
      const instNode = this.nodeMap.get(instId);
      if (!instNode || instNode.type !== "instance") {
        this.err(
          "E193",
          pointer,
          `Unknown instance "${instId}" in ${actionKind} action target "${targetName}".`,
          'Target an "instance" node in the current scope using "<instanceId>.<inputName>".',
        );
        return null;
      }
      const compInputs = this.compInputDefs.get(instNode.of);
      if (!compInputs) {
        // Component itself was already flagged with E190
        return null;
      }
      const def = compInputs.get(childInName);
      if (!def) {
        const close = closestMatches(childInName, compInputs.keys(), 3);
        this.err(
          "E193",
          pointer,
          `Unknown input "${childInName}" on instance "${instId}" (component "${instNode.of}").`,
          close.length > 0
            ? `Did you mean ${close.map((c) => `"${instId}.${c}"`).join(", ")}?`
            : `Define "${childInName}" in component "${instNode.of}"'s machine.inputs.`,
        );
        return null;
      }
      return def;
    }

    const def = this.inputDefs.get(targetName);
    if (!def) {
      const close = closestMatches(targetName, this.inputDefs.keys(), 3);
      this.err(
        "E143",
        pointer,
        `Unknown input "${targetName}" in ${actionKind} action.`,
        close.length > 0
          ? `Did you mean ${close.map((c) => `"${c}"`).join(", ")}?`
          : actionKind === "fire"
            ? `Define "${targetName}" with { "type": "trigger" } in machine.inputs.`
            : actionKind === "toggle"
              ? `Define "${targetName}" with { "type": "bool" } in machine.inputs.`
              : `Define "${targetName}" in machine.inputs.`,
      );
      return null;
    }
    return def;
  }

  validateActions(raw: unknown, path: string): void {
    if (!Array.isArray(raw)) {
      this.err("E103", path, "Actions must be an array.", 'Use an array of action objects like [{ "fire": "blink" }].');
      return;
    }
    for (let i = 0; i < raw.length; i++) {
      const ap = joinPointer(path, i);
      const act = raw[i];
      if (!isPlainObject(act)) {
        this.err("E103", ap, "Action must be an object.", 'Use { "fire": ... }, { "set": ... }, { "toggle": ... }, or { "emit": ... }.');
        continue;
      }
      const keys = Object.keys(act);
      if ("fire" in act) {
        this.checkUnknownKeys(act, ["fire"], ap);
        if (typeof act.fire !== "string") {
          this.err("E103", joinPointer(ap, "fire"), "fire target must be a trigger name string.", 'Set "fire" to a trigger input name.');
        } else {
          const def = this.resolveActionInput(act.fire, joinPointer(ap, "fire"), "fire");
          if (def && def.type !== "trigger") {
            this.err(
              "E144",
              joinPointer(ap, "fire"),
              `Action "fire" requires a trigger input, but "${act.fire}" has type "${def.type}".`,
              def.type === "bool"
                ? `Use { "set": { "${act.fire}": true } } or { "toggle": "${act.fire}" } instead.`
                : def.type === "string"
                  ? `Use { "set": { "${act.fire}": "..." } } instead.`
                  : `Use { "set": { "${act.fire}": 1 } } instead.`,
            );
          }
        }
      } else if ("toggle" in act) {
        this.checkUnknownKeys(act, ["toggle"], ap);
        if (typeof act.toggle !== "string") {
          this.err("E103", joinPointer(ap, "toggle"), "toggle target must be a bool input name.", 'Set "toggle" to a bool input name.');
        } else {
          const def = this.resolveActionInput(act.toggle, joinPointer(ap, "toggle"), "toggle");
          if (def && def.type !== "bool") {
            this.err(
              "E144",
              joinPointer(ap, "toggle"),
              `Action "toggle" requires a bool input, but "${act.toggle}" has type "${def.type}".`,
              def.type === "trigger"
                ? `Use { "fire": "${act.toggle}" } for trigger inputs.`
                : `Use { "set": { "${act.toggle}": ... } } for ${def.type} inputs.`,
            );
          }
        }
      } else if ("set" in act) {
        this.checkUnknownKeys(act, ["set"], ap);
        if (!isPlainObject(act.set)) {
          this.err("E103", joinPointer(ap, "set"), 'Action "set" must be an object mapping input names to values/expressions.', 'Use { "set": { "mood": 1 } }.');
        } else {
          for (const [inName, val] of Object.entries(act.set)) {
            const vp = joinPointer(ap, "set", inName);
            const def = this.resolveActionInput(inName, vp, "set");
            if (!def) continue;
            if (def.type === "trigger") {
              this.err(
                "E144",
                vp,
                `Cannot "set" trigger input "${inName}".`,
                `Use { "fire": "${inName}" } to fire a trigger.`,
              );
              continue;
            }
            if (def.type === "string") {
              if (typeof val !== "string") {
                this.err(
                  "E144",
                  vp,
                  `String input "${inName}" cannot be set to ${typeof val}.`,
                  `Use a literal string value like "Saved".`,
                );
              }
            } else if (typeof val === "string") {
              this.validateExpression(val, vp, { allowRand: true });
            } else if (def.type === "bool") {
              if (typeof val !== "boolean") {
                this.err(
                  "E144",
                  vp,
                  `Bool input "${inName}" cannot be set to ${typeof val}.`,
                  `Use true, false, or an expression string.`,
                );
              }
            } else if (def.type === "number") {
              if (!this.isFiniteNum(val)) {
                this.err(
                  "E144",
                  vp,
                  `Number input "${inName}" cannot be set to ${typeof val}.`,
                  `Use a finite number or an expression string.`,
                );
              }
            }
          }
        }
      } else if ("emit" in act) {
        this.checkUnknownKeys(act, ["emit", "data"], ap);
        if (typeof act.emit !== "string" || act.emit.length === 0) {
          this.err("E103", joinPointer(ap, "emit"), 'Action "emit" must be a non-empty event name string.', 'Use { "emit": "eventName" }.');
        }
      } else {
        const badKey = keys[0];
        const close = badKey ? closestMatch(badKey, ["fire", "set", "toggle", "emit"]) : undefined;
        this.err(
          badKey ? "E102" : "E103",
          badKey ? joinPointer(ap, badKey) : ap,
          badKey ? `Unknown action key "${badKey}".` : "Action object is empty.",
          `${close ? `Did you mean "${close}"? ` : ""}Allowed action forms: { fire }, { set }, { toggle }, { emit, data? }.`,
        );
      }
    }
  }
}

// ─────────────────────────── Normalization ───────────────────────────

function normalizeStroke(s: Stroke | null | undefined): Stroke | null | undefined {
  if (s === undefined) return undefined;
  if (s === null) return null;
  return {
    color: s.color,
    width: s.width,
    cap: s.cap ?? "butt",
    join: s.join ?? "miter",
    ...(s.dash ? { dash: [...s.dash] } : {}),
    ...(s.dashOffset !== undefined ? { dashOffset: s.dashOffset } : {}),
    ...(s.trimStart !== undefined ? { trimStart: s.trimStart } : {}),
    ...(s.trimEnd !== undefined ? { trimEnd: s.trimEnd } : {}),
    ...(s.trimOffset !== undefined ? { trimOffset: s.trimOffset } : {}),
  };
}

function normalizePaint(p: Paint | null | undefined): Paint | null | undefined {
  if (p === undefined || p === null || typeof p === "string") return p;
  if (p.type === "linear") {
    return {
      type: "linear",
      x1: p.x1,
      y1: p.y1,
      x2: p.x2,
      y2: p.y2,
      stops: p.stops.map((st) => ({ offset: st.offset, color: st.color })),
    };
  }
  return {
    type: "radial",
    cx: p.cx,
    cy: p.cy,
    r: p.r,
    fx: p.fx ?? p.cx,
    fy: p.fy ?? p.cy,
    stops: p.stops.map((st) => ({ offset: st.offset, color: st.color })),
  };
}

function normalizeNodeBase(
  n: Omit<Node, "id"> & { id?: string },
  includeId = true,
): Record<string, unknown> {
  const base: Record<string, unknown> = {
    x: n.x ?? 0,
    y: n.y ?? 0,
    rotation: n.rotation ?? 0,
    scaleX: n.scaleX ?? 1,
    scaleY: n.scaleY ?? 1,
    skewX: n.skewX ?? 0,
    origin: n.origin ? [n.origin[0], n.origin[1]] : [0, 0],
    opacity: n.opacity ?? 1,
    visible: n.visible ?? true,
  };
  if (includeId && n.id !== undefined) base.id = n.id;
  if (n.clip !== undefined) base.clip = n.clip;
  if (n.blend !== undefined) base.blend = n.blend;
  if (n.note !== undefined) base.note = n.note;
  return base;
}

function normalizeShapeFields(
  n: ShapeNode | TextNode | EmitterNode["particle"],
  includeFillRule = true,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (n.fill !== undefined) out.fill = normalizePaint(n.fill);
  if (n.stroke !== undefined) out.stroke = normalizeStroke(n.stroke);
  if (includeFillRule) {
    out.fillRule = ("fillRule" in n ? n.fillRule : undefined) ?? "nonzero";
  }
  if (n.shadow !== undefined) {
    out.shadow = {
      color: n.shadow.color,
      blur: n.shadow.blur,
      x: n.shadow.x ?? 0,
      y: n.shadow.y ?? 0,
    };
  }
  return out;
}

/** `bones` lists name runs by their id; a normalised document names every bone. */
type RunMap = ReadonlyMap<string, string[]>;

function normalizeSpring(sp: NonNullable<Binding["spring"]>): NonNullable<Binding["spring"]> {
  return "smooth" in sp
    ? { smooth: sp.smooth }
    : { stiffness: sp.stiffness, damping: sp.damping, mass: sp.mass ?? 1 };
}

function normalizeSkin(skin: Skin, runs: RunMap): Skin {
  return {
    bones: expandBoneList(skin.bones, runs),
    ...(skin.falloff !== undefined ? { falloff: skin.falloff } : {}),
    ...(skin.detail !== undefined ? { detail: skin.detail } : {}),
    ...(skin.weights !== undefined ? { weights: skin.weights.map((row) => [...row]) } : {}),
  };
}

function normalizeConstraint(c: Constraint, runs: RunMap): Constraint {
  const bones = expandBoneList(c.bones, runs);
  const common = {
    mix: c.mix ?? 1,
    ...(c.note !== undefined ? { note: c.note } : {}),
  };
  if (c.type === "ik") {
    return {
      type: "ik",
      bones,
      target: typeof c.target === "string" ? c.target : { x: c.target.x, y: c.target.y },
      ...(c.bend !== undefined ? { bend: c.bend } : {}),
      ...(c.spring ? { spring: normalizeSpring(c.spring) } : {}),
      soften: c.soften ?? 0,
      ...common,
    };
  }
  if (c.type === "follow") {
    return { type: "follow", bones, spring: normalizeSpring(c.spring), gain: c.gain ?? 1, ...common };
  }
  return {
    type: "wave",
    bones,
    amp: Array.isArray(c.amp) ? [c.amp[0], c.amp[1]] : c.amp,
    freq: c.freq,
    spread: c.spread ?? 1 / bones.length,
    phase: c.phase ?? 0,
    ...common,
  };
}

/** Nodes must already be through `expandBoneNodes`: no runs left, every bone with its `from`. */
function normalizeNode(n: Node, runs: RunMap): Node {
  if (n.type === "bone" || n.type === "bones") {
    const b = n as BoneNode;
    return {
      type: "bone",
      id: b.id,
      from: b.from ? [b.from[0], b.from[1]] : [0, 0],
      to: [b.to[0], b.to[1]],
      children: (b.children ?? []).map((c) => normalizeNode(c, runs)),
      x: b.x ?? 0,
      y: b.y ?? 0,
      rotation: b.rotation ?? 0,
      opacity: b.opacity ?? 1,
      visible: b.visible ?? true,
      ...(b.clip !== undefined ? { clip: b.clip } : {}),
      ...(b.note !== undefined ? { note: b.note } : {}),
    } as BoneNode;
  }
  const base = normalizeNodeBase(n);
  if (n.type === "group") {
    return {
      ...base,
      type: "group",
      children: (n as GroupNode).children.map((c) => normalizeNode(c, runs)),
    } as GroupNode;
  }
  if (n.type === "instance") {
    const inst = n as InstanceNode;
    let normInputs: Record<string, number | boolean | string> | undefined;
    if (inst.inputs !== undefined) {
      normInputs = nullDict<number | boolean | string>();
      for (const [k, val] of Object.entries(inst.inputs)) normInputs[k] = val;
    }
    return {
      ...base,
      type: "instance",
      of: inst.of,
      ...(normInputs !== undefined ? { inputs: normInputs } : {}),
    } as InstanceNode;
  }
  if (n.type === "path") {
    return {
      ...base,
      ...normalizeShapeFields(n),
      type: "path",
      d: n.d,
      ...(n.skin !== undefined ? { skin: normalizeSkin(n.skin, runs) } : {}),
    } as PathNode;
  }
  if (n.type === "ellipse") {
    return {
      ...base,
      ...normalizeShapeFields(n),
      type: "ellipse",
      cx: n.cx ?? 0,
      cy: n.cy ?? 0,
      rx: n.rx,
      ry: n.ry,
    } as Node;
  }
  if (n.type === "rect") {
    return {
      ...base,
      ...normalizeShapeFields(n),
      type: "rect",
      cx: n.cx ?? 0,
      cy: n.cy ?? 0,
      width: n.width,
      height: n.height,
      radius: n.radius ?? 0,
    } as Node;
  }
  if (n.type === "text") {
    const at: [number, number] = n.at ? [n.at[0], n.at[1]] : [0, 0];
    return {
      ...base,
      origin: n.origin ? [n.origin[0], n.origin[1]] : [at[0], at[1]],
      ...normalizeShapeFields(n, false),
      type: "text",
      text: n.text,
      font: n.font,
      size: n.size,
      at,
      align: n.align ?? "left",
      letterSpacing: n.letterSpacing ?? 0,
      lineHeight: n.lineHeight ?? 1.2,
      ...(n.maxWidth !== undefined ? { maxWidth: n.maxWidth } : {}),
    } as TextNode;
  }
  const em = n as EmitterNode;
  const p = em.particle;
  const pBase = normalizeNodeBase(p as Omit<Node, "id">, false);
  let normParticle: EmitterNode["particle"];
  if (p.type === "path") {
    normParticle = { ...pBase, ...normalizeShapeFields(p), type: "path", d: p.d } as Omit<PathNode, "id">;
  } else if (p.type === "ellipse") {
    normParticle = {
      ...pBase,
      ...normalizeShapeFields(p),
      type: "ellipse",
      cx: p.cx ?? 0,
      cy: p.cy ?? 0,
      rx: p.rx,
      ry: p.ry,
    } as EmitterNode["particle"];
  } else {
    normParticle = {
      ...pBase,
      ...normalizeShapeFields(p),
      type: "rect",
      cx: p.cx ?? 0,
      cy: p.cy ?? 0,
      width: p.width,
      height: p.height,
      radius: p.radius ?? 0,
    } as EmitterNode["particle"];
  }
  return {
    ...base,
    type: "emitter",
    particle: normParticle,
    rate: em.rate ?? 0,
    max: em.max ?? 64,
    life: Array.isArray(em.life) ? [em.life[0], em.life[1]] : em.life,
    speed: em.speed === undefined ? 0 : Array.isArray(em.speed) ? [em.speed[0], em.speed[1]] : em.speed,
    angle: em.angle === undefined ? 0 : Array.isArray(em.angle) ? [em.angle[0], em.angle[1]] : em.angle,
    spawnX: em.spawnX === undefined ? 0 : Array.isArray(em.spawnX) ? [em.spawnX[0], em.spawnX[1]] : em.spawnX,
    spawnY: em.spawnY === undefined ? 0 : Array.isArray(em.spawnY) ? [em.spawnY[0], em.spawnY[1]] : em.spawnY,
    gravity: em.gravity ? [em.gravity[0], em.gravity[1]] : [0, 0],
    drag: em.drag ?? 0,
    spin: em.spin === undefined ? 0 : Array.isArray(em.spin) ? [em.spin[0], em.spin[1]] : em.spin,
    scaleOverLife: em.scaleOverLife ? [em.scaleOverLife[0], em.scaleOverLife[1]] : [1, 1],
    opacityOverLife: em.opacityOverLife ? [em.opacityOverLife[0], em.opacityOverLife[1]] : [1, 0],
    ...(em.colors ? { colors: [...em.colors] } : {}),
  } as EmitterNode;
}

function normalizeAction(a: Action): Action {
  if ("set" in a) {
    const s = nullDict<number | boolean | string>();
    for (const [k, v] of Object.entries(a.set)) s[k] = v;
    return { set: s };
  }
  return { ...a };
}

function normalizeSceneBody(raw: {
  nodes: Node[];
  poses?: Record<string, Pose>;
  clips?: Record<string, Clip>;
  machine?: Machine;
  bindings?: Binding[];
  constraints?: Constraint[];
}): Pick<ComponentDef, "nodes" | "poses" | "clips" | "machine" | "bindings" | "constraints"> {
  const runs = collectBoneRuns(raw.nodes);
  const out: Pick<ComponentDef, "nodes" | "poses" | "clips" | "machine" | "bindings" | "constraints"> = {
    nodes: expandBoneNodes(raw.nodes).map((n) => normalizeNode(n, runs)),
  };

  if (raw.poses !== undefined) {
    const poses = nullDict<Pose>();
    for (const [k, p] of Object.entries(raw.poses)) {
      const np = nullDict<Value | string | undefined>();
      for (const [pk, pv] of Object.entries(p)) np[pk] = pv;
      poses[k] = np as Pose;
    }
    out.poses = poses;
  }

  if (raw.clips !== undefined) {
    const clips = nullDict<Clip>();
    for (const [k, c] of Object.entries(raw.clips)) {
      const nc: Clip = {
        duration: c.duration,
        loop: c.loop ?? "loop",
      };
      if (c.tracks !== undefined) {
        const tracks = nullDict<Keyframe[] | Value>();
        for (const [tp, tv] of Object.entries(c.tracks)) {
          tracks[tp] = Array.isArray(tv)
            ? tv.map((kf) => ({ t: kf.t, v: kf.v, ease: kf.ease ?? "inOutSine" }))
            : tv;
        }
        nc.tracks = tracks;
      }
      if (c.poses !== undefined) {
        nc.poses = c.poses.map((pk) => ({ t: pk.t, pose: pk.pose, ease: pk.ease ?? "inOutSine" }));
      }
      if (c.osc !== undefined) {
        const osc = nullDict<Osc | Osc[]>();
        for (const [op, ov] of Object.entries(c.osc)) {
          const normOsc = (o: Osc): Osc => ({
            wave: o.wave ?? "sine",
            amp: o.amp,
            freq: o.freq,
            phase: o.phase ?? 0,
            bias: o.bias ?? 0,
          });
          osc[op] = Array.isArray(ov) ? ov.map(normOsc) : normOsc(ov);
        }
        nc.osc = osc;
      }
      if (c.oscEnvelope !== undefined) {
        nc.oscEnvelope = { in: c.oscEnvelope.in ?? 0, out: c.oscEnvelope.out ?? 0 };
      }
      if (c.events !== undefined) {
        nc.events = c.events.map((ev) => ({ ...ev }));
      }
      if (c.note !== undefined) nc.note = c.note;
      clips[k] = nc;
    }
    out.clips = clips;
  }

  if (raw.machine !== undefined) {
    let normInputs: Record<string, InputDef> | undefined;
    if (raw.machine.inputs !== undefined) {
      normInputs = nullDict<InputDef>();
      for (const [k, def] of Object.entries(raw.machine.inputs)) {
        if (def.type === "bool") normInputs[k] = { ...def, default: def.default ?? false };
        else if (def.type === "number") normInputs[k] = { ...def, default: def.default ?? 0 };
        else if (def.type === "string") {
          normInputs[k] = {
            ...def,
            default: def.default ?? "",
            maxLength: def.maxLength ?? DEFAULT_STRING_MAX_LENGTH,
          };
        } else normInputs[k] = { ...def };
      }
    }
    const m: Machine = {
      ...(normInputs !== undefined ? { inputs: normInputs } : {}),
      layers: raw.machine.layers.map((l): Layer => {
        const normStates = nullDict<State>();
        for (const [sn, st] of Object.entries(l.states)) {
          normStates[sn] = {
            ...st,
            speed: st.speed ?? 1,
            ...(st.blend ? { blend: { input: st.blend.input, clips: st.blend.clips.map((bc) => ({ ...bc })) } } : {}),
            ...(st.onEnter ? { onEnter: st.onEnter.map(normalizeAction) } : {}),
            ...(st.onExit ? { onExit: st.onExit.map(normalizeAction) } : {}),
          };
        }
        return {
          name: l.name,
          mode: l.mode ?? "override",
          initial: l.initial,
          states: normStates,
          ...(l.transitions !== undefined
            ? {
                transitions: l.transitions.map((tr): Transition => ({
                  ...tr,
                  duration: tr.duration ?? 0.2,
                  ease: tr.ease ?? "inOutSine",
                })),
              }
            : {}),
        };
      }),
      ...(raw.machine.listeners !== undefined
        ? {
            listeners: raw.machine.listeners.map((ls): Listener => ({
              ...ls,
              do: ls.do.map(normalizeAction),
            })),
          }
        : {}),
    };
    out.machine = m;
  }

  if (raw.bindings !== undefined) {
    out.bindings = raw.bindings.map((b): Binding => ({
      ...b,
      mode: b.mode ?? "add",
      ...(b.spring
        ? {
            spring:
              "smooth" in b.spring
                ? { smooth: b.spring.smooth }
                : { stiffness: b.spring.stiffness, damping: b.spring.damping, mass: b.spring.mass ?? 1 },
          }
        : {}),
      ...(b.clamp ? { clamp: [b.clamp[0], b.clamp[1]] } : {}),
    }));
  }

  if (raw.constraints !== undefined) {
    out.constraints = raw.constraints.map((c) => normalizeConstraint(c, runs));
  }

  return out;
}

function normalizeDoc(raw: WispDoc): WispDoc {
  let normPalette: Record<string, Color> | undefined;
  if (raw.palette !== undefined) {
    normPalette = nullDict<Color>();
    for (const [k, val] of Object.entries(raw.palette)) normPalette[k] = val;
  }
  let normFonts: Record<string, { data: string }> | undefined;
  if (raw.fonts !== undefined) {
    normFonts = nullDict<{ data: string }>();
    for (const [k, val] of Object.entries(raw.fonts)) normFonts[k] = { data: val.data };
  }
  let normComponents: Record<string, ComponentDef> | undefined;
  if (raw.components !== undefined) {
    normComponents = nullDict<ComponentDef>();
    for (const [k, comp] of Object.entries(raw.components)) {
      normComponents[k] = {
        ...normalizeSceneBody(comp),
        ...(comp.note !== undefined ? { note: comp.note } : {}),
      };
    }
  }

  return {
    wisp: "0.1",
    name: raw.name,
    ...(raw.description !== undefined ? { description: raw.description } : {}),
    artboard: {
      width: raw.artboard.width,
      height: raw.artboard.height,
      background: raw.artboard.background ?? null,
    },
    ...(normPalette !== undefined ? { palette: normPalette } : {}),
    ...(normComponents !== undefined ? { components: normComponents } : {}),
    ...(normFonts !== undefined ? { fonts: normFonts } : {}),
    ...normalizeSceneBody(raw),
  };
}

// ─────────────────────────── Public parse() ───────────────────────────

export function parse(input: string | unknown): ParseResult {
  const v = new Validator();
  let raw: unknown = input;

  if (typeof input === "string") {
    const bytes = input.length * 3 <= MAX_DOC_BYTES ? input.length : utf8ByteLength(input);
    if (bytes > MAX_DOC_BYTES) {
      v.err(
        "E170",
        "",
        `Document size (${bytes} bytes) exceeds limit (${MAX_DOC_BYTES} bytes).`,
        "Reduce document size to at most 8 MiB of JSON.",
      );
      return { diagnostics: v.diagnostics };
    }
    try {
      raw = JSON.parse(input);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      v.err("E100", "", `Invalid JSON: ${msg}`, "Fix the JSON syntax error (check quotes, commas, and braces).");
      return { diagnostics: v.diagnostics };
    }
  }

  if (!isPlainObject(raw)) {
    v.err(
      "E100",
      "",
      `Document root must be a JSON object, got ${Array.isArray(raw) ? "array" : raw === null ? "null" : typeof raw}.`,
      'Wrap the document in a top-level JSON object with "wisp": "0.1", "name", "artboard", and "nodes".',
    );
    return { diagnostics: v.diagnostics };
  }

  // E101: wisp version
  if (raw.wisp !== "0.1") {
    v.err(
      "E101",
      "/wisp",
      raw.wisp === undefined
        ? 'Missing required "wisp" version field.'
        : `Unsupported wisp version ${JSON.stringify(raw.wisp)} (expected "0.1").`,
      'Set top-level "wisp": "0.1".',
    );
  }

  v.checkUnknownKeys(raw, ROOT_KEYS, "");

  // name
  if (typeof raw.name !== "string" || raw.name.trim().length === 0) {
    v.err("E103", "/name", 'Required field "name" must be a non-empty string.', 'Set "name" to a short title for the animation.');
  }
  if (raw.description !== undefined && typeof raw.description !== "string") {
    v.err("E103", "/description", '"description" must be a string.', 'Set "description" to a plain text description.');
  }

  // palette (validate early so colors everywhere can resolve $name)
  if (raw.palette !== undefined) {
    if (!isPlainObject(raw.palette)) {
      v.err("E103", "/palette", '"palette" must be an object mapping names to color strings.', 'Use e.g. "palette": { "skin": "#ffd7c2" }.');
    } else {
      const pal: Record<string, string> = {};
      for (const [k, val] of Object.entries(raw.palette)) {
        if (typeof val === "string") pal[k] = val;
      }
      v.palette = pal;
      for (const [k, val] of Object.entries(raw.palette)) {
        v.checkColor(val, joinPointer("/palette", k));
      }
    }
  }

  // artboard
  if (!isPlainObject(raw.artboard)) {
    v.err("E103", "/artboard", 'Required field "artboard" must be an object.', 'Add "artboard": { "width": 400, "height": 400 }.');
  } else {
    v.checkUnknownKeys(raw.artboard, ARTBOARD_KEYS, "/artboard");
    v.checkNum(raw.artboard.width, "/artboard/width", "artboard.width", { gt: 0 });
    v.checkNum(raw.artboard.height, "/artboard/height", "artboard.height", { gt: 0 });
    if (raw.artboard.background !== undefined && raw.artboard.background !== null) {
      v.checkColor(raw.artboard.background, "/artboard/background");
    }
  }

  // fonts (SPEC §18, must precede nodes so text nodes can validate font keys)
  if (raw.fonts !== undefined) {
    if (!isPlainObject(raw.fonts)) {
      v.err("E103", "/fonts", '"fonts" must be an object mapping font names to { data }.', 'Use "fonts": { "ui": { "data": "<base64 ttf>" } }.');
    } else {
      for (const [fontName, fontRaw] of Object.entries(raw.fonts)) {
        const fp = joinPointer("/fonts", fontName);
        v.fontNames.add(fontName);
        if (!isPlainObject(fontRaw)) {
          v.err("E181", fp, `Font "${fontName}" must be an object with base64 "data".`, 'Use { "data": "<base64 TrueType font>" }.');
          continue;
        }
        v.checkUnknownKeys(fontRaw, FONT_KEYS, fp);
        if (typeof fontRaw.data !== "string" || fontRaw.data.trim().length === 0) {
          v.err("E181", joinPointer(fp, "data"), `Font "${fontName}" is missing base64 "data".`, 'Embed a TrueType (.ttf) font with "wisp font embed".');
          continue;
        }
        const parsedFont = parseTrueTypeBase64(fontRaw.data);
        if (!parsedFont.ok) {
          v.err("E181", joinPointer(fp, "data"), `Invalid font "${fontName}": ${formatFontError(parsedFont)}`, "Embed a valid static TrueType (.ttf with glyf outlines) ≤ 2 MiB.");
        }
      }
    }
  }

  // Helper: validate a machine.inputs object and return its indexed defs
  const validateInputsBlock = (
    rawInputs: unknown,
    inputsPath: string,
  ): { inputDefs: Map<string, InputDef>; stringInputs: Set<string> } => {
    const inputDefs = new Map<string, InputDef>();
    const stringInputs = new Set<string>();
    if (!isPlainObject(rawInputs)) {
      v.err("E103", inputsPath, '"machine.inputs" must be an object.', 'Map input names to { "type": "bool" | "number" | "trigger" | "string" }.');
      return { inputDefs, stringInputs };
    }
    let stringInputCount = 0;
    let stringLimitReported = false;
    for (const [inName, inRaw] of Object.entries(rawInputs)) {
      const ip = joinPointer(inputsPath, inName);
      if (!ID_REGEX.test(inName)) {
        v.err("E111", ip, `Invalid input name "${inName}".`, "Input names must match /^[A-Za-z_][A-Za-z0-9_]*$/.");
      }
      if (!isPlainObject(inRaw)) {
        v.err("E103", ip, `Input "${inName}" must be an object.`, 'Use { "type": "bool" | "number" | "trigger" | "string" }.');
        continue;
      }
      if (inRaw.type === "bool") {
        v.checkUnknownKeys(inRaw, INPUT_BOOL_KEYS, ip);
        if (inRaw.default !== undefined && typeof inRaw.default !== "boolean") {
          v.err("E103", joinPointer(ip, "default"), "Bool input default must be a boolean.", "Use true or false.");
        }
        if (inRaw.note !== undefined && typeof inRaw.note !== "string") {
          v.err("E103", joinPointer(ip, "note"), "note must be a string.", "Use a string.");
        }
        inputDefs.set(inName, inRaw as unknown as InputDef);
      } else if (inRaw.type === "number") {
        v.checkUnknownKeys(inRaw, INPUT_NUM_KEYS, ip);
        if (inRaw.default !== undefined) v.checkNum(inRaw.default, joinPointer(ip, "default"), "default");
        if (inRaw.min !== undefined) v.checkNum(inRaw.min, joinPointer(ip, "min"), "min");
        if (inRaw.max !== undefined) v.checkNum(inRaw.max, joinPointer(ip, "max"), "max");
        if (inRaw.smooth !== undefined) {
          if (v.checkNum(inRaw.smooth, joinPointer(ip, "smooth"), "smooth") && (inRaw.smooth as number) <= 0) {
            v.err("E103", joinPointer(ip, "smooth"), "Input smooth time constant must be > 0.", "Use a positive number of seconds such as 0.12.");
          }
        }
        if (v.isFiniteNum(inRaw.min) && v.isFiniteNum(inRaw.max) && inRaw.min > inRaw.max) {
          v.err("E103", ip, `Input "${inName}" min (${inRaw.min}) > max (${inRaw.max}).`, "Ensure min <= max.");
        }
        if (inRaw.note !== undefined && typeof inRaw.note !== "string") {
          v.err("E103", joinPointer(ip, "note"), "note must be a string.", "Use a string.");
        }
        inputDefs.set(inName, inRaw as unknown as InputDef);
      } else if (inRaw.type === "trigger") {
        v.checkUnknownKeys(inRaw, INPUT_TRIG_KEYS, ip);
        if (inRaw.note !== undefined && typeof inRaw.note !== "string") {
          v.err("E103", joinPointer(ip, "note"), "note must be a string.", "Use a string.");
        }
        inputDefs.set(inName, inRaw as unknown as InputDef);
      } else if (inRaw.type === "string") {
        v.checkUnknownKeys(inRaw, INPUT_STRING_KEYS, ip);
        stringInputCount++;
        if (stringInputCount > MAX_STRING_INPUTS && !stringLimitReported) {
          stringLimitReported = true;
          v.err(
            "E170",
            inputsPath,
            `String input count (${stringInputCount}) exceeds limit (${MAX_STRING_INPUTS}).`,
            `Keep string inputs at or below ${MAX_STRING_INPUTS}.`,
          );
        }
        if (inRaw.default !== undefined && typeof inRaw.default !== "string") {
          v.err("E103", joinPointer(ip, "default"), "String input default must be a string.", 'Use a string such as "".');
        }
        if (inRaw.maxLength !== undefined) {
          const mp = joinPointer(ip, "maxLength");
          if (!v.isFiniteNum(inRaw.maxLength) || !Number.isInteger(inRaw.maxLength) || inRaw.maxLength < 1) {
            v.err("E103", mp, `String input maxLength must be an integer >= 1, got ${JSON.stringify(inRaw.maxLength)}.`, `Use an integer from 1 to ${MAX_STRING_LENGTH}.`);
          } else if (inRaw.maxLength > MAX_STRING_LENGTH) {
            v.err(
              "E170",
              mp,
              `String input "${inName}" maxLength (${inRaw.maxLength}) exceeds limit (${MAX_STRING_LENGTH}).`,
              `Keep string input maxLength at or below ${MAX_STRING_LENGTH} code points.`,
            );
          }
        }
        if (inRaw.note !== undefined && typeof inRaw.note !== "string") {
          v.err("E103", joinPointer(ip, "note"), "note must be a string.", "Use a string.");
        }
        inputDefs.set(inName, inRaw as unknown as InputDef);
        stringInputs.add(inName);
      } else {
        v.err("E103", joinPointer(ip, "type"), `Invalid input type ${JSON.stringify(inRaw.type)}.`, 'Use "bool", "number", "trigger", or "string".');
      }
    }
    return { inputDefs, stringInputs };
  };

  // Pass 1 for components: index component names & pre-validate their machine.inputs so instances and parent actions can check them
  const rawComponentsObj: Record<string, Record<string, unknown>> = nullDict();
  if (raw.components !== undefined) {
    if (!isPlainObject(raw.components)) {
      v.err("E103", "/components", '"components" must be an object mapping component names to component definitions.', 'Use "components": { "star": { "nodes": [...] } }.');
    } else {
      for (const [compName, compRaw] of Object.entries(raw.components)) {
        const cp = joinPointer("/components", compName);
        if (compName.length === 0) {
          v.err("E111", cp, "Component name must be a non-empty string.", 'Give each component a name like "star".');
          continue;
        }
        v.componentNames.add(compName);
        if (!isPlainObject(compRaw)) {
          v.err("E103", cp, `Component "${compName}" must be an object.`, 'Provide { "nodes": [...], "clips"?: ..., "machine"?: ... }.');
          continue;
        }
        v.checkUnknownKeys(compRaw, COMPONENT_KEYS, cp);
        if (compRaw.note !== undefined && typeof compRaw.note !== "string") {
          v.err("E103", joinPointer(cp, "note"), "note must be a string.", "Use a string for notes.");
        }
        rawComponentsObj[compName] = compRaw;
        if (isPlainObject(compRaw.machine) && compRaw.machine.inputs !== undefined) {
          const res = validateInputsBlock(compRaw.machine.inputs, joinPointer(cp, "machine", "inputs"));
          v.compInputDefs.set(compName, res.inputDefs);
          v.compStringInputs.set(compName, res.stringInputs);
        } else {
          v.compInputDefs.set(compName, new Map());
          v.compStringInputs.set(compName, new Set());
        }
      }
    }
  }

  interface ScopeSummary {
    nodeCount: number;
    nodeLimitReported: boolean;
    maxTreeDepth: number;
    instances: { of: string; path: string; depthInScope: number }[];
  }

  // Helper: validate a scene scope (either a component definition or the root document)
  const validateScope = (
    scopeRaw: Record<string, unknown>,
    basePath: string,
    prevalidatedInputs?: { inputDefs: Map<string, InputDef>; stringInputs: Set<string> },
  ): ScopeSummary => {
    v.resetScope();
    const sp = (...segs: (string | number)[]) => joinPointer(basePath, ...segs);

    // nodes
    const clipRefs: { clipId: string; path: string }[] = [];
    if (!Array.isArray(scopeRaw.nodes)) {
      v.err("E103", sp("nodes"), 'Required field "nodes" must be an array.', 'Add "nodes": [...] with at least one node.');
    } else {
      for (let i = 0; i < scopeRaw.nodes.length; i++) {
        v.validateNode(scopeRaw.nodes[i], sp("nodes", i), clipRefs);
      }
    }

    // Resolve clip references now that all nodes in this scope are indexed
    for (const ref of clipRefs) {
      if (ref.clipId.includes("/")) {
        v.err(
          "E193",
          ref.path,
          `Cannot clip with node inside an instance ("${ref.clipId}").`,
          `Reference a shape or text node in the same scope for "clip".`,
        );
        continue;
      }
      const target = v.nodeMap.get(ref.clipId);
      if (!target) {
        const close = closestMatches(ref.clipId, v.nodeMap.keys(), 3);
        v.err(
          "E112",
          ref.path,
          `Unknown clip node id "${ref.clipId}".`,
          close.length > 0
            ? `Did you mean ${close.map((c) => `"${c}"`).join(", ")}?`
            : `Reference an existing shape node (path, ellipse, or rect) id.`,
        );
      } else if (target.type !== "path" && target.type !== "ellipse" && target.type !== "rect" && target.type !== "text") {
        v.err(
          "E103",
          ref.path,
          `Clip target "${ref.clipId}" is a "${target.type}", but clip must reference a shape or text node.`,
          `Reference a "path", "ellipse", "rect", or "text" node id for "clip".`,
        );
      }
    }

    // skins (every node of the scope is indexed now)
    v.resolveSkins();

    // poses
    if (scopeRaw.poses !== undefined) {
      if (!isPlainObject(scopeRaw.poses)) {
        v.err("E103", sp("poses"), '"poses" must be an object mapping pose names to property maps.', 'Use "poses": { "smile": { "mouth.d": "..." } }.');
      } else {
        for (const name of Object.keys(scopeRaw.poses)) v.poseNames.add(name);
        for (const [poseName, poseRaw] of Object.entries(scopeRaw.poses)) {
          const pp = sp("poses", poseName);
          if (!isPlainObject(poseRaw)) {
            v.err("E103", pp, `Pose "${poseName}" must be an object.`, 'Map property paths like "head.rotation" to values.');
            continue;
          }
          for (const [key, val] of Object.entries(poseRaw)) {
            const kp = joinPointer(pp, key);
            if (key === "$extends") {
              if (typeof val !== "string") {
                v.err("E103", kp, '"$extends" must be a pose name string.', 'Set "$extends" to the name of another pose.');
              } else if (!v.poseNames.has(val)) {
                const close = closestMatches(val, v.poseNames, 3);
                v.err(
                  "E133",
                  kp,
                  `Unknown pose "${val}" in "$extends".`,
                  close.length > 0
                    ? `Did you mean ${close.map((c) => `"${c}"`).join(", ")}?`
                    : `Define pose "${val}" under "poses".`,
                );
              }
              continue;
            }
            const target = v.validatePropTarget(key, kp);
            if (target) {
              v.validatePropValue(key, target, val, kp);
            }
          }
        }

        // Resolve pose inheritance (detect cycles and flatten for clip/layer validation)
        const resolvePose = (name: string, stack: Set<string>): Record<string, Value> => {
          const cached = v.resolvedPoses.get(name);
          if (cached) return cached;
          const pObj = scopeRaw.poses && isPlainObject(scopeRaw.poses) && hasOwn(scopeRaw.poses, name) ? scopeRaw.poses[name] : undefined;
          if (!isPlainObject(pObj)) return nullDict<Value>();
          if (stack.has(name)) {
            v.err(
              "E133",
              sp("poses", name, "$extends"),
              `Circular "$extends" reference involving pose "${name}".`,
              `Break the "$extends" cycle between poses.`,
            );
            return nullDict<Value>();
          }
          stack.add(name);
          const merged = nullDict<Value>();
          if (typeof pObj.$extends === "string" && v.poseNames.has(pObj.$extends)) {
            const parent = resolvePose(pObj.$extends, stack);
            for (const [pk, pv] of Object.entries(parent)) merged[pk] = pv;
          }
          for (const [k, val] of Object.entries(pObj)) {
            if (k !== "$extends") merged[k] = val as Value;
          }
          stack.delete(name);
          v.resolvedPoses.set(name, merged);
          return merged;
        };
        const recordFillIntent = (
          map: Map<string, { kind: "solid" | "linear" | "radial" | "gradient"; minStops: number }>,
          propPath: string,
        ): void => {
          const parsed = parsePropPath(propPath);
          if (!parsed) return;
          const { nodeId, prop } = parsed;
          let kind: "solid" | "linear" | "radial" | "gradient" | null = null;
          let minStops = 0;
          if (prop === "fill") {
            kind = "solid";
          } else {
            const gp = parseGradientProp(prop);
            if (!gp) return;
            if (gp.kind === "linearCoord") kind = "linear";
            else if (gp.kind === "radialCoord") kind = "radial";
            else {
              kind = "gradient";
              minStops = gp.index + 1;
            }
          }
          const prev = map.get(nodeId);
          if (!prev) {
            map.set(nodeId, { kind, minStops });
          } else {
            const mergedKind = prev.kind === "gradient" ? kind : prev.kind;
            map.set(nodeId, { kind: mergedKind, minStops: Math.max(prev.minStops, minStops) });
          }
        };

        for (const name of v.poseNames) {
          const merged = resolvePose(name, new Set());
          const pStructs = new Map<string, string>();
          const pFills = new Map<string, { kind: "solid" | "linear" | "radial" | "gradient"; minStops: number }>();
          for (const [propPath, val] of Object.entries(merged)) {
            recordFillIntent(pFills, propPath);
            const parsed = parsePropPath(propPath);
            if (!parsed || parsed.prop !== "d" || typeof val !== "string") continue;
            const pr = parsePath(val);
            if (pr.ok) pStructs.set(propPath, pathStructure(pr.segs));
          }
          v.posePathStructs.set(name, pStructs);
          v.poseFillIntents.set(name, pFills);
        }
      }
    }

    // clips
    if (scopeRaw.clips !== undefined) {
      if (!isPlainObject(scopeRaw.clips)) {
        v.err("E103", sp("clips"), '"clips" must be an object mapping clip names to clip definitions.', 'Use "clips": { "idle": { "duration": 2, ... } }.');
      } else {
        for (const name of Object.keys(scopeRaw.clips)) v.clipNames.add(name);
        for (const [clipName, clipRaw] of Object.entries(scopeRaw.clips)) {
          const cp = sp("clips", clipName);
          if (!isPlainObject(clipRaw)) {
            v.err("E103", cp, `Clip "${clipName}" must be an object.`, 'Provide { "duration": 1, "tracks": { ... } }.');
            continue;
          }
          v.checkUnknownKeys(clipRaw, CLIP_KEYS, cp);
          const durOk = v.checkNum(clipRaw.duration, joinPointer(cp, "duration"), "clip.duration", { gt: 0 });
          const duration = durOk ? (clipRaw.duration as number) : Infinity;

          if (clipRaw.loop !== undefined && (typeof clipRaw.loop !== "string" || !LOOP_MODES.has(clipRaw.loop))) {
            v.err("E103", joinPointer(cp, "loop"), `Invalid loop mode ${JSON.stringify(clipRaw.loop)}.`, 'Use "loop", "once", or "pingpong".');
          }
          v.clipLoops.set(
            clipName,
            clipRaw.loop === "once" || clipRaw.loop === "pingpong" ? clipRaw.loop : "loop",
          );
          if (clipRaw.note !== undefined && typeof clipRaw.note !== "string") {
            v.err("E103", joinPointer(cp, "note"), "note must be a string.", "Use a string for notes.");
          }

          const driven = new Map<string, string>();
          v.clipDrivenProps.set(clipName, driven);
          const clipStructs = new Map<string, string>();
          v.clipPathStructs.set(clipName, clipStructs);
          const clipFills = new Map<string, { kind: "solid" | "linear" | "radial" | "gradient"; minStops: number }>();
          v.clipFillIntents.set(clipName, clipFills);

          const recordClipFill = (propPath: string): void => {
            const parsed = parsePropPath(propPath);
            if (!parsed) return;
            const { nodeId, prop } = parsed;
            let kind: "solid" | "linear" | "radial" | "gradient" | null = null;
            let minStops = 0;
            if (prop === "fill") kind = "solid";
            else {
              const gp = parseGradientProp(prop);
              if (!gp) return;
              if (gp.kind === "linearCoord") kind = "linear";
              else if (gp.kind === "radialCoord") kind = "radial";
              else {
                kind = "gradient";
                minStops = gp.index + 1;
              }
            }
            const prev = clipFills.get(nodeId);
            if (!prev) clipFills.set(nodeId, { kind, minStops });
            else {
              const mergedKind = prev.kind === "gradient" ? kind : prev.kind;
              clipFills.set(nodeId, { kind: mergedKind, minStops: Math.max(prev.minStops, minStops) });
            }
          };

          // tracks
          if (clipRaw.tracks !== undefined) {
            if (!isPlainObject(clipRaw.tracks)) {
              v.err("E103", joinPointer(cp, "tracks"), '"tracks" must be an object.', 'Map property paths to keyframe arrays or constant values.');
            } else {
              for (const [propPath, trackVal] of Object.entries(clipRaw.tracks)) {
                const tp = joinPointer(cp, "tracks", propPath);
                driven.set(propPath, tp);
                recordClipFill(propPath);
                const target = v.validatePropTarget(propPath, tp);
                if (Array.isArray(trackVal)) {
                  if (trackVal.length === 0) {
                    v.err("E103", tp, `Track "${propPath}" must have at least one keyframe.`, 'Provide keyframes [{ "t": 0, "v": ... }] or a constant value.');
                    continue;
                  }
                  if (trackVal.length > MAX_KEYFRAMES_PER_TRACK) {
                    v.err(
                      "E170",
                      tp,
                      `Track "${propPath}" has ${trackVal.length} keyframes, exceeding limit (${MAX_KEYFRAMES_PER_TRACK}).`,
                      `Reduce keyframes on "${propPath}" to at most ${MAX_KEYFRAMES_PER_TRACK}.`,
                    );
                    continue;
                  }
                  let prevT = -Infinity;
                  let firstPathSegs: PathSeg[] | null = null;
                  let firstPathStruct = "";
                  for (let i = 0; i < trackVal.length; i++) {
                    const kp = joinPointer(tp, i);
                    const kf = trackVal[i];
                    if (!isPlainObject(kf)) {
                      v.err("E103", kp, "Keyframe must be an object with t and v.", 'Use { "t": 0, "v": 10, "ease": "inOutSine" }.');
                      continue;
                    }
                    v.checkUnknownKeys(kf, KEYFRAME_KEYS, kp);
                    if (v.checkNum(kf.t, joinPointer(kp, "t"), "keyframe.t")) {
                      const t = kf.t as number;
                      if (t < 0 || t > duration) {
                        v.err(
                          "E131",
                          kp,
                          `Keyframe time ${t} is outside 0..${duration}.`,
                          `Keep keyframe "t" within [0, ${duration}].`,
                        );
                      } else if (t < prevT) {
                        v.err(
                          "E131",
                          kp,
                          `Keyframe time ${t} is out of order (follows ${prevT}).`,
                          `Sort keyframes by ascending "t".`,
                        );
                      }
                      prevT = t;
                    }
                    if (!("v" in kf)) {
                      v.err("E103", joinPointer(kp, "v"), 'Keyframe is missing required field "v".', 'Add "v" with the property value.');
                    } else if (target) {
                      const segs = v.validatePropValue(propPath, target, kf.v, joinPointer(kp, "v"));
                      if (segs) {
                        const st = pathStructure(segs);
                        if (!firstPathSegs) {
                          firstPathSegs = segs;
                          firstPathStruct = st;
                          clipStructs.set(propPath, st);
                        } else if (!arePathsMorphCompatible(firstPathSegs, segs)) {
                          v.err(
                            "E130",
                            joinPointer(kp, "v"),
                            `Path morph structure mismatch inside clip "${clipName}" on "${propPath}": key 0 "${firstPathStruct}" vs key ${i} "${st}".`,
                            `Make all keyframes on "${propPath}" normalize to the same M/L/C/Z sequence ("${firstPathStruct}").`,
                          );
                        }
                      }
                    }
                    if (kf.ease !== undefined) {
                      v.checkEase(kf.ease, joinPointer(kp, "ease"));
                    }
                  }
                } else if (target) {
                  const segs = v.validatePropValue(propPath, target, trackVal, tp);
                  if (segs) clipStructs.set(propPath, pathStructure(segs));
                }
              }
            }
          }

          // poses keys
          if (clipRaw.poses !== undefined) {
            if (!Array.isArray(clipRaw.poses)) {
              v.err("E103", joinPointer(cp, "poses"), '"poses" on a clip must be an array of pose keys.', 'Use [{ "t": 0, "pose": "poseName" }].');
            } else {
              let prevT = -Infinity;
              const poseKeyPathStructs = new Map<string, string>();
              for (let i = 0; i < clipRaw.poses.length; i++) {
                const pkp = joinPointer(cp, "poses", i);
                const pk = clipRaw.poses[i];
                if (!isPlainObject(pk)) {
                  v.err("E103", pkp, "Pose key must be an object.", 'Use { "t": 0, "pose": "poseName" }.');
                  continue;
                }
                v.checkUnknownKeys(pk, POSE_KEY_KEYS, pkp);
                if (v.checkNum(pk.t, joinPointer(pkp, "t"), "poseKey.t")) {
                  const t = pk.t as number;
                  if (t < 0 || t > duration) {
                    v.err("E131", pkp, `Pose key time ${t} is outside 0..${duration}.`, `Keep "t" within [0, ${duration}].`);
                  } else if (t < prevT) {
                    v.err("E131", pkp, `Pose key time ${t} is out of order (follows ${prevT}).`, 'Sort pose keys by ascending "t".');
                  }
                  prevT = t;
                }
                if (typeof pk.pose !== "string") {
                  v.err("E103", joinPointer(pkp, "pose"), 'Pose key requires string "pose".', 'Set "pose" to a defined pose name.');
                } else if (!v.poseNames.has(pk.pose)) {
                  const close = closestMatches(pk.pose, v.poseNames, 3);
                  v.err(
                    "E133",
                    joinPointer(pkp, "pose"),
                    `Unknown pose "${pk.pose}".`,
                    close.length > 0
                      ? `Did you mean ${close.map((c) => `"${c}"`).join(", ")}?`
                      : `Define "${pk.pose}" under "poses".`,
                  );
                } else {
                  const resolved = v.resolvedPoses.get(pk.pose);
                  if (resolved) {
                    for (const propPath of Object.keys(resolved)) {
                      if (!driven.has(propPath)) driven.set(propPath, pkp);
                    }
                  }
                  const pStructs = v.posePathStructs.get(pk.pose);
                  if (pStructs) {
                    for (const [propPath, st] of pStructs) {
                      if (clipRaw.tracks && isPlainObject(clipRaw.tracks) && hasOwn(clipRaw.tracks, propPath)) {
                        continue; // explicit track wins
                      }
                      const prevSt = poseKeyPathStructs.get(propPath);
                      if (prevSt === undefined) {
                        poseKeyPathStructs.set(propPath, st);
                        if (!clipStructs.has(propPath)) clipStructs.set(propPath, st);
                      } else if (prevSt !== st) {
                        v.err(
                          "E130",
                          pkp,
                          `Path morph structure mismatch inside clip "${clipName}" pose keys on "${propPath}": "${prevSt}" vs "${st}".`,
                          `Make poses in clip "${clipName}" share the same M/L/C/Z segment sequence on "${propPath}".`,
                        );
                      }
                    }
                  }
                }
                if (pk.ease !== undefined) {
                  v.checkEase(pk.ease, joinPointer(pkp, "ease"));
                }
              }
            }
          }

          // osc
          if (clipRaw.osc !== undefined) {
            if (!isPlainObject(clipRaw.osc)) {
              v.err("E103", joinPointer(cp, "osc"), '"osc" must be an object mapping property paths to oscillators.', 'Use { "head.y": { "amp": 4, "freq": 0.5 } }.');
            } else {
              for (const [propPath, oscRaw] of Object.entries(clipRaw.osc)) {
                const op = joinPointer(cp, "osc", propPath);
                driven.set(propPath, op);
                const target = v.validatePropTarget(propPath, op);
                if (target && target.kind !== "number") {
                  v.err(
                    "E146",
                    op,
                    `Oscillator cannot target non-numeric property "${propPath}" (type ${target.kind}).`,
                    "Oscillators only support numeric properties (x, y, rotation, scaleX, scaleY, scale, skewX, opacity, stroke.width, shape dimensions, rate).",
                  );
                }
                const list = Array.isArray(oscRaw) ? oscRaw : [oscRaw];
                for (let i = 0; i < list.length; i++) {
                  const itemPath = Array.isArray(oscRaw) ? joinPointer(op, i) : op;
                  const o = list[i];
                  if (!isPlainObject(o)) {
                    v.err("E103", itemPath, "Oscillator must be an object.", 'Use { "amp": 5, "freq": 1, "wave": "sine" }.');
                    continue;
                  }
                  v.checkUnknownKeys(o, OSC_KEYS, itemPath);
                  if (o.wave !== undefined && (typeof o.wave !== "string" || !OSC_WAVES.has(o.wave))) {
                    v.err("E103", joinPointer(itemPath, "wave"), `Invalid oscillator wave ${JSON.stringify(o.wave)}.`, 'Use "sine", "triangle", "square", "saw", or "noise".');
                  }
                  v.checkNum(o.amp, joinPointer(itemPath, "amp"), "osc.amp");
                  v.checkNum(o.freq, joinPointer(itemPath, "freq"), "osc.freq");
                  if (o.phase !== undefined) v.checkNum(o.phase, joinPointer(itemPath, "phase"), "osc.phase");
                  if (o.bias !== undefined) v.checkNum(o.bias, joinPointer(itemPath, "bias"), "osc.bias");
                }
              }
            }
          }

          // oscEnvelope
          if (clipRaw.oscEnvelope !== undefined) {
            const ep = joinPointer(cp, "oscEnvelope");
            if (!isPlainObject(clipRaw.oscEnvelope)) {
              v.err("E103", ep, '"oscEnvelope" must be an object.', 'Use { "in": 0.2, "out": 0.2 }.');
            } else {
              v.checkUnknownKeys(clipRaw.oscEnvelope, OSC_ENV_KEYS, ep);
              if (clipRaw.oscEnvelope.in !== undefined) {
                v.checkNum(clipRaw.oscEnvelope.in, joinPointer(ep, "in"), "oscEnvelope.in", { min: 0 });
              }
              if (clipRaw.oscEnvelope.out !== undefined) {
                v.checkNum(clipRaw.oscEnvelope.out, joinPointer(ep, "out"), "oscEnvelope.out", { min: 0 });
              }
            }
          }

          // events
          if (clipRaw.events !== undefined) {
            if (!Array.isArray(clipRaw.events)) {
              v.err("E103", joinPointer(cp, "events"), '"events" must be an array.', 'Use [{ "t": 0.5, "name": "step" }].');
            } else {
              for (let i = 0; i < clipRaw.events.length; i++) {
                const evp = joinPointer(cp, "events", i);
                const ev = clipRaw.events[i];
                if (!isPlainObject(ev)) {
                  v.err("E103", evp, "Clip event must be an object.", 'Use { "t": 0.5, "name": "eventName" }.');
                  continue;
                }
                v.checkUnknownKeys(ev, CLIP_EVENT_KEYS, evp);
                if (v.checkNum(ev.t, joinPointer(evp, "t"), "event.t")) {
                  if ((ev.t as number) < 0 || (ev.t as number) > duration) {
                    v.err("E131", evp, `Clip event time ${ev.t} is outside 0..${duration}.`, `Keep event "t" within [0, ${duration}].`);
                  }
                }
                if (typeof ev.name !== "string" || ev.name.length === 0) {
                  v.err("E103", joinPointer(evp, "name"), 'Clip event requires non-empty string "name".', 'Provide "name": "myEvent".');
                }
              }
            }
          }
        }
      }
    }

    // machine
    if (scopeRaw.machine !== undefined) {
      const mp = sp("machine");
      if (!isPlainObject(scopeRaw.machine)) {
        v.err("E103", mp, '"machine" must be an object.', 'Provide { "layers": [...], "inputs": { ... } }.');
      } else {
        v.checkUnknownKeys(scopeRaw.machine, MACHINE_KEYS, mp);

        // inputs
        if (prevalidatedInputs) {
          for (const [k, def] of prevalidatedInputs.inputDefs) v.inputDefs.set(k, def);
          for (const k of prevalidatedInputs.stringInputs) v.stringInputs.add(k);
        } else if (scopeRaw.machine.inputs !== undefined) {
          const res = validateInputsBlock(scopeRaw.machine.inputs, joinPointer(mp, "inputs"));
          for (const [k, def] of res.inputDefs) v.inputDefs.set(k, def);
          for (const k of res.stringInputs) v.stringInputs.add(k);
        }

        // index layers and states
        const layersPath = joinPointer(mp, "layers");
        if (!Array.isArray(scopeRaw.machine.layers)) {
          v.err("E103", layersPath, '"machine.layers" must be an array.', 'Provide at least one layer in "machine.layers".');
        } else {
          if (scopeRaw.machine.layers.length > MAX_LAYERS) {
            v.err(
              "E170",
              layersPath,
              `Layer count (${scopeRaw.machine.layers.length}) exceeds limit (${MAX_LAYERS}).`,
              `Keep state-machine layers at or below ${MAX_LAYERS}.`,
            );
          }
          const layerLimit = Math.min(scopeRaw.machine.layers.length, MAX_LAYERS);
          for (let i = 0; i < layerLimit; i++) {
            const l = scopeRaw.machine.layers[i];
            if (!isPlainObject(l)) continue;
            if (typeof l.name === "string" && l.name.length > 0) {
              if (v.layerStates.has(l.name)) {
                v.err(
                  "E110",
                  joinPointer(layersPath, i, "name"),
                  `Duplicate layer name "${l.name}".`,
                  "Give each state-machine layer a unique name.",
                );
              } else {
                const stSet = new Set<string>();
                if (isPlainObject(l.states)) {
                  for (const stName of Object.keys(l.states)) stSet.add(stName);
                }
                v.layerStates.set(l.name, stSet);
              }
            }
          }

          // pass 2 — validate layers thoroughly
          for (let i = 0; i < layerLimit; i++) {
            const lp = joinPointer(layersPath, i);
            const l = scopeRaw.machine.layers[i];
            if (!isPlainObject(l)) {
              v.err("E103", lp, "Layer must be an object.", 'Provide { "name", "initial", "states" }.');
              continue;
            }
            v.checkUnknownKeys(l, LAYER_KEYS, lp);
            if (typeof l.name !== "string" || l.name.length === 0) {
              v.err("E103", joinPointer(lp, "name"), 'Layer requires non-empty string "name".', 'Add "name": "base".');
            }
            const isAddLayer = l.mode === "add";
            if (l.mode !== undefined && (typeof l.mode !== "string" || !LAYER_MODES.has(l.mode))) {
              v.err("E103", joinPointer(lp, "mode"), `Invalid layer mode ${JSON.stringify(l.mode)}.`, 'Use "override" or "add".');
            }

            const stateNames = new Set<string>();
            if (!isPlainObject(l.states)) {
              v.err("E103", joinPointer(lp, "states"), 'Layer requires a "states" object.', 'Add "states": { "idle": {} }.');
            } else {
              for (const s of Object.keys(l.states)) stateNames.add(s);
            }

            if (typeof l.initial !== "string") {
              v.err("E103", joinPointer(lp, "initial"), 'Layer requires string "initial".', 'Set "initial" to one of the state names in "states".');
            } else if (!stateNames.has(l.initial)) {
              const close = closestMatches(l.initial, stateNames, 3);
              v.err(
                "E141",
                joinPointer(lp, "initial"),
                `Unknown initial state "${l.initial}" in layer "${String(l.name ?? i)}".`,
                close.length > 0
                  ? `Did you mean ${close.map((c) => `"${c}"`).join(", ")}?`
                  : `Defined states: ${[...stateNames].join(", ") || "(none)"}.`,
              );
            }

            const checkAddProp = (propPath: string, pointer: string): void => {
              if (!isAddLayer) return;
              const parsed = parsePropPath(propPath);
              if (!parsed) return;
              const node = v.nodeMap.get(parsed.nodeId);
              if (!node) return;
              const kind = getPropKind(node, parsed.prop);
              if (kind && kind !== "number") {
                v.err(
                  "E146",
                  pointer,
                  `Add layer "${String(l.name ?? i)}" drives non-numeric property "${propPath}" (type ${kind}).`,
                  'An "add" layer can only drive numeric properties. Move non-numeric tracks (d, fill, stroke.color, visible) to an "override" layer.',
                );
              }
            };

            // Validate each state
            if (isPlainObject(l.states)) {
              const stateEntries = Object.entries(l.states);
              if (stateEntries.length > MAX_STATES_PER_LAYER) {
                v.err(
                  "E170",
                  joinPointer(lp, "states"),
                  `Layer "${String(l.name ?? i)}" has ${stateEntries.length} states, exceeding limit (${MAX_STATES_PER_LAYER}).`,
                  `Keep states per layer at or below ${MAX_STATES_PER_LAYER}.`,
                );
              }
              for (let si = 0; si < Math.min(stateEntries.length, MAX_STATES_PER_LAYER); si++) {
                const [stName, stRaw] = stateEntries[si]!;
                const stp = joinPointer(lp, "states", stName);
                if (!isPlainObject(stRaw)) {
                  v.err("E103", stp, `State "${stName}" must be an object.`, 'Use {} for a rest state, or { "clip": "..." } / { "pose": "..." }.');
                  continue;
                }
                v.checkUnknownKeys(stRaw, STATE_KEYS, stp);
                if (stRaw.note !== undefined && typeof stRaw.note !== "string") {
                  v.err("E103", joinPointer(stp, "note"), "note must be a string.", "Use a string.");
                }

                const sources = [stRaw.clip !== undefined, stRaw.pose !== undefined, stRaw.blend !== undefined].filter(Boolean).length;
                if (sources > 1) {
                  v.err(
                    "E103",
                    stp,
                    `State "${stName}" specifies multiple motion sources (clip/pose/blend).`,
                    'Use at most one of "clip", "pose", or "blend" on a state.',
                  );
                }

                if (stRaw.clip !== undefined) {
                  const cp = joinPointer(stp, "clip");
                  if (typeof stRaw.clip !== "string") {
                    v.err("E103", cp, "state.clip must be a clip name string.", 'Reference a clip defined in "clips".');
                  } else if (!v.clipNames.has(stRaw.clip)) {
                    const close = closestMatches(stRaw.clip, v.clipNames, 3);
                    v.err(
                      "E140",
                      cp,
                      `Unknown clip "${stRaw.clip}" in state "${stName}".`,
                      close.length > 0
                        ? `Did you mean ${close.map((c) => `"${c}"`).join(", ")}?`
                        : `Define clip "${stRaw.clip}" under "clips".`,
                    );
                  } else if (isAddLayer) {
                    const driven = v.clipDrivenProps.get(stRaw.clip);
                    if (driven) {
                      for (const propPath of driven.keys()) checkAddProp(propPath, cp);
                    }
                  }
                }

                if (stRaw.pose !== undefined) {
                  const pp = joinPointer(stp, "pose");
                  if (typeof stRaw.pose !== "string") {
                    v.err("E103", pp, "state.pose must be a pose name string.", 'Reference a pose defined in "poses".');
                  } else if (!v.poseNames.has(stRaw.pose)) {
                    const close = closestMatches(stRaw.pose, v.poseNames, 3);
                    v.err(
                      "E133",
                      pp,
                      `Unknown pose "${stRaw.pose}" in state "${stName}".`,
                      close.length > 0
                        ? `Did you mean ${close.map((c) => `"${c}"`).join(", ")}?`
                        : `Define pose "${stRaw.pose}" under "poses".`,
                    );
                  } else if (isAddLayer) {
                    const resolved = v.resolvedPoses.get(stRaw.pose);
                    if (resolved) {
                      for (const propPath of Object.keys(resolved)) checkAddProp(propPath, pp);
                    }
                  }
                }

                if (stRaw.blend !== undefined) {
                  const bp = joinPointer(stp, "blend");
                  if (!isPlainObject(stRaw.blend)) {
                    v.err("E103", bp, "state.blend must be an object.", 'Use { "input": "numInput", "clips": [{ "clip": "a", "at": 0 }, ...] }.');
                  } else {
                    v.checkUnknownKeys(stRaw.blend, BLEND_KEYS, bp);
                    if (typeof stRaw.blend.input !== "string") {
                      v.err("E103", joinPointer(bp, "input"), "blend.input must be a number input name.", "Reference a number input from machine.inputs.");
                    } else {
                      const def = v.inputDefs.get(stRaw.blend.input);
                      if (!def) {
                        const close = closestMatches(stRaw.blend.input, v.inputDefs.keys(), 3);
                        v.err(
                          "E143",
                          joinPointer(bp, "input"),
                          `Unknown input "${stRaw.blend.input}" in state blend.`,
                          close.length > 0
                            ? `Did you mean ${close.map((c) => `"${c}"`).join(", ")}?`
                            : `Define "${stRaw.blend.input}" with type "number" in machine.inputs.`,
                        );
                      } else if (def.type !== "number") {
                        v.err(
                          "E144",
                          joinPointer(bp, "input"),
                          `Blend input "${stRaw.blend.input}" must have type "number", got "${def.type}".`,
                          'Use a "number" input to drive a 1D blend.',
                        );
                      }
                    }
                    if (!Array.isArray(stRaw.blend.clips) || stRaw.blend.clips.length === 0) {
                      v.err("E103", joinPointer(bp, "clips"), "blend.clips must be a non-empty array.", 'Provide at least one { "clip": "name", "at": 0 } entry.');
                    } else {
                      const validBlendClips: string[] = [];
                      for (let j = 0; j < stRaw.blend.clips.length; j++) {
                        const bcp = joinPointer(bp, "clips", j);
                        const bc = stRaw.blend.clips[j];
                        if (!isPlainObject(bc)) {
                          v.err("E103", bcp, "Blend clip entry must be an object.", 'Use { "clip": "clipName", "at": 0 }.');
                          continue;
                        }
                        v.checkUnknownKeys(bc, BLEND_CLIP_KEYS, bcp);
                        v.checkNum(bc.at, joinPointer(bcp, "at"), "blend.clips[].at");
                        if (typeof bc.clip !== "string") {
                          v.err("E103", joinPointer(bcp, "clip"), "blend clip must be a clip name string.", "Reference a defined clip.");
                        } else if (!v.clipNames.has(bc.clip)) {
                          const close = closestMatches(bc.clip, v.clipNames, 3);
                          v.err(
                            "E140",
                            joinPointer(bcp, "clip"),
                            `Unknown clip "${bc.clip}" in state blend.`,
                            close.length > 0
                              ? `Did you mean ${close.map((c) => `"${c}"`).join(", ")}?`
                              : `Define clip "${bc.clip}" under "clips".`,
                          );
                        } else {
                          validBlendClips.push(bc.clip);
                          if (isAddLayer) {
                            const driven = v.clipDrivenProps.get(bc.clip);
                            if (driven) {
                              for (const propPath of driven.keys()) checkAddProp(propPath, joinPointer(bcp, "clip"));
                            }
                          }
                        }
                      }

                      if (validBlendClips.length >= 2) {
                        const baseSet = new Set(v.clipDrivenProps.get(validBlendClips[0])?.keys() ?? []);
                        let diffProps = false;
                        const seenPathStructs = new Map<string, { clip: string; struct: string }>();

                        for (const cName of validBlendClips) {
                          const cSet = new Set(v.clipDrivenProps.get(cName)?.keys() ?? []);
                          if (cSet.size !== baseSet.size || [...cSet].some((k) => !baseSet.has(k))) {
                            diffProps = true;
                          }
                          const structs = v.clipPathStructs.get(cName);
                          if (structs) {
                            for (const [propPath, st] of structs) {
                              const prev = seenPathStructs.get(propPath);
                              if (!prev) {
                                seenPathStructs.set(propPath, { clip: cName, struct: st });
                              } else if (prev.struct !== st) {
                                v.err(
                                  "E135",
                                  bp,
                                  `Path morph structure mismatch in blend "${stName}" on "${propPath}": clip "${prev.clip}" ("${prev.struct}") vs clip "${cName}" ("${st}").`,
                                  `Make all blended clips normalize "${propPath}" to the same M/L/C/Z segment sequence.`,
                                );
                              }
                            }
                          }
                        }

                        if (diffProps) {
                          v.warn(
                            "E136",
                            bp,
                            `Clips in blend state "${stName}" drive different property sets.`,
                            "Drive the same set of properties in every clip of a 1D blend so blending stays predictable.",
                          );
                        }
                      }
                    }
                  }
                }

                if (stRaw.speed !== undefined) {
                  const spdPath = joinPointer(stp, "speed");
                  if (typeof stRaw.speed === "string") {
                    v.validateExpression(stRaw.speed, spdPath, {});
                  } else {
                    v.checkNum(stRaw.speed, spdPath, "state.speed");
                  }
                }
                if (stRaw.onEnter !== undefined) v.validateActions(stRaw.onEnter, joinPointer(stp, "onEnter"));
                if (stRaw.onExit !== undefined) v.validateActions(stRaw.onExit, joinPointer(stp, "onExit"));
              }
            }

            // Validate transitions
            if (l.transitions !== undefined) {
              if (!Array.isArray(l.transitions)) {
                v.err("E103", joinPointer(lp, "transitions"), '"transitions" must be an array.', "Provide an array of transition objects.");
              } else {
                if (l.transitions.length > MAX_TRANSITIONS_PER_LAYER) {
                  v.err(
                    "E170",
                    joinPointer(lp, "transitions"),
                    `Layer "${String(l.name ?? i)}" has ${l.transitions.length} transitions, exceeding limit (${MAX_TRANSITIONS_PER_LAYER}).`,
                    `Keep transitions per layer at or below ${MAX_TRANSITIONS_PER_LAYER}.`,
                  );
                }
                const trLimit = Math.min(l.transitions.length, MAX_TRANSITIONS_PER_LAYER);
                for (let j = 0; j < trLimit; j++) {
                  const trp = joinPointer(lp, "transitions", j);
                  const tr = l.transitions[j];
                  if (!isPlainObject(tr)) {
                    v.err("E103", trp, "Transition must be an object.", 'Provide { "from", "to", and at least one of "when", "after", "onDone" }.');
                    continue;
                  }
                  v.checkUnknownKeys(tr, TRANSITION_KEYS, trp);

                  const fromPath = joinPointer(trp, "from");
                  if (typeof tr.from === "string") {
                    if (tr.from !== "*" && !stateNames.has(tr.from)) {
                      const close = closestMatches(tr.from, stateNames, 3);
                      v.err(
                        "E141",
                        fromPath,
                        `Unknown state "${tr.from}" in transition "from".`,
                        close.length > 0
                          ? `Did you mean ${close.map((c) => `"${c}"`).join(", ")}?`
                          : `Use "*" or one of: ${[...stateNames].join(", ")}.`,
                      );
                    }
                  } else if (Array.isArray(tr.from) && tr.from.length > 0) {
                    for (let k = 0; k < tr.from.length; k++) {
                      const f = tr.from[k];
                      const fp = joinPointer(fromPath, k);
                      if (typeof f !== "string") {
                        v.err("E103", fp, 'Transition "from" entry must be a state name string.', "Use a state name.");
                      } else if (f !== "*" && !stateNames.has(f)) {
                        const close = closestMatches(f, stateNames, 3);
                        v.err(
                          "E141",
                          fp,
                          `Unknown state "${f}" in transition "from".`,
                          close.length > 0
                            ? `Did you mean ${close.map((c) => `"${c}"`).join(", ")}?`
                            : `Defined states: ${[...stateNames].join(", ")}.`,
                        );
                      }
                    }
                  } else {
                    v.err("E103", fromPath, 'Transition "from" must be a state name, "*", or non-empty array of state names.', 'Set "from" to a state name or "*".');
                  }

                  const toPath = joinPointer(trp, "to");
                  if (typeof tr.to !== "string") {
                    v.err("E103", toPath, 'Transition "to" must be a state name string.', 'Set "to" to a destination state.');
                  } else if (!stateNames.has(tr.to)) {
                    const close = closestMatches(tr.to, stateNames, 3);
                    v.err(
                      "E141",
                      toPath,
                      `Unknown state "${tr.to}" in transition "to".`,
                      close.length > 0
                        ? `Did you mean ${close.map((c) => `"${c}"`).join(", ")}?`
                        : `Defined states: ${[...stateNames].join(", ")}.`,
                    );
                  }

                  const hasWhen = tr.when !== undefined;
                  const hasAfter = tr.after !== undefined;
                  const hasOnDone = tr.onDone === true;
                  if (tr.onDone !== undefined && typeof tr.onDone !== "boolean") {
                    v.err("E103", joinPointer(trp, "onDone"), "transition.onDone must be a boolean.", "Use true or omit onDone.");
                  }
                  if (!hasWhen && !hasAfter && !hasOnDone) {
                    v.err(
                      "E145",
                      trp,
                      `Transition to "${String(tr.to ?? "")}" has no condition.`,
                      'Add at least one of "when" (expression), "after" (seconds or [min, max]), or "onDone": true.',
                    );
                  }
                  if (hasWhen) {
                    v.validateExpression(tr.when, joinPointer(trp, "when"), { allowStateVars: true });
                  }
                  if (hasAfter) {
                    v.checkNumOrRange(tr.after, joinPointer(trp, "after"), "transition.after");
                    if (v.isFiniteNum(tr.after) && tr.after < 0) {
                      v.err("E103", joinPointer(trp, "after"), "transition.after must be >= 0.", "Use a non-negative delay in seconds.");
                    } else if (Array.isArray(tr.after) && v.isFiniteNum(tr.after[0]) && tr.after[0] < 0) {
                      v.err("E103", joinPointer(trp, "after"), "transition.after range must be >= 0.", "Use non-negative delays [min, max].");
                    }
                  }
                  if (tr.duration !== undefined) {
                    v.checkNum(tr.duration, joinPointer(trp, "duration"), "transition.duration", { min: 0 });
                  }
                  if (tr.ease !== undefined) {
                    v.checkEase(tr.ease, joinPointer(trp, "ease"));
                  }

                  if (isPlainObject(l.states) && typeof tr.to === "string" && stateNames.has(tr.to)) {
                    const fromRawList = Array.isArray(tr.from) ? tr.from : typeof tr.from === "string" ? [tr.from] : [];
                    const expandedFrom = fromRawList.includes("*")
                      ? [...stateNames].filter((s) => s !== tr.to)
                      : fromRawList.filter((s): s is string => typeof s === "string" && stateNames.has(s));

                    const statePlaysOnceClip = (sName: string): boolean => {
                      const stObj = (l.states as Record<string, unknown>)[sName];
                      if (!isPlainObject(stObj)) return false;
                      if (typeof stObj.clip === "string") return v.clipLoops.get(stObj.clip) === "once";
                      if (isPlainObject(stObj.blend) && Array.isArray(stObj.blend.clips)) {
                        return stObj.blend.clips.some(
                          (bc) => isPlainObject(bc) && typeof bc.clip === "string" && v.clipLoops.get(bc.clip) === "once",
                        );
                      }
                      return false;
                    };

                    if (hasOnDone && expandedFrom.length > 0 && !expandedFrom.some(statePlaysOnceClip)) {
                      v.err(
                        "E147",
                        joinPointer(trp, "onDone"),
                        `Transition to "${tr.to}" uses "onDone": true, but none of its from-states (${expandedFrom.join(", ")}) plays a "once" clip.`,
                        'Set "loop": "once" on the from-state clip, or use "after" / "when" instead of "onDone".',
                      );
                    }

                    const getStatePathStructs = (sName: string): Map<string, string> => {
                      const stObj = (l.states as Record<string, unknown>)[sName];
                      if (!isPlainObject(stObj)) return new Map();
                      if (typeof stObj.clip === "string") return v.clipPathStructs.get(stObj.clip) ?? new Map();
                      if (typeof stObj.pose === "string") return v.posePathStructs.get(stObj.pose) ?? new Map();
                      if (isPlainObject(stObj.blend) && Array.isArray(stObj.blend.clips)) {
                        const m = new Map<string, string>();
                        for (const bc of stObj.blend.clips) {
                          if (isPlainObject(bc) && typeof bc.clip === "string") {
                            const cs = v.clipPathStructs.get(bc.clip);
                            if (cs) for (const [k, val] of cs) if (!m.has(k)) m.set(k, val);
                          }
                        }
                        return m;
                      }
                      return new Map();
                    };

                    const toStructs = getStatePathStructs(tr.to);
                    for (const fromName of expandedFrom) {
                      const fromStructs = getStatePathStructs(fromName);
                      const allD = new Set<string>([...fromStructs.keys(), ...toStructs.keys()]);
                      for (const propPath of allD) {
                        const parsed = parsePropPath(propPath);
                        const baseSegs = parsed ? v.pathBaseSegs.get(parsed.nodeId) : undefined;
                        const baseStruct = baseSegs ? pathStructure(baseSegs) : undefined;
                        const fs = fromStructs.get(propPath) ?? baseStruct;
                        const ts = toStructs.get(propPath) ?? baseStruct;
                        if (fs && ts && fs !== ts) {
                          v.err(
                            "E135",
                            trp,
                            `Path morph structure mismatch across transition "${fromName}" -> "${tr.to}" on "${propPath}": "${fs}" vs "${ts}".`,
                            `Make both states (and rest "${propPath}") normalize to the same M/L/C/Z segment sequence.`,
                          );
                        }
                      }
                    }

                    const getStateFillIntents = (sName: string) => {
                      const stObj = (l.states as Record<string, unknown>)[sName];
                      if (!isPlainObject(stObj)) return new Map<string, { kind: "solid" | "linear" | "radial" | "gradient"; minStops: number }>();
                      if (typeof stObj.clip === "string") return v.clipFillIntents.get(stObj.clip) ?? new Map();
                      if (typeof stObj.pose === "string") return v.poseFillIntents.get(stObj.pose) ?? new Map();
                      if (isPlainObject(stObj.blend) && Array.isArray(stObj.blend.clips)) {
                        const m = new Map<string, { kind: "solid" | "linear" | "radial" | "gradient"; minStops: number }>();
                        for (const bc of stObj.blend.clips) {
                          if (isPlainObject(bc) && typeof bc.clip === "string") {
                            const cf = v.clipFillIntents.get(bc.clip);
                            if (cf) for (const [k, val] of cf) if (!m.has(k)) m.set(k, val);
                          }
                        }
                        return m;
                      }
                      return new Map();
                    };
                    const toFills = getStateFillIntents(tr.to);
                    for (const fromName of expandedFrom) {
                      const fromFills = getStateFillIntents(fromName);
                      const allNodes = new Set<string>([...fromFills.keys(), ...toFills.keys()]);
                      for (const nodeId of allNodes) {
                        const fi = fromFills.get(nodeId);
                        const ti2 = toFills.get(nodeId);
                        if (!fi || !ti2) continue;
                        const kindMismatch =
                          (fi.kind === "solid") !== (ti2.kind === "solid") ||
                          (fi.kind === "linear" && ti2.kind === "radial") ||
                          (fi.kind === "radial" && ti2.kind === "linear");
                        const node = v.nodeMap.get(nodeId);
                        const restStops =
                          node && (node.type === "path" || node.type === "ellipse" || node.type === "rect" || node.type === "text") &&
                          node.fill && typeof node.fill === "object" && Array.isArray(node.fill.stops)
                            ? node.fill.stops.length
                            : 0;
                        const stopMismatch =
                          (fi.minStops > 0 && restStops > 0 && fi.minStops > restStops) ||
                          (ti2.minStops > 0 && restStops > 0 && ti2.minStops > restStops);
                        if (kindMismatch || stopMismatch) {
                          v.err(
                            "E137",
                            trp,
                            `Paint kind or gradient stop count mismatch across transition "${fromName}" -> "${tr.to}" on node "${nodeId}".`,
                            `Keep the same paint kind (solid, linear, or radial) and stop count across states.`,
                          );
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }

        // listeners
        if (scopeRaw.machine.listeners !== undefined) {
          const listenersPath = joinPointer(mp, "listeners");
          if (!Array.isArray(scopeRaw.machine.listeners)) {
            v.err("E103", listenersPath, '"machine.listeners" must be an array.', "Provide an array of listener objects.");
          } else {
            for (let i = 0; i < scopeRaw.machine.listeners.length; i++) {
              const lsp = joinPointer(listenersPath, i);
              const ls = scopeRaw.machine.listeners[i];
              if (!isPlainObject(ls)) {
                v.err("E103", lsp, "Listener must be an object.", 'Use { "on": "click", "target": "nodeId", "do": [...] }.');
                continue;
              }
              if (ls.on === "event") {
                v.checkUnknownKeys(ls, EVENT_LISTENER_KEYS, lsp);
                if (typeof ls.name !== "string" || ls.name.length === 0) {
                  v.err("E103", joinPointer(lsp, "name"), 'Event listener requires non-empty string "name".', 'Set "name" to the child event name to listen for.');
                }
                if (ls.from !== undefined) {
                  if (typeof ls.from !== "string") {
                    v.err("E103", joinPointer(lsp, "from"), 'Event listener "from" must be a child instance node id string.', 'Set "from" to a direct child instance id or omit it to match any direct child.');
                  } else if (ls.from.includes("/")) {
                    v.err(
                      "E193",
                      joinPointer(lsp, "from"),
                      `Cannot listen directly to nested instance "${ls.from}".`,
                      'Only direct child instances may be named in "from" (omit "from" to hear any direct child).',
                    );
                  } else {
                    const fromNode = v.nodeMap.get(ls.from);
                    if (!fromNode) {
                      const close = closestMatches(ls.from, v.nodeMap.keys(), 3);
                      v.err(
                        "E112",
                        joinPointer(lsp, "from"),
                        `Unknown instance id "${ls.from}" in event listener "from".`,
                        close.length > 0
                          ? `Did you mean ${close.map((c) => `"${c}"`).join(", ")}?`
                          : `Reference a direct child "instance" node id or omit "from".`,
                      );
                    } else if (fromNode.type !== "instance") {
                      v.err(
                        "E103",
                        joinPointer(lsp, "from"),
                        `Event listener "from" target "${ls.from}" is a "${fromNode.type}", expected an "instance" node.`,
                        `Reference an "instance" node id or omit "from" to hear any direct child.`,
                      );
                    }
                  }
                }
                if (ls.when !== undefined) {
                  v.validateExpression(ls.when, joinPointer(lsp, "when"), {});
                }
                v.validateActions(ls.do, joinPointer(lsp, "do"));
              } else {
                v.checkUnknownKeys(ls, POINTER_LISTENER_KEYS, lsp);
                if (typeof ls.on !== "string" || !POINTER_EVENTS.has(ls.on)) {
                  const close = typeof ls.on === "string" ? closestMatch(ls.on, LISTENER_EVENTS) : undefined;
                  v.err(
                    "E103",
                    joinPointer(lsp, "on"),
                    `Invalid listener event ${JSON.stringify(ls.on)}.`,
                    `${close ? `Did you mean "${close}"? ` : ""}Allowed events: ${[...LISTENER_EVENTS].join(", ")}.`,
                  );
                }
                if (ls.target !== undefined) {
                  if (typeof ls.target !== "string") {
                    v.err("E103", joinPointer(lsp, "target"), "listener.target must be a node id string.", "Set target to a node id or omit it for the whole artboard.");
                  } else if (ls.target.includes("/")) {
                    v.err(
                      "E193",
                      joinPointer(lsp, "target"),
                      `Cannot target node inside an instance ("${ls.target}") from a parent listener.`,
                      'Target the instance id (e.g. "s1") or attach the listener inside the component.',
                    );
                  } else {
                    const targetNode = v.nodeMap.get(ls.target);
                    if (!targetNode) {
                      const close = closestMatches(ls.target, v.nodeMap.keys(), 3);
                      v.err(
                        "E112",
                        joinPointer(lsp, "target"),
                        `Unknown node id "${ls.target}" in listener target.`,
                        close.length > 0
                          ? `Did you mean ${close.map((c) => `"${c}"`).join(", ")}?`
                          : `Reference an existing node id from "nodes", or omit "target" to listen on the whole artboard.`,
                      );
                    } else if (targetNode.type === "emitter") {
                      v.err(
                        "E148",
                        joinPointer(lsp, "target"),
                        `Listener target "${ls.target}" is an emitter, which cannot be hit-tested.`,
                        'Target a group, instance, or shape node (path, ellipse, rect) instead, or omit "target" for the artboard.',
                      );
                    }
                  }
                }
                if (ls.pass !== undefined && typeof ls.pass !== "boolean") {
                  v.err("E103", joinPointer(lsp, "pass"), "listener.pass must be a boolean.", "Use true or false.");
                }
                if (ls.when !== undefined) {
                  v.validateExpression(ls.when, joinPointer(lsp, "when"), {});
                }
                v.validateActions(ls.do, joinPointer(lsp, "do"));
              }
            }
          }
        }
      }
    }

    // bindings
    if (scopeRaw.bindings !== undefined) {
      const bindingsPath = sp("bindings");
      if (!Array.isArray(scopeRaw.bindings)) {
        v.err("E103", bindingsPath, '"bindings" must be an array.', 'Provide an array of { "target", "expr", ... } bindings.');
      } else {
        for (let i = 0; i < scopeRaw.bindings.length; i++) {
          const bp = joinPointer(bindingsPath, i);
          const b = scopeRaw.bindings[i];
          if (!isPlainObject(b)) {
            v.err("E103", bp, "Binding must be an object.", 'Use { "target": "head.rotation", "expr": "..." }.');
            continue;
          }
          v.checkUnknownKeys(b, BINDING_KEYS, bp);
          if (typeof b.target !== "string") {
            v.err("E103", joinPointer(bp, "target"), 'Binding requires string "target".', 'Set "target" to a numeric property path like "head.rotation".');
          } else {
            const target = v.validatePropTarget(b.target, joinPointer(bp, "target"));
            if (target && target.kind !== "number") {
              v.err(
                "E160",
                joinPointer(bp, "target"),
                `Binding target "${b.target}" is not numeric (type ${target.kind}).`,
                "Bindings can only target numeric properties (x, y, rotation, scaleX, scaleY, scale, skewX, opacity, stroke.width, shape dimensions, rate).",
              );
            }
          }
          v.validateExpression(b.expr, joinPointer(bp, "expr"), {});
          if (b.mode !== undefined && (typeof b.mode !== "string" || !BINDING_MODES.has(b.mode))) {
            v.err("E103", joinPointer(bp, "mode"), `Invalid binding mode ${JSON.stringify(b.mode)}.`, 'Use "add", "set", or "mul".');
          }
          if (b.weight !== undefined) {
            v.validateExpression(b.weight, joinPointer(bp, "weight"), {});
          }
          if (b.spring !== undefined) v.checkSpring(b.spring, joinPointer(bp, "spring"), "binding");
          if (b.clamp !== undefined) {
            if (v.checkTuple2(b.clamp, joinPointer(bp, "clamp"), "binding.clamp")) {
              const [lo, hi] = b.clamp as [number, number];
              if (lo > hi) {
                v.err("E103", joinPointer(bp, "clamp"), `binding.clamp min (${lo}) > max (${hi}).`, "Order clamp as [min, max] with min <= max.");
              }
            }
          }
          if (b.output !== undefined) {
            if (b.output !== "value" && b.output !== "lag") {
              v.err("E103", joinPointer(bp, "output"), `Invalid binding output ${JSON.stringify(b.output)}.`, 'Use "value" or "lag".');
            } else if (b.output === "lag" && b.spring === undefined) {
              v.err("E103", joinPointer(bp, "output"), 'Binding with output "lag" requires a "spring".', 'Add a "spring" (e.g. { "stiffness": 90, "damping": 7 }) when using output: "lag".');
            }
          }
          if (b.gain !== undefined) {
            v.checkNum(b.gain, joinPointer(bp, "gain"), "binding.gain");
          }
          if (b.note !== undefined && typeof b.note !== "string") {
            v.err("E103", joinPointer(bp, "note"), "note must be a string.", "Use a string.");
          }
        }
      }
    }

    // constraints (SPEC §22.3)
    if (scopeRaw.constraints !== undefined) v.validateConstraints(scopeRaw.constraints, sp("constraints"));

    // E204: whatever drives the `d` of a skinned path must keep the authored structure (SPEC §22.2)
    for (const id of v.skinnedPaths) {
      const base = v.pathBaseSegs.get(id);
      if (!base) continue;
      const want = pathStructure(base);
      const prop = `${id}.d`;
      const report = (pointer: string, got: string, where: string): void => {
        v.err(
          "E204",
          pointer,
          `${where} drives "${prop}" with the structure "${got}", but the skinned path is authored as "${want}".`,
          `A skinned path keeps one structure: its points are matched to bones by position in the authored "d". Rewrite this value with the same commands in the same order ("${want}").`,
        );
      };
      for (const [poseName, structs] of v.posePathStructs) {
        const got = structs.get(prop);
        if (got !== undefined && got !== want) report(sp("poses", poseName, prop), got, `Pose "${poseName}"`);
      }
      for (const [clipName, structs] of v.clipPathStructs) {
        const got = structs.get(prop);
        if (got !== undefined && got !== want) {
          report(v.clipDrivenProps.get(clipName)?.get(prop) ?? sp("clips", clipName), got, `Clip "${clipName}"`);
        }
      }
    }

    // Deferred semantic validation of text node template expressions
    for (const item of v.deferredTemplateExprs) {
      if (item.bareIdent !== undefined && v.stringInputs.has(item.bareIdent)) {
        continue;
      }
      v.validateExpression(item.expr, item.path, {});
    }

    // Deferred semantic validation of instance.inputs mappings in parent scope (SPEC §21)
    for (const item of v.deferredInstanceInputs) {
      const childDefs = v.compInputDefs.get(item.of);
      for (const [inName, val] of Object.entries(item.rawInputs)) {
        const vp = joinPointer(item.path, inName);
        const def = childDefs?.get(inName);
        if (!def) {
          const close = childDefs ? closestMatches(inName, childDefs.keys(), 3) : [];
          v.err(
            "E192",
            vp,
            `Unknown input "${inName}" on component "${item.of}".`,
            close.length > 0
              ? `Did you mean ${close.map((c) => `"${c}"`).join(", ")}?`
              : `Declare "${inName}" in component "${item.of}"'s machine.inputs.`,
          );
          continue;
        }
        if (def.type === "number") {
          if (typeof val === "number") {
            if (!Number.isFinite(val)) {
              v.err("E192", vp, `Component input "${inName}" on "${item.of}" expects a finite number or expression.`, "Use a finite number or expression string.");
            } else {
              v.checkNum(val, vp, `inputs.${inName}`);
            }
          } else if (typeof val === "string") {
            v.validateExpression(val, vp, {});
          } else {
            v.err(
              "E192",
              vp,
              `Component input "${inName}" on "${item.of}" has type "number", got ${typeof val}.`,
              "Provide a finite number constant or a numeric expression string in the parent scope.",
            );
          }
        } else if (def.type === "bool") {
          if (typeof val === "boolean") {
            // ok
          } else if (typeof val === "string") {
            v.validateExpression(val, vp, {});
          } else {
            v.err(
              "E192",
              vp,
              `Component input "${inName}" on "${item.of}" has type "bool", got ${typeof val}.`,
              "Provide a boolean constant or a boolean expression string in the parent scope.",
            );
          }
        } else if (def.type === "trigger") {
          if (typeof val === "string") {
            v.validateExpression(val, vp, {});
          } else {
            v.err(
              "E192",
              vp,
              `Trigger input "${inName}" on "${item.of}" must be a condition expression string, got ${typeof val}.`,
              'Provide a condition expression string in the parent scope (fires on rising edge false -> true).',
            );
          }
        } else if (def.type === "string") {
          if (typeof val !== "string") {
            v.err(
              "E192",
              vp,
              `String input "${inName}" on "${item.of}" must be a string template, got ${typeof val}.`,
              'Provide a string or template like "Hello ${name}" evaluated in the parent scope.',
            );
          } else {
            const tp = parseTextTemplate(val);
            if (!tp.ok) {
              v.err(
                "E150",
                vp,
                formatTemplateError(tp),
                'Fix the "${expr}" or "${expr:N}" template syntax (use "$${" for a literal "${").',
              );
            } else {
              for (const part of tp.parts) {
                if (part.kind !== "expr") continue;
                if (part.bareIdent !== undefined && v.stringInputs.has(part.bareIdent)) continue;
                v.validateExpression(part.source, vp, {});
              }
            }
          }
        }
      }
    }

    return {
      nodeCount: v.nodeCount,
      nodeLimitReported: v.nodeLimitReported,
      maxTreeDepth: v.maxTreeDepthInScope,
      instances: [...v.scopeInstances],
    };
  };

  // Pass 2: validate each component scope, then root scope
  const compSummaries = new Map<string, ScopeSummary>();
  for (const [compName, compRaw] of Object.entries(rawComponentsObj)) {
    const prevalidated = {
      inputDefs: v.compInputDefs.get(compName) ?? new Map<string, InputDef>(),
      stringInputs: v.compStringInputs.get(compName) ?? new Set<string>(),
    };
    const summary = validateScope(compRaw, joinPointer("/components", compName), prevalidated);
    compSummaries.set(compName, summary);
  }
  const rootSummary = validateScope(raw, "");

  // Pass 3: component cycle detection, nesting depth limit (E191), and expansion limits (E170)
  if (compSummaries.size > 0) {
    const color = new Map<string, 0 | 1 | 2>(); // 0 unvisited, 1 visiting, 2 done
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
            v.err(
              "E191",
              inst.path,
              `Circular component nesting: "${compName}" references "${inst.of}" in a cycle.`,
              "Break the circular component dependency so components form a DAG.",
            );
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
          v.err(
            "E191",
            inst.path,
            `Component nesting depth (${depth}) starting at "${inst.of}" exceeds limit (${MAX_COMPONENT_DEPTH}).`,
            `Flatten nested components to at most ${MAX_COMPONENT_DEPTH} levels deep.`,
          );
        }
      }
      if (!depthErrorReported) {
        for (const [compName, depth] of maxSubDepth) {
          if (depth > MAX_COMPONENT_DEPTH) {
            v.err(
              "E191",
              joinPointer("/components", compName),
              `Component "${compName}" nests ${depth} levels deep, exceeding limit (${MAX_COMPONENT_DEPTH}).`,
              `Flatten nested components to at most ${MAX_COMPONENT_DEPTH} levels deep.`,
            );
          }
        }
      }

      // Memoized expansion counts from root (O(#components) even for exponential DAGs)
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
        v.err(
          "E170",
          "/nodes",
          `Expanded component instance count (${totalInstances}) exceeds limit (${MAX_COMPONENT_INSTANCES}).`,
          `Reduce expanded component instances to at most ${MAX_COMPONENT_INSTANCES}.`,
        );
      }
      if (totalNodes > MAX_NODES && !rootSummary.nodeLimitReported) {
        v.err(
          "E170",
          "/nodes",
          `Expanded node count (${totalNodes}) exceeds limit (${MAX_NODES}).`,
          `Reduce total expanded nodes across the document and its component instances to at most ${MAX_NODES}.`,
        );
      }
      if (totalTreeDepth > MAX_TREE_DEPTH) {
        v.err(
          "E170",
          "/nodes",
          `Expanded node tree depth (${totalTreeDepth}) exceeds limit (${MAX_TREE_DEPTH}).`,
          `Flatten groups or component nesting to stay within tree depth ${MAX_TREE_DEPTH}.`,
        );
      }
    }
  }

  const hasErrors = v.diagnostics.some((d) => d.severity === "error");
  if (hasErrors) {
    return { diagnostics: v.diagnostics };
  }

  return {
    doc: normalizeDoc(raw as unknown as WispDoc),
    diagnostics: v.diagnostics,
  };
}
