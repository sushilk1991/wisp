import type {
  Action,
  Binding,
  Bounds,
  ComponentDef,
  DisplayList,
  DrawOp,
  EmitterNode,
  GroupNode,
  InputDef,
  InstanceNode,
  InstanceOptions,
  LayerStatus,
  Mat,
  Node,
  Paint,
  PathSeg,
  PointerEventName,
  PropPath,
  ResolvedPaint,
  ResolvedStroke,
  RGBA,
  ShapeNode,
  State,
  Stroke,
  Transition,
  Value,
  WispDoc,
  WispEvent,
  WispInstance,
} from "./types.ts";
import { formatColor, parseColor } from "./color.ts";
import { trimPathSegs } from "./trim.ts";
import {
  DEFAULT_STRING_MAX_LENGTH,
  hasOwn,
  MAX_EMITTER_MAX,
  sanitizeStringInput,
} from "./limits.ts";
import {
  evalTextTemplate,
  layoutTextToSegs,
  parseTextTemplate,
  parseTrueTypeBase64,
  type ParsedFont,
  type TemplatePart,
} from "./font.ts";
import {
  collectCrossedClipEvents,
  compileClips,
  compilePoses,
  computeOscEnvelope,
  expandScaleAlias,
  mapClipTime,
  mixInternalValue,
  sampleOscList,
  sampleTrack,
  type CompiledClip,
  type InternalValue,
} from "./compile.ts";
import { resolveEase, type EaseFn } from "./ease.ts";
import {
  analyzeExprClockMask,
  clockMaskBlocker,
  evalExpr,
  parseExpr,
  type ExprEvalEnv,
  type ExprNode,
} from "./expr.ts";
import { applyPoint, identity, invert, mul, nodeLocalMatrix } from "./mat.ts";
import {
  ellipseToPath,
  expandBounds,
  flattenPath,
  formatPath,
  matrixMaxScale,
  parsePath,
  pathBounds,
  pointInSubpaths,
  rectToPath,
  unionBounds,
  type FlattenedSubpath,
} from "./path.ts";
import { hashString, SeededRng } from "./prng.ts";
import { getPropKind, getRestPropValue, parsePropPath, type PropKind } from "./props.ts";
import { clamp, lerp } from "./util.ts";

const FIXED_H = 1 / 120;
const MAX_DT = 0.25;
const MAX_TRANSITIONS_PER_STEP = 8;
const SMOOTH_OMEGA_FACTOR = 2.14619322; // (1 + x) * e^-x = e^-1 => 63.21% at t = T
const REST_EPS = 1e-3;

// ─────────────────────────── Compiled Scene Templates (shared across instances) ───────────────────────────

type CompiledInputMapping =
  | { inputName: string; inputType: "number" | "bool"; kind: "const"; val: number | boolean; clockMask: 0 }
  | { inputName: string; inputType: "number" | "bool" | "trigger"; kind: "expr"; ast: ExprNode; clockMask: number }
  | { inputName: string; inputType: "string"; kind: "template"; parts: TemplatePart[]; clockMask: number };

interface CompiledParticleTemplate {
  segs: PathSeg[];
  localMat: Mat;
  opacity: number;
  visible: boolean;
  fill?: ResolvedPaint;
  stroke?: ResolvedStroke;
  fillRule: "nonzero" | "evenodd";
  shadow?: { color: RGBA; blur: number; x: number; y: number };
  blend?: string;
  clipNodeIndex: number;
}

interface CompiledNodeTemplate {
  index: number;
  id: string;
  node: Node;
  parentIndex: number;
  childIndices: number[];
  clipNodeIndex: number;
  originX: number;
  originY: number;
  baseSegs: PathSeg[];
  staticFill?: ResolvedPaint;
  hasGradientFill: boolean;
  staticStroke?: ResolvedStroke;
  staticShadow?: { color: RGBA; blur: number; x: number; y: number };
  fillRule: "nonzero" | "evenodd";
  blend?: string;
  particleCompiled?: CompiledParticleTemplate;
  emitterResolvedColors?: ResolvedPaint[];
  textFont?: ParsedFont | null;
  textTemplate?: TemplatePart[];
  textClockMask: number;
  instanceOf?: string;
  inputMappings?: CompiledInputMapping[];
  mappingClockMask: number;
}

interface CompiledTransition {
  raw: Transition;
  fromAll: boolean;
  fromSet: Set<string>;
  to: string;
  whenAst: ExprNode | null;
  clockMask: number;
  afterSpec?: number | [number, number];
  onDone: boolean;
  duration: number;
  easeFn: EaseFn;
}

type CompiledAction =
  | { kind: "fire"; childId?: string; inputName: string }
  | { kind: "toggle"; childId?: string; inputName: string }
  | {
      kind: "set";
      entries: {
        childId?: string;
        inputName: string;
        targetType: InputDef["type"];
        spec: { kind: "literal"; val: number | boolean | string } | { kind: "expr"; ast: ExprNode };
      }[];
    }
  | { kind: "emit"; name: string; data?: unknown };

interface CompiledState {
  name: string;
  raw: State;
  clip: CompiledClip | null;
  pose: Map<string, { kind: PropKind; value: InternalValue }> | null;
  blend: { input: string; clips: { clip: CompiledClip; at: number }[] } | null;
  speedNum: number;
  speedAst: ExprNode | null;
  onEnter: CompiledAction[];
  onExit: CompiledAction[];
}

interface CompiledLayerTemplate {
  name: string;
  mode: "override" | "add";
  initial: string;
  states: Map<string, CompiledState>;
  transitions: CompiledTransition[];
}

interface CompiledPointerListenerTemplate {
  index: number;
  on: PointerEventName;
  targetNodeIndex: number; // -1 = whole artboard
  pass: boolean;
  whenAst: ExprNode | null;
  actions: CompiledAction[];
}

interface CompiledEventListenerTemplate {
  index: number;
  from?: string;
  name: string;
  whenAst: ExprNode | null;
  actions: CompiledAction[];
}

interface CompiledBindingTemplate {
  raw: Binding;
  targetPaths: string[]; // 1 normally, 2 for ".scale" alias
  exprAst: ExprNode;
  weightAst: ExprNode | null;
  clockMask: number;
  mode: "set" | "add" | "mul";
  output: "value" | "lag";
  gain: number;
  clamp?: [number, number];
  spring?:
    | { kind: "smooth"; smooth: number }
    | { kind: "phys"; stiffness: number; damping: number; mass: number };
}

interface CompiledScene {
  nodes: CompiledNodeTemplate[];
  nodeIndexById: Map<string, number>;
  nodeById: Map<string, Node>;
  restValues: Map<string, InternalValue>;
  propKinds: Map<string, PropKind>;
  inputDefs: Map<string, InputDef>;
  layers: CompiledLayerTemplate[];
  pointerListeners: CompiledPointerListenerTemplate[];
  eventListeners: CompiledEventListenerTemplate[];
  bindings: CompiledBindingTemplate[];
  clockTextNodeIndices: number[];
  clockInstanceNodeIndices: number[];
  staticClockMask: number;
}

// ─────────────────────────── Per-Instance Mutable Runtime State ───────────────────────────

interface ActiveTransition {
  from: string;
  to: string;
  elapsed: number;
  duration: number;
  easeFn: EaseFn;
  snapshot: Map<string, InternalValue>;
  weightSnapshot: Map<string, number>;
}

interface RuntimeLayer {
  tpl: CompiledLayerTemplate;
  rng: SeededRng;
  currentState: string;
  stateTime: number;
  prevStateTime: number;
  afterDelays: number[];
  transition: ActiveTransition | null;
}

interface RuntimeBinding {
  tpl: CompiledBindingTemplate;
  springInitialized: boolean;
  s: number;
  v: number;
  lastTarget: number;
  prevOutputs: [number, number];
  movedOnLastStep: boolean;
}

interface ParticleState {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  age: number;
  life: number;
  spin: number;
  fill?: ResolvedPaint;
}

interface RuntimeEmitter {
  nodeIndex: number;
  node: EmitterNode;
  rng: SeededRng;
  spawnAccum: number;
  nextParticleSeq: number;
  particles: ParticleState[];
  currentRate: number;
  resolvedColors: ResolvedPaint[];
}

interface TextLayoutCache {
  str?: string;
  size?: number;
  letterSpacing?: number;
  segs?: PathSeg[];
}

interface RuntimeScope {
  compiled: CompiledScene;
  path: string; // "" for root, "s1", "tabs/t2"
  nodeId: string; // "" for root, "s1", "t2"
  ofName: string; // "" for root, component name for instances
  parent: RuntimeScope | null;
  hostNodeIndex: number; // -1 for root
  scopeDepth: number; // 0 for root
  scopeOrder: number; // DFS order 0, 1, 2, ...
  seed: number;
  randRng: SeededRng;

  childByLocalNodeIdx: Map<number, RuntimeScope>;
  childByNodeId: Map<string, RuntimeScope>;
  childrenInOrder: RuntimeScope[];
  globalNodeIdx: Int32Array;

  inputValues: Map<string, number | boolean | string>;
  stepInputValues: Map<string, number | boolean | string>;
  smoothedInputs: { name: string; smooth: number; s: number; v: number; mapped: boolean }[];
  nextTriggers: Set<string>;
  currentTriggers: Set<string>;
  triggerPrevCond: Map<string, boolean>;

  currentChildEvents: { fromId: string; name: string }[];
  nextChildEvents: { fromId: string; name: string }[];

  layers: RuntimeLayer[];
  layerByName: Map<string, RuntimeLayer>;
  bindings: RuntimeBinding[];
  springBindings: RuntimeBinding[];
  emitters: RuntimeEmitter[];
  emitterByNodeIdx: Map<number, RuntimeEmitter>;

  workingProps: Map<string, InternalValue>;
  prevFinalProps: Map<string, InternalValue>;

  scopeMats: Mat[];
  worldMats: Mat[];
  scopeOriginsX: Float64Array;
  scopeOriginsY: Float64Array;
  worldOpacities: Float64Array;
  worldVisible: Uint8Array;
  currentSegs: PathSeg[][];
  textCache: (TextLayoutCache | undefined)[];

  localPointerX: number;
  localPointerY: number;
  localPointerVx: number;
  localPointerVy: number;
  localPointerSpeed: number;

  activeLayerConsumedTriggers: Set<string> | null;
  activeWhenReadTriggers: Set<string> | null;
  readLivePropsInExpr: boolean;
  evalEnv: ExprEvalEnv;

  stepPointerDispatched: boolean;
  stepTriggerPending: boolean;
  stepStateChanged: boolean;
  stepActionRan: boolean;
  stepEventEmitted: boolean;
  stepMappedInputChanged: boolean;
  lastStepQuiet: boolean;
  lastStepQuietReason: string | null;
}

interface ActiveClip {
  segs: PathSeg[];
  worldMat: Mat;
  fillRule: "nonzero" | "evenodd";
}

interface HitGeometryEntry {
  globalNodeIdx: number;
  drawOrder: number;
  id: string;
  segs: PathSeg[];
  worldMat: Mat;
  fillRule: "nonzero" | "evenodd";
  hasFill: boolean;
  hasStroke: boolean;
  strokeWidth: number;
  worldBounds: Bounds | null;
  flattened: FlattenedSubpath[] | null;
  activeClips: ActiveClip[];
}

interface GlobalPointerListener {
  scope: RuntimeScope;
  tpl: CompiledPointerListenerTemplate;
  globalTargetIdx: number; // -1 = artboard
  globalTargetDepth: number; // -1 = artboard
  scopeDepth: number;
  scopeOrder: number;
  listenerIndex: number;
}

type QueuedPointerEvent =
  | { kind: "move" | "down" | "up"; x: number; y: number }
  | { kind: "leave" | "cancel" };

// ─────────────────────────── Inspection Helper for CLI ───────────────────────────

export interface InstanceSubtreeInfo {
  id: string;
  path: string;
  of: string;
  inputs: Record<string, number | boolean | string>;
  states: Record<string, string>;
  layers: Record<string, LayerStatus>;
  nodeIds: string[];
  children: InstanceSubtreeInfo[];
}

const instanceRootScopes = new WeakMap<WispInstance, RuntimeScope>();

/** Internal inspection helper used by `wisp inspect` to display component subtrees. */
export function getInstanceSubtrees(inst: WispInstance): InstanceSubtreeInfo[] {
  const root = instanceRootScopes.get(inst);
  if (!root) return [];

  const buildInfo = (scope: RuntimeScope): InstanceSubtreeInfo => {
    const inputs: Record<string, number | boolean | string> = {};
    for (const [k, def] of scope.compiled.inputDefs) {
      if (def.type === "trigger") {
        inputs[k] = scope.nextTriggers.has(k) || scope.currentTriggers.has(k);
      } else {
        const v = scope.inputValues.get(k);
        if (v !== undefined) inputs[k] = v;
      }
    }
    const states: Record<string, string> = {};
    const layers: Record<string, LayerStatus> = {};
    for (const l of scope.layers) {
      states[l.tpl.name] = l.currentState;
      const st: LayerStatus = { state: l.currentState, time: l.stateTime };
      if (l.transition) {
        const progress =
          l.transition.duration <= 0
            ? 1
            : l.transition.easeFn(clamp(l.transition.elapsed / l.transition.duration, 0, 1));
        st.transition = { from: l.transition.from, to: l.transition.to, progress };
      }
      layers[l.tpl.name] = st;
    }
    const nodeIds = scope.compiled.nodes.map((n) => n.id);
    return {
      id: scope.nodeId,
      path: scope.path,
      of: scope.ofName,
      inputs,
      states,
      layers,
      nodeIds,
      children: scope.childrenInOrder.map(buildInfo),
    };
  };

  return root.childrenInOrder.map(buildInfo);
}

// ─────────────────────────── Pure Helpers ───────────────────────────

function deriveStreamSeed(docSeed: number, label: string): number {
  const h = hashString(label);
  const mixed = Math.imul((docSeed | 0) ^ h, 0x9e3779b1) ^ (h >>> 16);
  return mixed >>> 0;
}

function resolvePaintStatic(
  paint: Paint | null | undefined,
  palette?: Record<string, string>,
): ResolvedPaint | undefined {
  if (paint === null || paint === undefined) return undefined;
  if (typeof paint === "string") {
    const r = parseColor(paint, palette);
    return r.ok ? { type: "solid", color: r.color } : undefined;
  }
  if (paint.type === "linear") {
    return {
      type: "linear",
      x1: paint.x1,
      y1: paint.y1,
      x2: paint.x2,
      y2: paint.y2,
      stops: paint.stops.map((s) => {
        const r = parseColor(s.color, palette);
        return { offset: s.offset, color: r.ok ? r.color : ([0, 0, 0, 1] as RGBA) };
      }),
    };
  }
  return {
    type: "radial",
    cx: paint.cx,
    cy: paint.cy,
    r: paint.r,
    fx: paint.fx ?? paint.cx,
    fy: paint.fy ?? paint.cy,
    stops: paint.stops.map((s) => {
      const r = parseColor(s.color, palette);
      return { offset: s.offset, color: r.ok ? r.color : ([0, 0, 0, 1] as RGBA) };
    }),
  };
}

function resolveStrokeStatic(
  stroke: Stroke | null | undefined,
  palette?: Record<string, string>,
): ResolvedStroke | undefined {
  if (!stroke) return undefined;
  const r = parseColor(stroke.color, palette);
  return {
    color: r.ok ? r.color : [0, 0, 0, 1],
    width: stroke.width,
    cap: stroke.cap ?? "butt",
    join: stroke.join ?? "miter",
    ...(stroke.dash ? { dash: [...stroke.dash] } : {}),
    ...(stroke.dashOffset !== undefined ? { dashOffset: stroke.dashOffset } : {}),
  };
}

function shapeToBaseSegs(node: ShapeNode | EmitterNode["particle"]): PathSeg[] {
  if (node.type === "path") {
    const pr = parsePath(node.d);
    return pr.ok ? pr.segs : [];
  }
  if (node.type === "ellipse") {
    return ellipseToPath(node.cx ?? 0, node.cy ?? 0, node.rx, node.ry);
  }
  return rectToPath(node.cx ?? 0, node.cy ?? 0, node.width, node.height, node.radius ?? 0);
}

function compileExprOrNull(src: string | undefined): ExprNode | null {
  if (!src) return null;
  const pr = parseExpr(src);
  return pr.ok ? pr.ast : null;
}

function drawRange(rng: SeededRng, spec: number | [number, number] | undefined, fallback = 0): number {
  if (spec === undefined) return fallback;
  if (typeof spec === "number") return spec;
  return spec[0] === spec[1] ? spec[0] : rng.range(spec[0], spec[1]);
}

function isSpringAtRest(value: number, target: number, velocity: number): boolean {
  return (
    Math.abs(value - target) <= REST_EPS * Math.max(1, Math.abs(target)) &&
    Math.abs(velocity) <= REST_EPS
  );
}

function shiftAngleNear(from: number, to: number): number {
  const d = to - from;
  if (d > 180 || d < -180) {
    return from + Math.round(d / 360) * 360;
  }
  return from;
}

function stepSmoothState(state: { s: number; v: number }, g: number, smooth: number, h: number): void {
  const omega = SMOOTH_OMEGA_FACTOR / smooth;
  const exp = Math.exp(-omega * h);
  const d = state.s - g;
  const temp = (state.v + omega * d) * h;
  state.v = (state.v - omega * temp) * exp;
  state.s = g + (d + temp) * exp;
}

function stepSingleSpring(b: RuntimeBinding, g: number, h: number): void {
  const sp = b.tpl.spring;
  if (!sp) return;
  if (sp.kind === "smooth") {
    stepSmoothState(b, g, sp.smooth, h);
  } else {
    const a = (sp.stiffness * (g - b.s) - sp.damping * b.v) / sp.mass;
    b.v += a * h;
    b.s += b.v * h;
  }
}

// ─────────────────────────── Scene Compilation (once per component / root) ───────────────────────────

function compileScene(
  scene: Pick<ComponentDef, "nodes" | "poses" | "clips" | "machine" | "bindings">,
  palette: Record<string, string> | undefined,
  compiledFonts: Map<string, ParsedFont>,
  compInputDefs: Map<string, Map<string, InputDef>>,
): CompiledScene {
  const nodes: CompiledNodeTemplate[] = [];
  const nodeIndexById = new Map<string, number>();
  const nodeById = new Map<string, Node>();

  // Index inputs first so text templates, actions, and instance mappings know parent input types
  const inputDefs = new Map<string, InputDef>();
  if (scene.machine?.inputs) {
    for (const [name, def] of Object.entries(scene.machine.inputs)) {
      inputDefs.set(name, def);
    }
  }

  const registerNodes = (list: Node[], parentIndex: number): void => {
    for (const node of list) {
      const idx = nodes.length;
      nodeIndexById.set(node.id, idx);
      nodeById.set(node.id, node);

      let baseSegs: PathSeg[] = [];
      let staticFill: ResolvedPaint | undefined;
      let hasGradientFill = false;
      let staticStroke: ResolvedStroke | undefined;
      let staticShadow: { color: RGBA; blur: number; x: number; y: number } | undefined;
      let fillRule: "nonzero" | "evenodd" = "nonzero";
      let textFont: ParsedFont | null | undefined;
      let textTemplate: TemplatePart[] | undefined;
      let textClockMask = 0;
      let emitterResolvedColors: ResolvedPaint[] | undefined;
      let instanceOf: string | undefined;
      let inputMappings: CompiledInputMapping[] | undefined;
      let mappingClockMask = 0;

      if (node.type === "path" || node.type === "ellipse" || node.type === "rect" || node.type === "text") {
        if (node.type === "text") {
          textFont = compiledFonts.get(node.font) ?? null;
          const tp = parseTextTemplate(node.text);
          textTemplate = tp.ok ? tp.parts : [{ kind: "literal", text: node.text }];
          for (const part of textTemplate) {
            if (part.kind !== "expr") continue;
            if (part.bareIdent !== undefined && inputDefs.get(part.bareIdent)?.type === "string") continue;
            textClockMask |= analyzeExprClockMask(part.ast);
          }
        } else {
          baseSegs = shapeToBaseSegs(node);
        }
        staticFill = resolvePaintStatic(node.fill, palette);
        hasGradientFill = typeof node.fill === "object" && node.fill !== null;
        staticStroke = resolveStrokeStatic(node.stroke, palette);
        fillRule = node.type === "text" ? "nonzero" : (node.fillRule ?? "nonzero");
        if (node.shadow) {
          const sc = parseColor(node.shadow.color, palette);
          staticShadow = {
            color: sc.ok ? sc.color : [0, 0, 0, 1],
            blur: node.shadow.blur,
            x: node.shadow.x ?? 0,
            y: node.shadow.y ?? 0,
          };
        }
      } else if (node.type === "emitter") {
        emitterResolvedColors = [];
        if (node.colors && node.colors.length > 0) {
          for (const c of node.colors) {
            const parsed = parseColor(c, palette);
            if (parsed.ok) emitterResolvedColors.push({ type: "solid", color: parsed.color });
          }
        }
      } else if (node.type === "instance") {
        const inst = node as InstanceNode;
        instanceOf = inst.of;
        const childDefs = compInputDefs.get(inst.of);
        if (inst.inputs && childDefs) {
          inputMappings = [];
          for (const [inName, rawVal] of Object.entries(inst.inputs)) {
            const def = childDefs.get(inName);
            if (!def) continue;
            if (def.type === "number" || def.type === "bool") {
              if (typeof rawVal === "string") {
                const ast = compileExprOrNull(rawVal);
                if (ast) {
                  const cm = analyzeExprClockMask(ast);
                  mappingClockMask |= cm;
                  inputMappings.push({ inputName: inName, inputType: def.type, kind: "expr", ast, clockMask: cm });
                }
              } else {
                inputMappings.push({ inputName: inName, inputType: def.type, kind: "const", val: rawVal, clockMask: 0 });
              }
            } else if (def.type === "trigger" && typeof rawVal === "string") {
              const ast = compileExprOrNull(rawVal);
              if (ast) {
                const cm = analyzeExprClockMask(ast);
                mappingClockMask |= cm;
                inputMappings.push({ inputName: inName, inputType: "trigger", kind: "expr", ast, clockMask: cm });
              }
            } else if (def.type === "string" && typeof rawVal === "string") {
              const tp = parseTextTemplate(rawVal);
              const parts: TemplatePart[] = tp.ok ? tp.parts : [{ kind: "literal", text: rawVal }];
              let cm = 0;
              for (const part of parts) {
                if (part.kind !== "expr") continue;
                if (part.bareIdent !== undefined && inputDefs.get(part.bareIdent)?.type === "string") continue;
                cm |= analyzeExprClockMask(part.ast);
              }
              mappingClockMask |= cm;
              inputMappings.push({ inputName: inName, inputType: "string", kind: "template", parts, clockMask: cm });
            }
          }
        }
      }

      const defaultOriginX = node.type === "text" ? (node.at?.[0] ?? 0) : 0;
      const defaultOriginY = node.type === "text" ? (node.at?.[1] ?? 0) : 0;

      const cn: CompiledNodeTemplate = {
        index: idx,
        id: node.id,
        node,
        parentIndex,
        childIndices: [],
        clipNodeIndex: -1,
        originX: node.origin?.[0] ?? defaultOriginX,
        originY: node.origin?.[1] ?? defaultOriginY,
        baseSegs,
        staticFill,
        hasGradientFill,
        staticStroke,
        staticShadow,
        fillRule,
        blend: node.blend,
        emitterResolvedColors,
        textFont,
        textTemplate,
        textClockMask,
        instanceOf,
        inputMappings,
        mappingClockMask,
      };
      nodes.push(cn);
      if (parentIndex >= 0) {
        nodes[parentIndex].childIndices.push(idx);
      }
      if (node.type === "group") {
        registerNodes((node as GroupNode).children, idx);
      }
    }
  };
  registerNodes(scene.nodes, -1);

  const clockTextNodeIndices: number[] = [];
  const clockInstanceNodeIndices: number[] = [];
  let staticClockMask = 0;

  for (const cn of nodes) {
    if (cn.node.clip !== undefined) {
      cn.clipNodeIndex = nodeIndexById.get(cn.node.clip) ?? -1;
    }
    if (cn.textClockMask !== 0) {
      clockTextNodeIndices.push(cn.index);
      staticClockMask |= cn.textClockMask;
    }
    if (cn.mappingClockMask !== 0) {
      clockInstanceNodeIndices.push(cn.index);
      staticClockMask |= cn.mappingClockMask;
    }
    if (cn.node.type === "emitter") {
      const p = cn.node.particle;
      const pLocal = nodeLocalMatrix(
        p.x ?? 0,
        p.y ?? 0,
        p.origin?.[0] ?? 0,
        p.origin?.[1] ?? 0,
        p.rotation ?? 0,
        p.skewX ?? 0,
        p.scaleX ?? 1,
        p.scaleY ?? 1,
      );
      let pShadow: { color: RGBA; blur: number; x: number; y: number } | undefined;
      if (p.shadow) {
        const sc = parseColor(p.shadow.color, palette);
        pShadow = {
          color: sc.ok ? sc.color : [0, 0, 0, 1],
          blur: p.shadow.blur,
          x: p.shadow.x ?? 0,
          y: p.shadow.y ?? 0,
        };
      }
      cn.particleCompiled = {
        segs: shapeToBaseSegs(p),
        localMat: pLocal,
        opacity: p.opacity ?? 1,
        visible: p.visible ?? true,
        fill: resolvePaintStatic(p.fill, palette),
        stroke: resolveStrokeStatic(p.stroke, palette),
        fillRule: p.fillRule ?? "nonzero",
        shadow: pShadow,
        blend: p.blend,
        clipNodeIndex: p.clip ? (nodeIndexById.get(p.clip) ?? -1) : -1,
      };
    }
  }

  // Compile poses & clips
  const compiledPoses = compilePoses({ poses: scene.poses, palette }, nodeById);
  const compiledClips = compileClips({ clips: scene.clips, palette }, nodeById, compiledPoses);

  // Rest property cache
  const restValues = new Map<string, InternalValue>();
  const propKinds = new Map<string, PropKind>();

  const registerProp = (propPath: string): void => {
    if (restValues.has(propPath)) return;
    const parsed = parsePropPath(propPath);
    if (!parsed) return;
    const node = nodeById.get(parsed.nodeId);
    if (!node) return;
    const kind = getPropKind(node, parsed.prop);
    if (!kind) return;
    propKinds.set(propPath, kind);
    const rawRest = getRestPropValue(node, parsed.prop);
    if (kind === "path") {
      const idx = nodeIndexById.get(parsed.nodeId)!;
      restValues.set(propPath, nodes[idx].baseSegs);
    } else if (kind === "color") {
      const r = parseColor((rawRest as string) ?? "#00000000", palette);
      restValues.set(propPath, r.ok ? r.color : [0, 0, 0, 0]);
    } else if (kind === "boolean") {
      restValues.set(propPath, (rawRest as boolean) ?? true);
    } else {
      restValues.set(propPath, (rawRest as number) ?? 0);
    }
  };

  for (const pose of compiledPoses.values()) {
    for (const propPath of pose.keys()) registerProp(propPath);
  }
  for (const clip of compiledClips.values()) {
    for (const propPath of clip.drivenProps) registerProp(propPath);
  }
  if (scene.bindings) {
    for (const b of scene.bindings) {
      for (const tp of expandScaleAlias(b.target)) registerProp(tp);
    }
  }

  // Compile actions helper (supports both local inputs and direct child `instanceId.inputName`)
  const parseActionTarget = (
    key: string,
  ): { childId?: string; inputName: string; def?: InputDef } => {
    const dot = key.indexOf(".");
    if (dot > 0) {
      const childId = key.slice(0, dot);
      const inputName = key.slice(dot + 1);
      const instNode = nodeById.get(childId);
      const def =
        instNode?.type === "instance" ? compInputDefs.get(instNode.of)?.get(inputName) : undefined;
      return { childId, inputName, def };
    }
    return { inputName: key, def: inputDefs.get(key) };
  };

  const compileActionList = (actions: Action[] | undefined): CompiledAction[] => {
    if (!actions || actions.length === 0) return [];
    const out: CompiledAction[] = [];
    for (const raw of actions) {
      if ("fire" in raw) {
        const t = parseActionTarget(raw.fire);
        out.push({ kind: "fire", childId: t.childId, inputName: t.inputName });
      } else if ("toggle" in raw) {
        const t = parseActionTarget(raw.toggle);
        out.push({ kind: "toggle", childId: t.childId, inputName: t.inputName });
      } else if ("set" in raw) {
        const entries: Extract<CompiledAction, { kind: "set" }>["entries"] = [];
        for (const [k, v] of Object.entries(raw.set)) {
          const t = parseActionTarget(k);
          if (!t.def || t.def.type === "trigger") continue;
          if (typeof v === "string") {
            if (t.def.type === "string") {
              entries.push({
                childId: t.childId,
                inputName: t.inputName,
                targetType: "string",
                spec: { kind: "literal", val: v },
              });
            } else {
              const ast = compileExprOrNull(v);
              if (ast) {
                entries.push({
                  childId: t.childId,
                  inputName: t.inputName,
                  targetType: t.def.type,
                  spec: { kind: "expr", ast },
                });
              }
            }
          } else {
            entries.push({
              childId: t.childId,
              inputName: t.inputName,
              targetType: t.def.type,
              spec: { kind: "literal", val: v },
            });
          }
        }
        out.push({ kind: "set", entries });
      } else if ("emit" in raw) {
        out.push({ kind: "emit", name: raw.emit, data: raw.data });
      }
    }
    return out;
  };

  // Compile layers
  const layers: CompiledLayerTemplate[] = [];
  if (scene.machine?.layers) {
    for (const layerDef of scene.machine.layers) {
      const states = new Map<string, CompiledState>();
      for (const [sName, sDef] of Object.entries(layerDef.states)) {
        let blend: CompiledState["blend"] = null;
        if (sDef.blend) {
          const clipsSorted = sDef.blend.clips
            .map((bc) => ({ clip: compiledClips.get(bc.clip)!, at: bc.at }))
            .filter((x) => x.clip !== undefined)
            .sort((a, b) => a.at - b.at);
          blend = { input: sDef.blend.input, clips: clipsSorted };
        }
        states.set(sName, {
          name: sName,
          raw: sDef,
          clip: sDef.clip ? (compiledClips.get(sDef.clip) ?? null) : null,
          pose: sDef.pose ? (compiledPoses.get(sDef.pose) ?? null) : null,
          blend,
          speedNum: typeof sDef.speed === "number" ? sDef.speed : 1,
          speedAst: typeof sDef.speed === "string" ? compileExprOrNull(sDef.speed) : null,
          onEnter: compileActionList(sDef.onEnter),
          onExit: compileActionList(sDef.onExit),
        });
      }

      const transitions: CompiledTransition[] = (layerDef.transitions ?? []).map((tr) => {
        const fromList = Array.isArray(tr.from) ? tr.from : [tr.from];
        const fromAll = fromList.includes("*");
        const whenAst = compileExprOrNull(tr.when);
        const clockMask = whenAst ? analyzeExprClockMask(whenAst) : 0;
        return {
          raw: tr,
          fromAll,
          fromSet: new Set(fromList),
          to: tr.to,
          whenAst,
          clockMask,
          afterSpec: tr.after,
          onDone: tr.onDone === true,
          duration: tr.duration ?? 0.2,
          easeFn: resolveEase(tr.ease),
        };
      });

      layers.push({
        name: layerDef.name,
        mode: layerDef.mode ?? "override",
        initial: layerDef.initial,
        states,
        transitions,
      });
    }
  }

  // Compile listeners (split pointer vs event listeners)
  const pointerListeners: CompiledPointerListenerTemplate[] = [];
  const eventListeners: CompiledEventListenerTemplate[] = [];
  if (scene.machine?.listeners) {
    for (let index = 0; index < scene.machine.listeners.length; index++) {
      const ls = scene.machine.listeners[index];
      const whenAst = compileExprOrNull(ls.when);
      const actions = compileActionList(ls.do);
      if (ls.on === "event") {
        eventListeners.push({
          index,
          from: ls.from,
          name: ls.name ?? "",
          whenAst,
          actions,
        });
      } else {
        const targetNodeIndex = ls.target ? (nodeIndexById.get(ls.target) ?? -1) : -1;
        pointerListeners.push({
          index,
          on: ls.on,
          targetNodeIndex,
          pass: ls.pass === true,
          whenAst,
          actions,
        });
      }
    }
  }

  // Compile bindings
  const bindings: CompiledBindingTemplate[] = [];
  if (scene.bindings) {
    for (const b of scene.bindings) {
      const exprAst = compileExprOrNull(b.expr);
      if (!exprAst) continue;
      const weightAst = compileExprOrNull(b.weight);
      const clockMask =
        analyzeExprClockMask(exprAst) | (weightAst ? analyzeExprClockMask(weightAst) : 0);
      let spring: CompiledBindingTemplate["spring"];
      if (b.spring) {
        if ("smooth" in b.spring) {
          spring = { kind: "smooth", smooth: b.spring.smooth };
        } else {
          spring = {
            kind: "phys",
            stiffness: b.spring.stiffness,
            damping: b.spring.damping,
            mass: b.spring.mass ?? 1,
          };
        }
      }
      bindings.push({
        raw: b,
        targetPaths: expandScaleAlias(b.target),
        exprAst,
        weightAst,
        clockMask,
        mode: b.mode ?? "add",
        output: b.output ?? "value",
        gain: b.gain ?? 1,
        clamp: b.clamp,
        spring,
      });
      staticClockMask |= clockMask;
    }
  }

  return {
    nodes,
    nodeIndexById,
    nodeById,
    restValues,
    propKinds,
    inputDefs,
    layers,
    pointerListeners,
    eventListeners,
    bindings,
    clockTextNodeIndices,
    clockInstanceNodeIndices,
    staticClockMask,
  };
}

// ─────────────────────────── WispInstance Implementation ───────────────────────────

export function createInstance(doc: WispDoc, opts?: InstanceOptions): WispInstance {
  const docSeed = opts?.seed ?? 1;
  const palette = doc.palette;

  let background: RGBA | null = null;
  if (doc.artboard.background) {
    const r = parseColor(doc.artboard.background, palette);
    background = r.ok ? r.color : null;
  }

  // 0. Parse embedded TrueType fonts once
  const compiledFonts = new Map<string, ParsedFont>();
  if (doc.fonts) {
    for (const [fName, fDef] of Object.entries(doc.fonts)) {
      const res = parseTrueTypeBase64(fDef.data);
      if (res.ok) compiledFonts.set(fName, res.font);
    }
  }

  // 1. Pre-index component input defs, then compile each component ONCE and root ONCE
  const compInputDefs = new Map<string, Map<string, InputDef>>();
  if (doc.components) {
    for (const [compName, comp] of Object.entries(doc.components)) {
      const m = new Map<string, InputDef>();
      if (comp.machine?.inputs) {
        for (const [k, def] of Object.entries(comp.machine.inputs)) m.set(k, def);
      }
      compInputDefs.set(compName, m);
    }
  }

  const compiledComponents = new Map<string, CompiledScene>();
  if (doc.components) {
    for (const [compName, comp] of Object.entries(doc.components)) {
      compiledComponents.set(compName, compileScene(comp, palette, compiledFonts, compInputDefs));
    }
  }
  const compiledRoot = compileScene(doc, palette, compiledFonts, compInputDefs);

  // 2. Global simulation state & pointer state
  let simTime = 0;
  let lastDt = 0;
  let substepAccum = 0;
  let hasAdvanced = false;
  let hostDirty = false;
  let inAdvance = false;
  let isSettled = false;

  let pointerHasMoved = false;
  let pointerX = doc.artboard.width * 0.5;
  let pointerY = doc.artboard.height * 0.5;
  let prevStepPointerX = pointerX;
  let prevStepPointerY = pointerY;
  let pointerPresent = false;
  let pointerInside = false;
  let pointerDown = false;
  let pointerVx = 0;
  let pointerVy = 0;
  let pointerSpeed = 0;
  let pointerIdle = 1e9;
  let pointerMovedSinceStep = false;
  const pointerQueue: QueuedPointerEvent[] = [];

  const isInArtboard = (x: number, y: number): boolean =>
    x >= 0 && x <= doc.artboard.width && y >= 0 && y <= doc.artboard.height;

  const markHostDirty = (): void => {
    hostDirty = true;
    isSettled = false;
  };

  // Event subscribers
  type ListenerCb = (e: WispEvent) => void;
  const eventSubscribers: Record<WispEvent["type"] | "*", Set<ListenerCb>> = {
    event: new Set(),
    statechange: new Set(),
    input: new Set(),
    "*": new Set(),
  };

  const emitToHost = (ev: WispEvent): void => {
    for (const cb of eventSubscribers[ev.type]) cb(ev);
    for (const cb of eventSubscribers["*"]) cb(ev);
  };

  const emitScopeEvent = (scope: RuntimeScope, name: string, data?: unknown): void => {
    if (inAdvance) scope.stepEventEmitted = true;
    if (scope.path.length === 0) {
      emitToHost({ type: "event", name, data, time: simTime });
    } else {
      emitToHost({ type: "event", name, data, time: simTime, source: scope.path });
      if (scope.parent) {
        scope.parent.nextChildEvents.push({ fromId: scope.nodeId, name });
      }
    }
  };

  // 3. Instantiate RuntimeScope tree (root + all expanded instances recursively)
  const rollAfterDelays = (layerRng: SeededRng, transitions: CompiledTransition[]): number[] =>
    transitions.map((tr) =>
      tr.afterSpec === undefined ? Infinity : drawRange(layerRng, tr.afterSpec, 0),
    );

  const allScopes: RuntimeScope[] = [];
  let nextScopeOrder = 0;

  const createScope = (
    compiled: CompiledScene,
    path: string,
    nodeId: string,
    ofName: string,
    parent: RuntimeScope | null,
    hostNodeIndex: number,
    scopeDepth: number,
    mappedNames: Set<string>,
  ): RuntimeScope => {
    const scopeOrder = nextScopeOrder++;
    const scopeSeed = path === "" ? docSeed : deriveStreamSeed(docSeed, `instance:${path}`);
    const randRng = new SeededRng(deriveStreamSeed(scopeSeed, "rand"));

    const inputValues = new Map<string, number | boolean | string>();
    const smoothedInputs: RuntimeScope["smoothedInputs"] = [];
    for (const [name, def] of compiled.inputDefs) {
      if (def.type === "bool") {
        inputValues.set(name, def.default ?? false);
      } else if (def.type === "number") {
        let v = def.default ?? 0;
        if (def.min !== undefined && v < def.min) v = def.min;
        if (def.max !== undefined && v > def.max) v = def.max;
        inputValues.set(name, v);
        if (def.smooth !== undefined && def.smooth > 0) {
          smoothedInputs.push({ name, smooth: def.smooth, s: v, v: 0, mapped: mappedNames.has(name) });
        }
      } else if (def.type === "string") {
        inputValues.set(
          name,
          sanitizeStringInput(def.default ?? "", def.maxLength ?? DEFAULT_STRING_MAX_LENGTH),
        );
      }
    }

    const layers: RuntimeLayer[] = [];
    const layerByName = new Map<string, RuntimeLayer>();
    for (const lt of compiled.layers) {
      const layerRng = new SeededRng(deriveStreamSeed(scopeSeed, `layer:${lt.name}`));
      const rl: RuntimeLayer = {
        tpl: lt,
        rng: layerRng,
        currentState: lt.initial,
        stateTime: 0,
        prevStateTime: 0,
        afterDelays: rollAfterDelays(layerRng, lt.transitions),
        transition: null,
      };
      layers.push(rl);
      layerByName.set(lt.name, rl);
    }

    const bindings: RuntimeBinding[] = [];
    const springBindings: RuntimeBinding[] = [];
    for (const bt of compiled.bindings) {
      const rb: RuntimeBinding = {
        tpl: bt,
        springInitialized: false,
        s: 0,
        v: 0,
        lastTarget: 0,
        prevOutputs: [0, 0],
        movedOnLastStep: false,
      };
      bindings.push(rb);
      if (bt.spring) springBindings.push(rb);
    }

    const emitters: RuntimeEmitter[] = [];
    const emitterByNodeIdx = new Map<number, RuntimeEmitter>();
    const nCount = compiled.nodes.length;
    const scopeMats: Mat[] = new Array(nCount);
    const worldMats: Mat[] = new Array(nCount);
    const currentSegs: PathSeg[][] = new Array(nCount);
    const textCache: (TextLayoutCache | undefined)[] = new Array(nCount);

    for (let i = 0; i < nCount; i++) {
      const cn = compiled.nodes[i];
      scopeMats[i] = identity();
      worldMats[i] = identity();
      currentSegs[i] = cn.baseSegs;
      if (cn.node.type === "text") {
        textCache[i] = {};
      } else if (cn.node.type === "emitter") {
        const em: RuntimeEmitter = {
          nodeIndex: i,
          node: cn.node,
          rng: new SeededRng(deriveStreamSeed(scopeSeed, `emitter:${cn.id}`)),
          spawnAccum: 0,
          nextParticleSeq: 0,
          particles: [],
          currentRate: cn.node.rate ?? 0,
          resolvedColors: cn.emitterResolvedColors ?? [],
        };
        emitters.push(em);
        emitterByNodeIdx.set(i, em);
      }
    }

    const scope: RuntimeScope = {
      compiled,
      path,
      nodeId,
      ofName,
      parent,
      hostNodeIndex,
      scopeDepth,
      scopeOrder,
      seed: scopeSeed,
      randRng,
      childByLocalNodeIdx: new Map(),
      childByNodeId: new Map(),
      childrenInOrder: [],
      globalNodeIdx: new Int32Array(nCount),
      inputValues,
      stepInputValues: new Map(inputValues),
      smoothedInputs,
      nextTriggers: new Set(),
      currentTriggers: new Set(),
      triggerPrevCond: new Map(),
      currentChildEvents: [],
      nextChildEvents: [],
      layers,
      layerByName,
      bindings,
      springBindings,
      emitters,
      emitterByNodeIdx,
      workingProps: new Map(),
      prevFinalProps: new Map(),
      scopeMats,
      worldMats,
      scopeOriginsX: new Float64Array(nCount),
      scopeOriginsY: new Float64Array(nCount),
      worldOpacities: new Float64Array(nCount),
      worldVisible: new Uint8Array(nCount),
      currentSegs,
      textCache,
      localPointerX: pointerX,
      localPointerY: pointerY,
      localPointerVx: 0,
      localPointerVy: 0,
      localPointerSpeed: 0,
      activeLayerConsumedTriggers: null,
      activeWhenReadTriggers: null,
      readLivePropsInExpr: false,
      evalEnv: null as unknown as ExprEvalEnv,
      stepPointerDispatched: false,
      stepTriggerPending: false,
      stepStateChanged: false,
      stepActionRan: false,
      stepEventEmitted: false,
      stepMappedInputChanged: false,
      lastStepQuiet: false,
      lastStepQuietReason: null,
    };

    const readNumericProp = (propPath: string, live: boolean): number => {
      const parsed = parsePropPath(propPath);
      if (!parsed) return 0;
      const concrete = parsed.prop === "scale" ? `${parsed.nodeId}.scaleX` : propPath;
      const map = live ? scope.workingProps : scope.prevFinalProps;
      const v = map.get(concrete);
      if (typeof v === "number") return v;
      const rest = compiled.restValues.get(concrete);
      if (typeof rest === "number") return rest;
      const node = compiled.nodeById.get(parsed.nodeId);
      if (!node) return 0;
      const raw = getRestPropValue(node, parsed.prop === "scale" ? "scaleX" : parsed.prop);
      return typeof raw === "number" ? raw : 0;
    };

    scope.evalEnv = {
      time: 0,
      dt: 0,
      pointerX,
      pointerY,
      pointerPresent,
      pointerInside,
      pointerDown,
      pointerVx: 0,
      pointerVy: 0,
      pointerSpeed: 0,
      pointerIdle,
      stateTime: 0,
      stateLoops: 0,
      stateDone: false,
      getInput(name: string): number {
        const def = compiled.inputDefs.get(name);
        if (!def) return 0;
        if (def.type === "trigger") {
          const isSet =
            scope.currentTriggers.has(name) &&
            !(scope.activeLayerConsumedTriggers && scope.activeLayerConsumedTriggers.has(name));
          if (isSet && scope.activeWhenReadTriggers) scope.activeWhenReadTriggers.add(name);
          return isSet ? 1 : 0;
        }
        const v = scope.stepInputValues.get(name);
        if (typeof v === "boolean") return v ? 1 : 0;
        return typeof v === "number" ? v : 0;
      },
      getStringInput(name: string): string | undefined {
        const def = compiled.inputDefs.get(name);
        if (!def || def.type !== "string") return undefined;
        const v = scope.stepInputValues.get(name);
        return typeof v === "string" ? v : "";
      },
      isState(layerName: string, stateName: string): number {
        const l = scope.layerByName.get(layerName);
        return l && l.currentState === stateName ? 1 : 0;
      },
      mixState(layerName: string, stateName: string): number {
        const l = scope.layerByName.get(layerName);
        if (!l) return 0;
        if (!l.transition) return l.currentState === stateName ? 1 : 0;
        const { to, elapsed, duration, easeFn, weightSnapshot } = l.transition;
        const w = duration <= 0 ? 1 : easeFn(clamp(elapsed / duration, 0, 1));
        const fromW = weightSnapshot.get(stateName) ?? 0;
        return (1 - w) * fromW + (stateName === to ? w : 0);
      },
      wx(nid: string): number {
        const idx = compiled.nodeIndexById.get(nid);
        return idx !== undefined ? scope.scopeOriginsX[idx] : 0;
      },
      wy(nid: string): number {
        const idx = compiled.nodeIndexById.get(nid);
        return idx !== undefined ? scope.scopeOriginsY[idx] : 0;
      },
      prop(propPath: string): number {
        return readNumericProp(propPath, scope.readLivePropsInExpr);
      },
      rand(): number {
        return scope.randRng.next();
      },
      noiseSeed: scopeSeed,
    };

    allScopes.push(scope);

    // Instantiate child component instances in document order
    for (let i = 0; i < nCount; i++) {
      const cn = compiled.nodes[i];
      if (cn.node.type !== "instance" || !cn.instanceOf) continue;
      const childComp = compiledComponents.get(cn.instanceOf);
      if (!childComp) continue;
      const childMapped = new Set<string>();
      if (cn.inputMappings) {
        for (const m of cn.inputMappings) childMapped.add(m.inputName);
      }
      const childPath = path === "" ? cn.id : `${path}/${cn.id}`;
      const childScope = createScope(
        childComp,
        childPath,
        cn.id,
        cn.instanceOf,
        scope,
        i,
        scopeDepth + 1,
        childMapped,
      );
      scope.childByLocalNodeIdx.set(i, childScope);
      scope.childByNodeId.set(cn.id, childScope);
      scope.childrenInOrder.push(childScope);
    }

    return scope;
  };

  const rootScope = createScope(compiledRoot, "", "", "", null, -1, 0, new Set());

  // 4. Assign global DFS preorder indices, subtree intervals, and global tree depth across expanded tree
  const globalSubtreeEndList: number[] = [];
  const globalDepthList: number[] = [];

  const assignGlobalIndices = (scope: RuntimeScope, parentGlobalDepth: number): void => {
    const nodes = scope.compiled.nodes;
    const visitLocal = (localIdx: number, depth: number): void => {
      const gIdx = globalSubtreeEndList.length;
      scope.globalNodeIdx[localIdx] = gIdx;
      globalSubtreeEndList.push(gIdx);
      globalDepthList.push(depth);

      const cn = nodes[localIdx];
      if (cn.node.type === "group") {
        for (let i = 0; i < cn.childIndices.length; i++) {
          visitLocal(cn.childIndices[i], depth + 1);
        }
      } else if (cn.node.type === "instance") {
        const child = scope.childByLocalNodeIdx.get(localIdx);
        if (child) {
          assignGlobalIndices(child, depth);
        }
      }
      globalSubtreeEndList[gIdx] = globalSubtreeEndList.length - 1;
    };

    for (let i = 0; i < nodes.length; i++) {
      if (nodes[i].parentIndex === -1) {
        visitLocal(i, parentGlobalDepth + 1);
      }
    }
  };
  assignGlobalIndices(rootScope, -1);

  const globalSubtreeEnd = Int32Array.from(globalSubtreeEndList);
  const globalDepth = Int32Array.from(globalDepthList);

  // 5. Collect global pointer listeners across all scopes
  const globalPointerListeners: GlobalPointerListener[] = [];
  const listenerTargets: number[] = [];
  const seenTargets = new Set<number>();

  for (const scope of allScopes) {
    for (const tpl of scope.compiled.pointerListeners) {
      const globalTargetIdx =
        tpl.targetNodeIndex >= 0 ? scope.globalNodeIdx[tpl.targetNodeIndex] : -1;
      const globalTargetDepth = globalTargetIdx >= 0 ? globalDepth[globalTargetIdx] : -1;
      globalPointerListeners.push({
        scope,
        tpl,
        globalTargetIdx,
        globalTargetDepth,
        scopeDepth: scope.scopeDepth,
        scopeOrder: scope.scopeOrder,
        listenerIndex: tpl.index,
      });
      if (!seenTargets.has(globalTargetIdx)) {
        seenTargets.add(globalTargetIdx);
        listenerTargets.push(globalTargetIdx);
      }
    }
  }

  const targetHoveredHitOrder = new Map<number, number>();
  const targetPressed = new Map<number, boolean>();
  for (const t of listenerTargets) targetPressed.set(t, false);

  // ─────────────────────────── Scope Helpers ───────────────────────────

  const syncScopeStepInputValues = (scope: RuntimeScope): void => {
    scope.stepInputValues = new Map(scope.inputValues);
    for (let i = 0; i < scope.smoothedInputs.length; i++) {
      const sm = scope.smoothedInputs[i];
      scope.stepInputValues.set(sm.name, sm.s);
    }
  };

  const syncScopeLocalPointer = (scope: RuntimeScope, parentWorldMat: Mat | null): void => {
    if (parentWorldMat === null) {
      scope.localPointerX = pointerX;
      scope.localPointerY = pointerY;
      scope.localPointerVx = pointerVx;
      scope.localPointerVy = pointerVy;
      scope.localPointerSpeed = pointerSpeed;
    } else {
      const inv = invert(parentWorldMat);
      if (inv !== null) {
        const [lx, ly] = applyPoint(inv, pointerX, pointerY);
        const lvx = inv[0] * pointerVx + inv[2] * pointerVy;
        const lvy = inv[1] * pointerVx + inv[3] * pointerVy;
        scope.localPointerX = lx;
        scope.localPointerY = ly;
        scope.localPointerVx = lvx;
        scope.localPointerVy = lvy;
        scope.localPointerSpeed = Math.hypot(lvx, lvy);
      } else {
        scope.localPointerX = 0;
        scope.localPointerY = 0;
        scope.localPointerVx = 0;
        scope.localPointerVy = 0;
        scope.localPointerSpeed = 0;
      }
    }
    const env = scope.evalEnv;
    env.time = simTime;
    env.dt = lastDt;
    env.pointerX = scope.localPointerX;
    env.pointerY = scope.localPointerY;
    env.pointerPresent = pointerPresent;
    env.pointerInside = pointerInside;
    env.pointerDown = pointerDown;
    env.pointerVx = scope.localPointerVx;
    env.pointerVy = scope.localPointerVy;
    env.pointerSpeed = scope.localPointerSpeed;
    env.pointerIdle = pointerIdle;
  };

  const syncScopeEvalEnv = (scope: RuntimeScope): void => {
    const parentMat =
      scope.parent !== null ? scope.parent.worldMats[scope.hostNodeIndex] : null;
    syncScopeLocalPointer(scope, parentMat);
  };

  const applyInputSet = (
    scope: RuntimeScope,
    name: string,
    rawVal: number | boolean | string,
    emitHostInputEvent: boolean,
  ): boolean => {
    const def = scope.compiled.inputDefs.get(name);
    if (!def || def.type === "trigger") return false;
    if (def.type === "bool") {
      if (typeof rawVal === "string") return false;
      const b = Boolean(rawVal);
      if (scope.inputValues.get(name) === b) return false;
      scope.inputValues.set(name, b);
      if (emitHostInputEvent && scope.path === "") {
        if (inAdvance) scope.stepEventEmitted = true;
        emitToHost({ type: "input", name, value: b, time: simTime });
      }
      return true;
    }
    if (def.type === "string") {
      if (typeof rawVal !== "string") return false;
      const s = sanitizeStringInput(rawVal, def.maxLength ?? DEFAULT_STRING_MAX_LENGTH);
      if (scope.inputValues.get(name) === s) return false;
      scope.inputValues.set(name, s);
      if (emitHostInputEvent && scope.path === "") {
        if (inAdvance) scope.stepEventEmitted = true;
        emitToHost({ type: "input", name, value: s, time: simTime });
      }
      return true;
    }
    if (typeof rawVal === "string") return false;
    let n = typeof rawVal === "boolean" ? (rawVal ? 1 : 0) : Number(rawVal);
    if (!Number.isFinite(n)) n = 0;
    if (def.min !== undefined && n < def.min) n = def.min;
    if (def.max !== undefined && n > def.max) n = def.max;
    if (scope.inputValues.get(name) === n) return false;
    scope.inputValues.set(name, n);
    if (emitHostInputEvent && scope.path === "") {
      if (inAdvance) scope.stepEventEmitted = true;
      emitToHost({ type: "input", name, value: n, time: simTime });
    }
    return true;
  };

  const executeActions = (scope: RuntimeScope, actions: CompiledAction[]): void => {
    if (inAdvance && actions.length > 0) scope.stepActionRan = true;
    syncScopeEvalEnv(scope);
    scope.readLivePropsInExpr = false;
    for (let i = 0; i < actions.length; i++) {
      const act = actions[i];
      if (act.kind === "fire") {
        const targetScope = act.childId ? scope.childByNodeId.get(act.childId) : scope;
        if (targetScope && targetScope.compiled.inputDefs.get(act.inputName)?.type === "trigger") {
          targetScope.nextTriggers.add(act.inputName);
        }
      } else if (act.kind === "toggle") {
        const targetScope = act.childId ? scope.childByNodeId.get(act.childId) : scope;
        if (targetScope && targetScope.compiled.inputDefs.get(act.inputName)?.type === "bool") {
          const next = !Boolean(targetScope.inputValues.get(act.inputName));
          applyInputSet(targetScope, act.inputName, next, true);
        }
      } else if (act.kind === "set") {
        for (let j = 0; j < act.entries.length; j++) {
          const entry = act.entries[j];
          const targetScope = entry.childId ? scope.childByNodeId.get(entry.childId) : scope;
          if (!targetScope) continue;
          if (entry.spec.kind === "literal") {
            applyInputSet(targetScope, entry.inputName, entry.spec.val, true);
          } else {
            const v = evalExpr(entry.spec.ast, scope.evalEnv);
            applyInputSet(
              targetScope,
              entry.inputName,
              entry.targetType === "bool" ? v !== 0 : v,
              true,
            );
          }
        }
      } else if (act.kind === "emit") {
        emitScopeEvent(scope, act.name, act.data);
      }
    }
  };

  const emitZeroTimeClipEvents = (scope: RuntimeScope, st: CompiledState): void => {
    if (!st.clip || st.clip.events.length === 0) return;
    for (const ev of st.clip.events) {
      if (ev.t === 0) {
        emitScopeEvent(scope, ev.name, ev.data);
      }
    }
  };

  // ─────────────────────────── Hit Testing & Global Pointer Dispatch ───────────────────────────

  let hitGeom: HitGeometryEntry[] = [];
  let cachedDisplayList: DisplayList = {
    width: doc.artboard.width,
    height: doc.artboard.height,
    background,
    ops: [],
  };

  const hitEntryAt = (entry: HitGeometryEntry, x: number, y: number): boolean => {
    for (let c = 0; c < entry.activeClips.length; c++) {
      const clip = entry.activeClips[c];
      const clipBounds = pathBounds(clip.segs, clip.worldMat);
      if (
        !clipBounds ||
        x < clipBounds.x ||
        x > clipBounds.x + clipBounds.width ||
        y < clipBounds.y ||
        y > clipBounds.y + clipBounds.height
      ) {
        return false;
      }
      const clipFlat = flattenPath(clip.segs, 0.5, clip.worldMat);
      if (!pointInSubpaths(x, y, clipFlat, clip.fillRule)) {
        return false;
      }
    }

    if (entry.hasFill) {
      const b = entry.worldBounds;
      if (!b || x < b.x || x > b.x + b.width || y < b.y || y > b.y + b.height) return false;
      if (entry.flattened === null) {
        entry.flattened = flattenPath(entry.segs, 0.5, entry.worldMat);
      }
      return pointInSubpaths(x, y, entry.flattened, entry.fillRule);
    }

    if (entry.hasStroke && entry.worldBounds) {
      const pad = entry.strokeWidth * matrixMaxScale(entry.worldMat) * 0.5;
      const sb = expandBounds(entry.worldBounds, pad);
      return x >= sb.x && x <= sb.x + sb.width && y >= sb.y && y <= sb.y + sb.height;
    }

    return false;
  };

  /**
   * Returns the front-most hit drawOrder index inside `targetGlobalIdx` at (x, y),
   * -1 if artboard-wide target (-1) is hit, or -2 if not hit.
   */
  const frontMostHitOrderForTarget = (targetGlobalIdx: number, x: number, y: number): number => {
    if (targetGlobalIdx === -1) {
      return isInArtboard(x, y) ? -1 : -2;
    }
    const end = globalSubtreeEnd[targetGlobalIdx];
    for (let i = hitGeom.length - 1; i >= 0; i--) {
      const entry = hitGeom[i];
      if (entry.globalNodeIdx < targetGlobalIdx || entry.globalNodeIdx > end) continue;
      if (hitEntryAt(entry, x, y)) return entry.drawOrder;
    }
    return -2;
  };

  const processPointerQueue = (): void => {
    if (pointerQueue.length === 0) return;
    if (inAdvance) rootScope.stepPointerDispatched = true;
    const rawEvents = pointerQueue.splice(0, pointerQueue.length);

    // SPEC §5.3 F3: collapse consecutive pointermove events to the last one
    const events: QueuedPointerEvent[] = [];
    for (const ev of rawEvents) {
      if (ev.kind === "move" && events.length > 0 && events[events.length - 1].kind === "move") {
        events[events.length - 1] = ev;
      } else {
        events.push(ev);
      }
    }

    const dispatchEnterLeave = (eventType: "pointerenter" | "pointerleave", targetIdx: number): void => {
      const matching: GlobalPointerListener[] = [];
      for (let i = 0; i < globalPointerListeners.length; i++) {
        const ls = globalPointerListeners[i];
        if (ls.tpl.on === eventType && ls.globalTargetIdx === targetIdx) {
          matching.push(ls);
        }
      }
      matching.sort(
        (a, b) =>
          b.scopeDepth - a.scopeDepth ||
          a.scopeOrder - b.scopeOrder ||
          a.listenerIndex - b.listenerIndex,
      );
      for (const ls of matching) {
        syncScopeEvalEnv(ls.scope);
        ls.scope.readLivePropsInExpr = false;
        if (ls.tpl.whenAst && evalExpr(ls.tpl.whenAst, ls.scope.evalEnv) === 0) continue;
        if (inAdvance) ls.scope.stepPointerDispatched = true;
        executeActions(ls.scope, ls.tpl.actions);
      }
    };

    /**
     * SPEC §5.3 & §21:
     * Order matching listeners by:
     * 1. front-most shape each listener's target actually hits globally (descending; artboard = -1 last)
     * 2. target nearer to that shape in the expanded tree (globalTargetDepth descending — inner scopes automatically beat enclosing scopes)
     * 3. scopeDepth descending (for artboard-wide listeners)
     * 4. scope document order, then listener array order
     * Stop after first matching listener runs unless `pass: true`.
     */
    const dispatchPrecedenceEvent = (
      eventType: "pointerdown" | "pointerup" | "click" | "pointermove",
      hitOrderByTarget: Map<number, number>,
    ): void => {
      const candidates: { ls: GlobalPointerListener; hitOrder: number }[] = [];
      for (let i = 0; i < globalPointerListeners.length; i++) {
        const ls = globalPointerListeners[i];
        if (ls.tpl.on !== eventType) continue;
        const hitOrder = hitOrderByTarget.get(ls.globalTargetIdx);
        if (hitOrder === undefined || hitOrder < -1) continue;
        candidates.push({ ls, hitOrder });
      }
      candidates.sort(
        (a, b) =>
          b.hitOrder - a.hitOrder ||
          b.ls.globalTargetDepth - a.ls.globalTargetDepth ||
          b.ls.scopeDepth - a.ls.scopeDepth ||
          a.ls.scopeOrder - b.ls.scopeOrder ||
          a.ls.listenerIndex - b.ls.listenerIndex,
      );
      for (const { ls } of candidates) {
        syncScopeEvalEnv(ls.scope);
        ls.scope.readLivePropsInExpr = false;
        if (ls.tpl.whenAst && evalExpr(ls.tpl.whenAst, ls.scope.evalEnv) === 0) continue;
        if (inAdvance) ls.scope.stepPointerDispatched = true;
        executeActions(ls.scope, ls.tpl.actions);
        if (!ls.tpl.pass) break;
      }
    };

    const updateHover = (x: number, y: number): Map<number, number> => {
      const hitOrderByTarget = new Map<number, number>();
      const entered: { t: number; hitOrder: number; depth: number }[] = [];
      const left: { t: number; hitOrder: number; depth: number }[] = [];

      for (const t of listenerTargets) {
        const prevHitOrder = targetHoveredHitOrder.get(t);
        const was = prevHitOrder !== undefined;
        const hitOrder = frontMostHitOrderForTarget(t, x, y);
        const now = hitOrder >= -1;
        if (now) hitOrderByTarget.set(t, hitOrder);
        if (!was && now) {
          targetHoveredHitOrder.set(t, hitOrder);
          entered.push({ t, hitOrder, depth: t >= 0 ? globalDepth[t] : -1 });
        } else if (was && now) {
          targetHoveredHitOrder.set(t, hitOrder);
        } else if (was && !now) {
          targetHoveredHitOrder.delete(t);
          left.push({ t, hitOrder: prevHitOrder, depth: t >= 0 ? globalDepth[t] : -1 });
        }
      }

      const byPrecedence = (
        a: { t: number; hitOrder: number; depth: number },
        b: { t: number; hitOrder: number; depth: number },
      ) => b.hitOrder - a.hitOrder || b.depth - a.depth || b.t - a.t;

      entered.sort(byPrecedence);
      left.sort(byPrecedence);
      for (const item of left) dispatchEnterLeave("pointerleave", item.t);
      for (const item of entered) dispatchEnterLeave("pointerenter", item.t);
      return hitOrderByTarget;
    };

    let cancelled = false;
    for (const ev of events) {
      if (ev.kind === "cancel") {
        pointerDown = false;
        for (const s of allScopes) s.evalEnv.pointerDown = false;
        targetPressed.clear();
        cancelled = true;
        continue;
      }
      if (cancelled && (ev.kind === "down" || ev.kind === "up")) {
        pointerDown = ev.kind === "down";
        for (const s of allScopes) s.evalEnv.pointerDown = pointerDown;
      }
      if (globalPointerListeners.length === 0) continue;
      if (ev.kind === "move") {
        const hitMap = updateHover(ev.x, ev.y);
        dispatchPrecedenceEvent("pointermove", hitMap);
      } else if (ev.kind === "down") {
        const hitMap = updateHover(ev.x, ev.y);
        for (const t of listenerTargets) targetPressed.set(t, false);
        for (const t of hitMap.keys()) targetPressed.set(t, true);
        dispatchPrecedenceEvent("pointerdown", hitMap);
      } else if (ev.kind === "up") {
        const hitMap = updateHover(ev.x, ev.y);
        const clickMap = new Map<number, number>();
        for (const t of listenerTargets) {
          const wasPressed = targetPressed.get(t) ?? false;
          targetPressed.set(t, false);
          const hitOrder = hitMap.get(t);
          if (wasPressed && hitOrder !== undefined) clickMap.set(t, hitOrder);
        }
        dispatchPrecedenceEvent("pointerup", hitMap);
        if (clickMap.size > 0) {
          dispatchPrecedenceEvent("click", clickMap);
        }
      } else if (ev.kind === "leave") {
        const toLeave: { t: number; hitOrder: number; depth: number }[] = [];
        for (const t of listenerTargets) {
          const hitOrder = targetHoveredHitOrder.get(t);
          if (hitOrder !== undefined) {
            toLeave.push({ t, hitOrder, depth: t >= 0 ? globalDepth[t] : -1 });
          }
        }
        toLeave.sort((a, b) => b.hitOrder - a.hitOrder || b.depth - a.depth || b.t - a.t);
        for (const item of toLeave) {
          targetHoveredHitOrder.delete(item.t);
          dispatchEnterLeave("pointerleave", item.t);
        }
        for (const t of listenerTargets) targetPressed.set(t, false);
      }
    }
  };

  // ─────────────────────────── Per-Scope State Sampling & Composition ───────────────────────────

  const getUnderlying = (scope: RuntimeScope, propPath: string): InternalValue => {
    const v = scope.workingProps.get(propPath);
    if (v !== undefined) return v;
    return scope.compiled.restValues.get(propPath)!;
  };

  const sampleClipInto = (
    scope: RuntimeScope,
    clip: CompiledClip,
    stateTime: number,
    isAddLayer: boolean,
    out: Map<string, InternalValue>,
  ): void => {
    const { clipTime } = mapClipTime(clip, stateTime);
    for (const [propPath, track] of clip.tracks) {
      out.set(propPath, sampleTrack(track, clipTime));
    }
    if (clip.osc.size > 0) {
      const envFactor = computeOscEnvelope(clip, stateTime, clipTime);
      for (const [propPath, oscList] of clip.osc) {
        const oscVal = sampleOscList(oscList, stateTime, envFactor, scope.seed);
        const existing = out.get(propPath);
        if (existing !== undefined) {
          out.set(propPath, (existing as number) + oscVal);
        } else if (isAddLayer) {
          out.set(propPath, oscVal);
        } else {
          out.set(propPath, (getUnderlying(scope, propPath) as number) + oscVal);
        }
      }
    }
  };

  const sampleStateValues = (
    scope: RuntimeScope,
    st: CompiledState,
    stateTime: number,
    isAddLayer: boolean,
  ): Map<string, InternalValue> => {
    const out = new Map<string, InternalValue>();
    if (st.clip) {
      sampleClipInto(scope, st.clip, stateTime, isAddLayer, out);
      return out;
    }
    if (st.pose) {
      for (const [propPath, entry] of st.pose) {
        out.set(propPath, entry.value);
      }
      return out;
    }
    if (st.blend && st.blend.clips.length > 0) {
      const x = (scope.stepInputValues.get(st.blend.input) as number | undefined) ?? 0;
      const list = st.blend.clips;
      if (list.length === 1 || x <= list[0].at) {
        sampleClipInto(scope, list[0].clip, stateTime, isAddLayer, out);
        return out;
      }
      const last = list[list.length - 1];
      if (x >= last.at) {
        sampleClipInto(scope, last.clip, stateTime, isAddLayer, out);
        return out;
      }
      let idx = 0;
      for (let i = 0; i < list.length - 1; i++) {
        if (x >= list[i].at && x <= list[i + 1].at) {
          idx = i;
          break;
        }
      }
      const a = list[idx];
      const b = list[idx + 1];
      const w = b.at === a.at ? 0 : (x - a.at) / (b.at - a.at);
      const mapA = new Map<string, InternalValue>();
      const mapB = new Map<string, InternalValue>();
      sampleClipInto(scope, a.clip, stateTime, isAddLayer, mapA);
      sampleClipInto(scope, b.clip, stateTime, isAddLayer, mapB);

      const allProps = new Set<string>([...mapA.keys(), ...mapB.keys()]);
      for (const propPath of allProps) {
        const kind = scope.compiled.propKinds.get(propPath)!;
        const fallback = isAddLayer ? 0 : getUnderlying(scope, propPath);
        const va = mapA.get(propPath) ?? fallback;
        const vb = mapB.get(propPath) ?? fallback;
        out.set(propPath, mixInternalValue(kind, va, vb, w));
      }
      return out;
    }
    return out;
  };

  const snapshotLayerOutput = (
    scope: RuntimeScope,
    layer: RuntimeLayer,
  ): Map<string, InternalValue> => {
    const isAdd = layer.tpl.mode === "add";
    const st = layer.tpl.states.get(layer.currentState)!;
    const S = sampleStateValues(scope, st, layer.stateTime, isAdd);
    const snap = new Map<string, InternalValue>();

    if (!layer.transition) {
      for (const [p, v] of S) snap.set(p, v);
      return snap;
    }

    const tr = layer.transition;
    const w = tr.duration <= 0 ? 1 : tr.easeFn(clamp(tr.elapsed / tr.duration, 0, 1));
    const keys = new Set<string>([...S.keys(), ...tr.snapshot.keys()]);
    for (const p of keys) {
      const kind = scope.compiled.propKinds.get(p)!;
      if (kind === "boolean") {
        const sVal = S.get(p);
        if (sVal !== undefined) snap.set(p, sVal);
        continue;
      }
      const isRot = p.endsWith(".rotation");
      if (isAdd) {
        const fRaw = (tr.snapshot.get(p) as number | undefined) ?? 0;
        const s = (S.get(p) as number | undefined) ?? 0;
        const f = isRot ? shiftAngleNear(fRaw, s) : fRaw;
        snap.set(p, lerp(f, s, w));
      } else {
        const u = getUnderlying(scope, p);
        const fRaw = tr.snapshot.get(p) ?? u;
        const s = S.get(p) ?? u;
        const f = isRot ? shiftAngleNear(fRaw as number, s as number) : fRaw;
        snap.set(p, mixInternalValue(kind, f, s, w));
      }
    }
    return snap;
  };

  const composeLayer = (scope: RuntimeScope, layer: RuntimeLayer): void => {
    const isAdd = layer.tpl.mode === "add";
    const st = layer.tpl.states.get(layer.currentState)!;
    const S = sampleStateValues(scope, st, layer.stateTime, isAdd);
    const tr = layer.transition;

    if (!tr) {
      if (isAdd) {
        for (const [p, v] of S) {
          scope.workingProps.set(p, (getUnderlying(scope, p) as number) + (v as number));
        }
      } else {
        for (const [p, v] of S) {
          scope.workingProps.set(p, v);
        }
      }
      return;
    }

    const w = tr.duration <= 0 ? 1 : tr.easeFn(clamp(tr.elapsed / tr.duration, 0, 1));
    const keys = new Set<string>([...S.keys(), ...tr.snapshot.keys()]);
    for (const p of keys) {
      const kind = scope.compiled.propKinds.get(p)!;
      if (kind === "boolean") {
        const u = getUnderlying(scope, p);
        scope.workingProps.set(p, S.get(p) ?? u);
        continue;
      }
      const isRot = p.endsWith(".rotation");
      if (isAdd) {
        const u = getUnderlying(scope, p) as number;
        const fRaw = (tr.snapshot.get(p) as number | undefined) ?? 0;
        const s = (S.get(p) as number | undefined) ?? 0;
        const f = isRot ? shiftAngleNear(fRaw, s) : fRaw;
        scope.workingProps.set(p, u + lerp(f, s, w));
      } else {
        const u = getUnderlying(scope, p);
        const fRaw = tr.snapshot.get(p) ?? u;
        const s = S.get(p) ?? u;
        const f = isRot ? shiftAngleNear(fRaw as number, s as number) : fRaw;
        scope.workingProps.set(p, mixInternalValue(kind, f, s, w));
      }
    }
  };

  const getStateMeta = (
    scope: RuntimeScope,
    st: CompiledState,
    stateTime: number,
  ): { loops: number; done: boolean } => {
    if (st.clip) {
      const m = mapClipTime(st.clip, stateTime);
      return { loops: m.loops, done: m.done };
    }
    if (st.blend && st.blend.clips.length > 0) {
      const x = (scope.stepInputValues.get(st.blend.input) as number | undefined) ?? 0;
      const list = st.blend.clips;
      let clip = list[0].clip;
      if (x >= list[list.length - 1].at) {
        clip = list[list.length - 1].clip;
      } else {
        for (let i = 0; i < list.length - 1; i++) {
          if (x >= list[i].at && x <= list[i + 1].at) {
            clip = x - list[i].at <= list[i + 1].at - x ? list[i].clip : list[i + 1].clip;
            break;
          }
        }
      }
      const m = mapClipTime(clip, stateTime);
      return { loops: m.loops, done: false };
    }
    return { loops: 0, done: false };
  };

  // ─────────────────────────── Per-Scope Bindings, Emitters, Transforms ───────────────────────────

  const numProp = (scope: RuntimeScope, nodeId: string, prop: string, fallback: number): number => {
    const v = scope.workingProps.get(`${nodeId}.${prop}`);
    return v !== undefined ? (v as number) : fallback;
  };

  const boolProp = (scope: RuntimeScope, nodeId: string, prop: string, fallback: boolean): boolean => {
    const v = scope.workingProps.get(`${nodeId}.${prop}`);
    return v !== undefined ? (v as boolean) : fallback;
  };

  const stepScopeEmitters = (scope: RuntimeScope, h: number): void => {
    const prefix = scope.path === "" ? "" : `${scope.path}/`;
    for (let e = 0; e < scope.emitters.length; e++) {
      const em = scope.emitters[e];
      const def = em.node;
      const gx = def.gravity?.[0] ?? 0;
      const gy = def.gravity?.[1] ?? 0;
      const drag = def.drag ?? 0;
      const damp = Math.max(0, 1 - drag * h);
      const maxParticles = Math.min(MAX_EMITTER_MAX, Math.max(0, Math.floor(def.max ?? 64)));

      let write = 0;
      const list = em.particles;
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        p.age += h;
        if (p.age >= p.life) continue;
        p.vx += gx * h;
        p.vy += gy * h;
        p.vx *= damp;
        p.vy *= damp;
        p.x += p.vx * h;
        p.y += p.vy * h;
        p.rot += p.spin * h;
        list[write++] = p;
      }
      list.length = write;

      const rate = em.currentRate > 0 ? em.currentRate : 0;
      if (rate > 0 && maxParticles > 0) {
        em.spawnAccum += rate * h;
        const wholeSpawns = Math.floor(em.spawnAccum);
        if (wholeSpawns >= 1) {
          em.spawnAccum -= wholeSpawns;
          const slots = Math.max(0, maxParticles - list.length);
          const toSpawn = Math.min(wholeSpawns, slots);
          for (let s = 0; s < toSpawn; s++) {
            const life = Math.max(1e-4, drawRange(em.rng, def.life, 1));
            const speed = drawRange(em.rng, def.speed, 0);
            const angleDeg = drawRange(em.rng, def.angle, 0);
            const spawnX = drawRange(em.rng, def.spawnX, 0);
            const spawnY = drawRange(em.rng, def.spawnY, 0);
            const spin = drawRange(em.rng, def.spin, 0);
            const rad = (angleDeg * Math.PI) / 180;
            let fill: ResolvedPaint | undefined;
            if (em.resolvedColors.length > 0) {
              const colorIdx = Math.min(
                em.resolvedColors.length - 1,
                Math.floor(em.rng.next() * em.resolvedColors.length),
              );
              fill = em.resolvedColors[colorIdx];
            }
            list.push({
              id: `${prefix}${def.id}#${em.nextParticleSeq++}`,
              x: spawnX,
              y: spawnY,
              vx: Math.cos(rad) * speed,
              vy: Math.sin(rad) * speed,
              rot: 0,
              age: 0,
              life,
              spin,
              ...(fill !== undefined ? { fill } : {}),
            });
          }
        }
      }
    }
  };

  const evaluateScopeBindingsAndEmitters = (
    scope: RuntimeScope,
    substeps: number,
    isPositiveStep: boolean,
  ): void => {
    syncScopeEvalEnv(scope);

    for (let i = 0; i < scope.bindings.length; i++) {
      const b = scope.bindings[i];
      const tpl = b.tpl;
      scope.readLivePropsInExpr = true;
      let g = evalExpr(tpl.exprAst, scope.evalEnv);
      if (!Number.isFinite(g)) g = 0;
      if (tpl.clamp) g = clamp(g, tpl.clamp[0], tpl.clamp[1]);
      b.lastTarget = g;

      if (tpl.spring) {
        if (!b.springInitialized) {
          b.s = g;
          b.v = 0;
          b.springInitialized = true;
        }
        for (let s = 0; s < substeps; s++) {
          stepSingleSpring(b, g, FIXED_H);
        }
      }

      const rawR = tpl.output === "lag" ? b.s - g : tpl.spring ? b.s : g;
      const r = rawR * tpl.gain;

      scope.readLivePropsInExpr = false;
      const k = tpl.weightAst ? evalExpr(tpl.weightAst, scope.evalEnv) : 1;

      let out0 = 0;
      let out1 = 0;
      for (let t = 0; t < tpl.targetPaths.length; t++) {
        const propPath = tpl.targetPaths[t];
        const cur = getUnderlying(scope, propPath) as number;
        let next = cur;
        if (tpl.mode === "add") {
          next = cur + r * k;
        } else if (tpl.mode === "set") {
          next = lerp(cur, r, k);
        } else {
          next = cur * lerp(1, r, k);
        }
        if (Number.isFinite(next)) {
          scope.workingProps.set(propPath, next);
        }
        const written = (scope.workingProps.get(propPath) as number | undefined) ?? cur;
        if (t === 0) out0 = out1 = written;
        else out1 = written;
      }

      if (isPositiveStep) {
        b.movedOnLastStep =
          Math.abs(out0 - b.prevOutputs[0]) > 1e-9 * Math.max(1, Math.abs(out0)) ||
          Math.abs(out1 - b.prevOutputs[1]) > 1e-9 * Math.max(1, Math.abs(out1));
        b.prevOutputs[0] = out0;
        b.prevOutputs[1] = out1;
      } else if (!hasAdvanced) {
        b.prevOutputs[0] = out0;
        b.prevOutputs[1] = out1;
      }
    }

    for (let e = 0; e < scope.emitters.length; e++) {
      const em = scope.emitters[e];
      em.currentRate = numProp(scope, em.node.id, "rate", em.node.rate ?? 0);
    }
    for (let s = 0; s < substeps; s++) {
      stepScopeEmitters(scope, FIXED_H);
    }
  };

  const updateScopeTransformsAndGeometry = (
    scope: RuntimeScope,
    parentWorldMat: Mat | null,
    parentOpacity: number,
    parentVisible: boolean,
  ): void => {
    const nodes = scope.compiled.nodes;
    for (let i = 0; i < nodes.length; i++) {
      const cn = nodes[i];
      const n = cn.node;
      const x = numProp(scope, cn.id, "x", n.x ?? 0);
      const y = numProp(scope, cn.id, "y", n.y ?? 0);
      const rot = numProp(scope, cn.id, "rotation", n.rotation ?? 0);
      const sx = numProp(scope, cn.id, "scaleX", n.scaleX ?? 1);
      const sy = numProp(scope, cn.id, "scaleY", n.scaleY ?? 1);
      const skx = numProp(scope, cn.id, "skewX", n.skewX ?? 0);
      const op = clamp(numProp(scope, cn.id, "opacity", n.opacity ?? 1), 0, 1);
      const vis = boolProp(scope, cn.id, "visible", n.visible ?? true);

      const local = nodeLocalMatrix(x, y, cn.originX, cn.originY, rot, skx, sx, sy);
      const scopeMat = cn.parentIndex >= 0 ? mul(scope.scopeMats[cn.parentIndex], local) : local;
      scope.scopeMats[i] = scopeMat;
      const world =
        cn.parentIndex >= 0
          ? mul(scope.worldMats[cn.parentIndex], local)
          : parentWorldMat !== null
            ? mul(parentWorldMat, local)
            : local;
      scope.worldMats[i] = world;

      const [sxPos, syPos] = applyPoint(scopeMat, cn.originX, cn.originY);
      scope.scopeOriginsX[i] = sxPos;
      scope.scopeOriginsY[i] = syPos;

      scope.worldOpacities[i] =
        cn.parentIndex >= 0 ? scope.worldOpacities[cn.parentIndex] * op : parentOpacity * op;
      scope.worldVisible[i] =
        vis && (cn.parentIndex < 0 ? parentVisible : scope.worldVisible[cn.parentIndex] === 1) ? 1 : 0;

      if (n.type === "path") {
        const animD = scope.workingProps.get(`${cn.id}.d`);
        scope.currentSegs[i] = animD !== undefined ? (animD as PathSeg[]) : cn.baseSegs;
      } else if (n.type === "ellipse") {
        const cxKey = `${cn.id}.cx`, cyKey = `${cn.id}.cy`, rxKey = `${cn.id}.rx`, ryKey = `${cn.id}.ry`;
        if (
          scope.workingProps.has(cxKey) ||
          scope.workingProps.has(cyKey) ||
          scope.workingProps.has(rxKey) ||
          scope.workingProps.has(ryKey)
        ) {
          scope.currentSegs[i] = ellipseToPath(
            numProp(scope, cn.id, "cx", n.cx ?? 0),
            numProp(scope, cn.id, "cy", n.cy ?? 0),
            numProp(scope, cn.id, "rx", n.rx),
            numProp(scope, cn.id, "ry", n.ry),
          );
        } else {
          scope.currentSegs[i] = cn.baseSegs;
        }
      } else if (n.type === "rect") {
        const cxKey = `${cn.id}.cx`,
          cyKey = `${cn.id}.cy`,
          wKey = `${cn.id}.width`,
          hKey = `${cn.id}.height`,
          rKey = `${cn.id}.radius`;
        if (
          scope.workingProps.has(cxKey) ||
          scope.workingProps.has(cyKey) ||
          scope.workingProps.has(wKey) ||
          scope.workingProps.has(hKey) ||
          scope.workingProps.has(rKey)
        ) {
          scope.currentSegs[i] = rectToPath(
            numProp(scope, cn.id, "cx", n.cx ?? 0),
            numProp(scope, cn.id, "cy", n.cy ?? 0),
            numProp(scope, cn.id, "width", n.width),
            numProp(scope, cn.id, "height", n.height),
            numProp(scope, cn.id, "radius", n.radius ?? 0),
          );
        } else {
          scope.currentSegs[i] = cn.baseSegs;
        }
      } else if (n.type === "text") {
        if (cn.textFont && cn.textTemplate) {
          scope.readLivePropsInExpr = true;
          const resolvedText = evalTextTemplate(cn.textTemplate, scope.evalEnv);
          scope.readLivePropsInExpr = false;
          const size = numProp(scope, cn.id, "size", n.size);
          const letterSpacing = numProp(scope, cn.id, "letterSpacing", n.letterSpacing ?? 0);
          const cache = scope.textCache[i]!;
          if (
            resolvedText !== cache.str ||
            size !== cache.size ||
            letterSpacing !== cache.letterSpacing ||
            cache.segs === undefined
          ) {
            cache.segs = layoutTextToSegs(cn.textFont, resolvedText, {
              size,
              atX: n.at?.[0] ?? 0,
              atY: n.at?.[1] ?? 0,
              align: n.align ?? "left",
              letterSpacing,
              lineHeight: n.lineHeight ?? 1.2,
            });
            cache.str = resolvedText;
            cache.size = size;
            cache.letterSpacing = letterSpacing;
          }
          scope.currentSegs[i] = cache.segs;
        } else {
          scope.currentSegs[i] = [];
        }
      }
    }

    scope.prevFinalProps = new Map(scope.workingProps);
  };

  /** Apply parent's `instance.inputs` mappings down into `childScope` (SPEC §21). */
  const applyMappedInputsToChild = (
    parent: RuntimeScope,
    child: RuntimeScope,
    mode: "construct" | "static" | "advance",
    substeps: number,
  ): void => {
    const hostNode = parent.compiled.nodes[child.hostNodeIndex];
    const mappings = hostNode.inputMappings;
    if (!mappings || mappings.length === 0) return;

    syncScopeEvalEnv(parent);
    parent.readLivePropsInExpr = true;

    for (let i = 0; i < mappings.length; i++) {
      const m = mappings[i];
      const def = child.compiled.inputDefs.get(m.inputName);
      if (!def) continue;

      if (m.inputType === "trigger") {
        if (m.kind !== "expr") continue;
        const key = `${child.hostNodeIndex}:${m.inputName}`;
        const cond = evalExpr(m.ast, parent.evalEnv) !== 0;
        if (mode === "construct") {
          parent.triggerPrevCond.set(key, cond);
        } else if (mode === "advance") {
          const prev = parent.triggerPrevCond.get(key) ?? false;
          if (!prev && cond) {
            child.currentTriggers.add(m.inputName);
            child.stepTriggerPending = true;
          }
          parent.triggerPrevCond.set(key, cond);
        }
        continue;
      }

      if (m.inputType === "string" && m.kind === "template") {
        const rawStr = evalTextTemplate(m.parts, parent.evalEnv);
        const sanitized = sanitizeStringInput(rawStr, def.type === "string" ? (def.maxLength ?? DEFAULT_STRING_MAX_LENGTH) : DEFAULT_STRING_MAX_LENGTH);
        if (child.inputValues.get(m.inputName) !== sanitized) {
          child.inputValues.set(m.inputName, sanitized);
          if (mode === "advance") child.stepMappedInputChanged = true;
        }
        child.stepInputValues.set(m.inputName, sanitized);
        continue;
      }

      if (m.inputType === "bool") {
        const b =
          m.kind === "const"
            ? Boolean(m.val)
            : evalExpr(m.ast, parent.evalEnv) !== 0;
        if (child.inputValues.get(m.inputName) !== b) {
          child.inputValues.set(m.inputName, b);
          if (mode === "advance") child.stepMappedInputChanged = true;
        }
        child.stepInputValues.set(m.inputName, b);
        continue;
      }

      if (m.inputType === "number") {
        let n =
          m.kind === "const"
            ? Number(m.val)
            : evalExpr(m.ast, parent.evalEnv);
        if (!Number.isFinite(n)) n = 0;
        if (def.type === "number") {
          if (def.min !== undefined && n < def.min) n = def.min;
          if (def.max !== undefined && n > def.max) n = def.max;
        }
        if (child.inputValues.get(m.inputName) !== n) {
          child.inputValues.set(m.inputName, n);
          if (mode === "advance") child.stepMappedInputChanged = true;
        }
        const sm = child.smoothedInputs.find((s) => s.name === m.inputName);
        if (sm) {
          if (mode === "construct") {
            sm.s = n;
            sm.v = 0;
          } else if (mode === "advance") {
            for (let s = 0; s < substeps; s++) {
              stepSmoothState(sm, n, sm.smooth, FIXED_H);
            }
          }
          child.stepInputValues.set(m.inputName, sm.s);
        } else {
          child.stepInputValues.set(m.inputName, n);
        }
      }
    }

    parent.readLivePropsInExpr = false;
  };

  // ─────────────────────────── Global Display List & Hit Geometry Pass ───────────────────────────

  const rebuildGlobalDisplayList = (): void => {
    const ops: DrawOp[] = [];
    const newHitGeom: HitGeometryEntry[] = [];
    const clipStack: ActiveClip[] = [];

    const emitScopeNodes = (scope: RuntimeScope): void => {
      const nodes = scope.compiled.nodes;
      const prefix = scope.path === "" ? "" : `${scope.path}/`;

      const emitNode = (idx: number): void => {
        if (scope.worldVisible[idx] === 0 || scope.worldOpacities[idx] <= 0) return;
        const cn = nodes[idx];
        const n = cn.node;

        const hasClip = cn.clipNodeIndex >= 0;
        if (hasClip) {
          const clipIdx = cn.clipNodeIndex;
          const clipSegs = scope.currentSegs[clipIdx];
          const clipMat = scope.worldMats[clipIdx];
          const clipRule = nodes[clipIdx].fillRule;
          ops.push({ op: "save" });
          ops.push({
            op: "clip",
            segs: clipSegs,
            transform: clipMat,
            fillRule: clipRule,
          });
          clipStack.push({ segs: clipSegs, worldMat: clipMat, fillRule: clipRule });
        }

        if (n.type === "group") {
          for (let i = 0; i < cn.childIndices.length; i++) {
            emitNode(cn.childIndices[i]);
          }
        } else if (n.type === "instance") {
          const child = scope.childByLocalNodeIdx.get(idx);
          if (child) {
            emitScopeNodes(child);
          }
        } else if (n.type === "path" || n.type === "ellipse" || n.type === "rect" || n.type === "text") {
          let fill: ResolvedPaint | undefined = cn.staticFill;
          if (!cn.hasGradientFill) {
            const animFill = scope.workingProps.get(`${cn.id}.fill`);
            if (animFill !== undefined) {
              fill = { type: "solid", color: animFill as RGBA };
            }
          } else if (fill && fill.type === "linear") {
            let dirty =
              scope.workingProps.has(`${cn.id}.fill.x1`) ||
              scope.workingProps.has(`${cn.id}.fill.y1`) ||
              scope.workingProps.has(`${cn.id}.fill.x2`) ||
              scope.workingProps.has(`${cn.id}.fill.y2`);
            if (!dirty) {
              for (let si = 0; si < fill.stops.length; si++) {
                if (
                  scope.workingProps.has(`${cn.id}.fill.stops.${si}.offset`) ||
                  scope.workingProps.has(`${cn.id}.fill.stops.${si}.color`)
                ) {
                  dirty = true;
                  break;
                }
              }
            }
            if (dirty) {
              const stops = fill.stops.map((st, si) => ({
                offset: numProp(scope, cn.id, `fill.stops.${si}.offset`, st.offset),
                color: (scope.workingProps.get(`${cn.id}.fill.stops.${si}.color`) as RGBA | undefined) ?? st.color,
              }));
              fill = {
                type: "linear",
                x1: numProp(scope, cn.id, "fill.x1", fill.x1),
                y1: numProp(scope, cn.id, "fill.y1", fill.y1),
                x2: numProp(scope, cn.id, "fill.x2", fill.x2),
                y2: numProp(scope, cn.id, "fill.y2", fill.y2),
                stops,
              };
            }
          } else if (fill && fill.type === "radial") {
            let dirty =
              scope.workingProps.has(`${cn.id}.fill.cx`) ||
              scope.workingProps.has(`${cn.id}.fill.cy`) ||
              scope.workingProps.has(`${cn.id}.fill.r`) ||
              scope.workingProps.has(`${cn.id}.fill.fx`) ||
              scope.workingProps.has(`${cn.id}.fill.fy`);
            if (!dirty) {
              for (let si = 0; si < fill.stops.length; si++) {
                if (
                  scope.workingProps.has(`${cn.id}.fill.stops.${si}.offset`) ||
                  scope.workingProps.has(`${cn.id}.fill.stops.${si}.color`)
                ) {
                  dirty = true;
                  break;
                }
              }
            }
            if (dirty) {
              const stops = fill.stops.map((st, si) => ({
                offset: numProp(scope, cn.id, `fill.stops.${si}.offset`, st.offset),
                color: (scope.workingProps.get(`${cn.id}.fill.stops.${si}.color`) as RGBA | undefined) ?? st.color,
              }));
              fill = {
                type: "radial",
                cx: numProp(scope, cn.id, "fill.cx", fill.cx),
                cy: numProp(scope, cn.id, "fill.cy", fill.cy),
                r: numProp(scope, cn.id, "fill.r", fill.r),
                fx: numProp(scope, cn.id, "fill.fx", fill.fx),
                fy: numProp(scope, cn.id, "fill.fy", fill.fy),
                stops,
              };
            }
          }

          let stroke: ResolvedStroke | undefined = cn.staticStroke;
          const animStrokeColor = scope.workingProps.get(`${cn.id}.stroke.color`) as RGBA | undefined;
          const animStrokeWidth = scope.workingProps.get(`${cn.id}.stroke.width`) as number | undefined;
          const animDashOffset = scope.workingProps.get(`${cn.id}.stroke.dashOffset`) as number | undefined;
          if (
            animStrokeColor !== undefined ||
            animStrokeWidth !== undefined ||
            animDashOffset !== undefined
          ) {
            const baseColor: RGBA = animStrokeColor ?? stroke?.color ?? [0, 0, 0, 1];
            const baseWidth = animStrokeWidth ?? stroke?.width ?? 0;
            const dashOffset = animDashOffset ?? stroke?.dashOffset;
            if (baseWidth > 0) {
              stroke = {
                color: baseColor,
                width: baseWidth,
                cap: stroke?.cap ?? "butt",
                join: stroke?.join ?? "miter",
                ...(stroke?.dash ? { dash: stroke.dash } : {}),
                ...(dashOffset !== undefined ? { dashOffset } : {}),
              };
            } else {
              stroke = undefined;
            }
          }

          const segs = scope.currentSegs[idx];
          const worldMat = scope.worldMats[idx];
          let strokeSegs: PathSeg[] | undefined;
          if (stroke !== undefined && stroke.width > 0) {
            const trimStart =
              (scope.workingProps.get(`${cn.id}.stroke.trimStart`) as number | undefined) ??
              n.stroke?.trimStart ??
              0;
            const trimEnd =
              (scope.workingProps.get(`${cn.id}.stroke.trimEnd`) as number | undefined) ??
              n.stroke?.trimEnd ??
              1;
            const trimOffset =
              (scope.workingProps.get(`${cn.id}.stroke.trimOffset`) as number | undefined) ??
              n.stroke?.trimOffset ??
              0;
            const trimmed = trimPathSegs(segs, trimStart, trimEnd, trimOffset);
            if (trimmed.kind === "empty") {
              stroke = undefined;
            } else if (trimmed.kind === "trimmed") {
              strokeSegs = trimmed.segs;
            }
          }

          if (fill !== undefined || stroke !== undefined) {
            const fullId = `${prefix}${cn.id}`;
            ops.push({
              op: "path",
              id: fullId,
              segs,
              ...(strokeSegs !== undefined ? { strokeSegs } : {}),
              transform: worldMat,
              opacity: scope.worldOpacities[idx],
              ...(fill !== undefined ? { fill } : {}),
              ...(stroke !== undefined ? { stroke } : {}),
              fillRule: cn.fillRule,
              ...(cn.staticShadow !== undefined ? { shadow: cn.staticShadow } : {}),
              ...(cn.blend !== undefined ? { blend: cn.blend } : {}),
            });

            newHitGeom.push({
              globalNodeIdx: scope.globalNodeIdx[idx],
              drawOrder: newHitGeom.length,
              id: fullId,
              segs,
              worldMat,
              fillRule: cn.fillRule,
              hasFill: fill !== undefined,
              hasStroke: stroke !== undefined && stroke.width > 0,
              strokeWidth: stroke?.width ?? 0,
              worldBounds: pathBounds(segs, worldMat),
              flattened: null,
              activeClips: clipStack.length > 0 ? [...clipStack] : [],
            });
          }
        } else if (n.type === "emitter") {
          const em = scope.emitterByNodeIdx.get(idx)!;
          const tpl = cn.particleCompiled;
          if (tpl && tpl.visible && em.particles.length > 0) {
            const sol = n.scaleOverLife ?? [1, 1];
            const ool = n.opacityOverLife ?? [1, 0];
            const emWorld = scope.worldMats[idx];
            const emOp = scope.worldOpacities[idx];

            const hasPClip = tpl.clipNodeIndex >= 0;
            if (hasPClip) {
              ops.push({ op: "save" });
              ops.push({
                op: "clip",
                segs: scope.currentSegs[tpl.clipNodeIndex],
                transform: scope.worldMats[tpl.clipNodeIndex],
                fillRule: nodes[tpl.clipNodeIndex].fillRule,
              });
            }

            for (let pIdx = 0; pIdx < em.particles.length; pIdx++) {
              const p = em.particles[pIdx];
              const u = clamp(p.age / p.life, 0, 1);
              const lifeScale = lerp(sol[0], sol[1], u);
              const lifeOp = clamp(lerp(ool[0], ool[1], u), 0, 1);
              const effOp = emOp * tpl.opacity * lifeOp;
              if (effOp <= 0) continue;

              const pMat = nodeLocalMatrix(p.x, p.y, 0, 0, p.rot, 0, lifeScale, lifeScale);
              const worldMat = mul(emWorld, mul(pMat, tpl.localMat));
              const pFill = p.fill ?? tpl.fill;
              ops.push({
                op: "path",
                id: p.id,
                segs: tpl.segs,
                transform: worldMat,
                opacity: effOp,
                ...(pFill !== undefined ? { fill: pFill } : {}),
                ...(tpl.stroke !== undefined ? { stroke: tpl.stroke } : {}),
                fillRule: tpl.fillRule,
                ...(tpl.shadow !== undefined ? { shadow: tpl.shadow } : {}),
                ...(tpl.blend !== undefined ? { blend: tpl.blend } : {}),
              });
            }

            if (hasPClip) {
              ops.push({ op: "restore" });
            }
          }
        }

        if (hasClip) {
          clipStack.pop();
          ops.push({ op: "restore" });
        }
      };

      for (let i = 0; i < nodes.length; i++) {
        if (nodes[i].parentIndex === -1) {
          emitNode(i);
        }
      }
    };

    emitScopeNodes(rootScope);

    hitGeom = newHitGeom;
    cachedDisplayList = {
      width: doc.artboard.width,
      height: doc.artboard.height,
      background,
      ops,
    };
  };

  // ─────────────────────────── Initial Seed & Static Evaluation ───────────────────────────

  const seedRestTransforms = (scope: RuntimeScope, parentWorldMat: Mat | null): void => {
    const nodes = scope.compiled.nodes;
    for (let i = 0; i < nodes.length; i++) {
      const cn = nodes[i];
      const n = cn.node;
      const local = nodeLocalMatrix(
        n.x ?? 0,
        n.y ?? 0,
        cn.originX,
        cn.originY,
        n.rotation ?? 0,
        n.skewX ?? 0,
        n.scaleX ?? 1,
        n.scaleY ?? 1,
      );
      const scopeMat = cn.parentIndex >= 0 ? mul(scope.scopeMats[cn.parentIndex], local) : local;
      scope.scopeMats[i] = scopeMat;
      const world =
        cn.parentIndex >= 0
          ? mul(scope.worldMats[cn.parentIndex], local)
          : parentWorldMat !== null
            ? mul(parentWorldMat, local)
            : local;
      scope.worldMats[i] = world;
      const [sxPos, syPos] = applyPoint(scopeMat, cn.originX, cn.originY);
      scope.scopeOriginsX[i] = sxPos;
      scope.scopeOriginsY[i] = syPos;
    }
    syncScopeLocalPointer(scope, parentWorldMat);
    for (const child of scope.childrenInOrder) {
      seedRestTransforms(child, scope.worldMats[child.hostNodeIndex]);
    }
  };

  const evaluateStaticTree = (mode: "construct" | "static"): void => {
    const evalScopeStatic = (
      scope: RuntimeScope,
      parentWorldMat: Mat | null,
      parentOpacity: number,
      parentVisible: boolean,
    ): void => {
      syncScopeLocalPointer(scope, parentWorldMat);
      if (scope.parent === null) {
        syncScopeStepInputValues(scope);
      }
      scope.workingProps.clear();
      for (let i = 0; i < scope.layers.length; i++) {
        composeLayer(scope, scope.layers[i]);
      }
      evaluateScopeBindingsAndEmitters(scope, 0, false);
      updateScopeTransformsAndGeometry(scope, parentWorldMat, parentOpacity, parentVisible);

      for (const child of scope.childrenInOrder) {
        syncScopeStepInputValues(child);
        applyMappedInputsToChild(scope, child, mode, 0);
        evalScopeStatic(
          child,
          scope.worldMats[child.hostNodeIndex],
          scope.worldOpacities[child.hostNodeIndex],
          scope.worldVisible[child.hostNodeIndex] === 1,
        );
      }
    };

    evalScopeStatic(rootScope, null, 1, true);
    rebuildGlobalDisplayList();
  };

  seedRestTransforms(rootScope, null);
  evaluateStaticTree("construct");

  // ─────────────────────────── Rest Detection (SPEC §19 + §21) ───────────────────────────

  const isScopeSettled = (scope: RuntimeScope): boolean => {
    if (!scope.lastStepQuiet) return false;
    if (scope.nextChildEvents.length > 0) return false;

    // Conditions 2, 3, 4
    for (let li = 0; li < scope.layers.length; li++) {
      const layer = scope.layers[li];
      if (layer.transition !== null) return false;

      const st = layer.tpl.states.get(layer.currentState)!;
      if (st.clip) {
        if (st.clip.loop !== "once" || layer.stateTime < st.clip.duration || st.clip.osc.size > 0) {
          return false;
        }
      } else if (st.blend) {
        for (let bi = 0; bi < st.blend.clips.length; bi++) {
          const c = st.blend.clips[bi].clip;
          if (c.loop !== "once" || layer.stateTime < c.duration || c.osc.size > 0) {
            return false;
          }
        }
      }

      for (let ti = 0; ti < layer.tpl.transitions.length; ti++) {
        const tr = layer.tpl.transitions[ti];
        if (tr.afterSpec === undefined) continue;
        const fromMatches = tr.fromAll
          ? tr.to !== layer.currentState
          : tr.fromSet.has(layer.currentState);
        if (fromMatches && layer.afterDelays[ti] > layer.stateTime) return false;
      }
    }

    // Condition 5: springs at rest
    for (let i = 0; i < scope.smoothedInputs.length; i++) {
      const sm = scope.smoothedInputs[i];
      const target = (scope.inputValues.get(sm.name) as number | undefined) ?? sm.s;
      if (!isSpringAtRest(sm.s, target, sm.v)) return false;
    }
    for (let i = 0; i < scope.springBindings.length; i++) {
      const b = scope.springBindings[i];
      if (!b.springInitialized || !isSpringAtRest(b.s, b.lastTarget, b.v)) return false;
    }

    // Condition 6: emitters
    for (let i = 0; i < scope.emitters.length; i++) {
      const em = scope.emitters[i];
      if (em.currentRate > 0 || em.particles.length > 0) return false;
    }

    // Condition 7: clock & pointer velocity readers (bindings, text, instance input mappings, active transitions)
    const lvx = scope.localPointerVx;
    const lvy = scope.localPointerVy;
    const lspd = scope.localPointerSpeed;
    if (clockMaskBlocker(scope.compiled.staticClockMask, lvx, lvy, lspd) !== null) {
      return false;
    }
    for (let li = 0; li < scope.layers.length; li++) {
      const layer = scope.layers[li];
      for (let ti = 0; ti < layer.tpl.transitions.length; ti++) {
        const tr = layer.tpl.transitions[ti];
        if (tr.clockMask === 0) continue;
        const fromMatches = tr.fromAll
          ? tr.to !== layer.currentState
          : tr.fromSet.has(layer.currentState);
        if (fromMatches && clockMaskBlocker(tr.clockMask, lvx, lvy, lspd) !== null) {
          return false;
        }
      }
    }

    // Condition 8: bindings still moving
    for (let i = 0; i < scope.bindings.length; i++) {
      if (scope.bindings[i].movedOnLastStep) return false;
    }

    return true;
  };

  const computeAllSettled = (): boolean => {
    if (!hasAdvanced || hostDirty) return false;
    for (let i = 0; i < allScopes.length; i++) {
      if (!isScopeSettled(allScopes[i])) return false;
    }
    return true;
  };

  const appendScopeAwakeReasons = (scope: RuntimeScope, reasons: string[]): void => {
    const pfx = scope.path === "" ? "" : `${scope.path}: `;
    const push = (msg: string): void => {
      reasons.push(`${pfx}${msg}`);
    };

    if (hasAdvanced && !scope.lastStepQuiet && scope.lastStepQuietReason) {
      push(scope.lastStepQuietReason);
    }
    if (scope.nextChildEvents.length > 0) {
      push("child event pending for next step");
    }

    for (let li = 0; li < scope.layers.length; li++) {
      const layer = scope.layers[li];
      if (layer.transition !== null) {
        push(
          `layer ${layer.tpl.name}: transition ${layer.transition.from} -> ${layer.transition.to} in progress`,
        );
      }
    }

    for (let li = 0; li < scope.layers.length; li++) {
      const layer = scope.layers[li];
      const st = layer.tpl.states.get(layer.currentState)!;
      const checkClip = (c: CompiledClip): void => {
        if (c.loop !== "once") {
          push(`layer ${layer.tpl.name}: state ${st.name} plays a looping clip`);
        } else if (layer.stateTime < c.duration) {
          push(`layer ${layer.tpl.name}: state ${st.name} clip is still playing`);
        }
        if (c.osc.size > 0) {
          push(`layer ${layer.tpl.name}: state ${st.name} clip has an oscillator`);
        }
      };
      if (st.clip) {
        checkClip(st.clip);
      } else if (st.blend) {
        for (let bi = 0; bi < st.blend.clips.length; bi++) {
          checkClip(st.blend.clips[bi].clip);
        }
      }
    }

    for (let li = 0; li < scope.layers.length; li++) {
      const layer = scope.layers[li];
      for (let ti = 0; ti < layer.tpl.transitions.length; ti++) {
        const tr = layer.tpl.transitions[ti];
        if (tr.afterSpec === undefined) continue;
        const fromMatches = tr.fromAll
          ? tr.to !== layer.currentState
          : tr.fromSet.has(layer.currentState);
        if (fromMatches && layer.afterDelays[ti] > layer.stateTime) {
          push(`layer ${layer.tpl.name}: timed transition to ${tr.to} pending`);
        }
      }
    }

    for (let i = 0; i < scope.smoothedInputs.length; i++) {
      const sm = scope.smoothedInputs[i];
      const target = (scope.inputValues.get(sm.name) as number | undefined) ?? sm.s;
      if (!isSpringAtRest(sm.s, target, sm.v)) {
        push(`smoothed input ${sm.name}`);
      }
    }
    for (let i = 0; i < scope.springBindings.length; i++) {
      const b = scope.springBindings[i];
      if (!b.springInitialized || !isSpringAtRest(b.s, b.lastTarget, b.v)) {
        push(`spring ${b.tpl.raw.target}`);
      }
    }

    for (let i = 0; i < scope.emitters.length; i++) {
      const em = scope.emitters[i];
      if (em.currentRate > 0) {
        push(`emitter ${em.node.id} is emitting`);
      } else if (em.particles.length > 0) {
        push(`emitter ${em.node.id} has live particles`);
      }
    }

    const lvx = scope.localPointerVx;
    const lvy = scope.localPointerVy;
    const lspd = scope.localPointerSpeed;

    for (let i = 0; i < scope.bindings.length; i++) {
      const b = scope.bindings[i];
      const blocker = clockMaskBlocker(b.tpl.clockMask, lvx, lvy, lspd);
      if (blocker !== null) {
        push(`binding ${b.tpl.raw.target} reads ${blocker}`);
      }
    }
    for (let i = 0; i < scope.compiled.clockTextNodeIndices.length; i++) {
      const cn = scope.compiled.nodes[scope.compiled.clockTextNodeIndices[i]];
      const blocker = clockMaskBlocker(cn.textClockMask, lvx, lvy, lspd);
      if (blocker !== null) {
        push(`text ${cn.id} reads ${blocker}`);
      }
    }
    for (let i = 0; i < scope.compiled.clockInstanceNodeIndices.length; i++) {
      const cn = scope.compiled.nodes[scope.compiled.clockInstanceNodeIndices[i]];
      if (!cn.inputMappings) continue;
      for (const m of cn.inputMappings) {
        if (m.clockMask === 0) continue;
        const blocker = clockMaskBlocker(m.clockMask, lvx, lvy, lspd);
        if (blocker !== null) {
          push(`instance ${cn.id}.${m.inputName} reads ${blocker}`);
        }
      }
    }
    for (let li = 0; li < scope.layers.length; li++) {
      const layer = scope.layers[li];
      for (let ti = 0; ti < layer.tpl.transitions.length; ti++) {
        const tr = layer.tpl.transitions[ti];
        if (tr.clockMask === 0) continue;
        const fromMatches = tr.fromAll
          ? tr.to !== layer.currentState
          : tr.fromSet.has(layer.currentState);
        if (!fromMatches) continue;
        const blocker = clockMaskBlocker(tr.clockMask, lvx, lvy, lspd);
        if (blocker !== null) {
          push(`layer ${layer.tpl.name}: transition to ${tr.to} reads ${blocker}`);
        }
      }
    }

    for (let i = 0; i < scope.bindings.length; i++) {
      if (scope.bindings[i].movedOnLastStep) {
        push(`binding ${scope.bindings[i].tpl.raw.target} is still moving`);
      }
    }
  };

  const computeAwakeReasons = (): string[] => {
    if (isSettled) return [];
    const reasons: string[] = [];
    if (!hasAdvanced) {
      reasons.push("before first advance");
    }
    if (hostDirty) {
      reasons.push("host state change pending");
    }
    for (let i = 0; i < allScopes.length; i++) {
      appendScopeAwakeReasons(allScopes[i], reasons);
    }
    return reasons;
  };

  // ─────────────────────────── Core advance(dt) ───────────────────────────

  const stepScope = (
    scope: RuntimeScope,
    dt: number,
    substeps: number,
    parentWorldMat: Mat | null,
    parentOpacity: number,
    parentVisible: boolean,
  ): void => {
    // Sync local pointer using parent's freshly computed worldMat for this step
    syncScopeLocalPointer(scope, parentWorldMat);

    // Phase (2a): Handle child events emitted during the previous step
    if (scope.currentChildEvents.length > 0 && scope.compiled.eventListeners.length > 0) {
      scope.readLivePropsInExpr = false;
      for (let ei = 0; ei < scope.currentChildEvents.length; ei++) {
        const ce = scope.currentChildEvents[ei];
        for (let li = 0; li < scope.compiled.eventListeners.length; li++) {
          const evLs = scope.compiled.eventListeners[li];
          if (evLs.name !== ce.name) continue;
          if (evLs.from !== undefined && evLs.from !== ce.fromId) continue;
          syncScopeLocalPointer(scope, parentWorldMat);
          scope.readLivePropsInExpr = false;
          if (evLs.whenAst && evalExpr(evLs.whenAst, scope.evalEnv) === 0) continue;
          scope.stepActionRan = true;
          executeActions(scope, evLs.actions);
        }
      }
    }
    scope.currentChildEvents.length = 0;

    // Phase (2b): Step layers in order
    scope.workingProps.clear();
    syncScopeLocalPointer(scope, parentWorldMat);
    scope.readLivePropsInExpr = false;

    for (let li = 0; li < scope.layers.length; li++) {
      const layer = scope.layers[li];
      const startState = layer.tpl.states.get(layer.currentState)!;

      const rawSpeed = startState.speedAst
        ? evalExpr(startState.speedAst, scope.evalEnv)
        : startState.speedNum;
      const speed = Number.isFinite(rawSpeed) && rawSpeed > 0 ? rawSpeed : 0;
      layer.prevStateTime = layer.stateTime;
      layer.stateTime += dt * speed;

      if (layer.transition) {
        layer.transition.elapsed += dt;
        if (
          layer.transition.duration <= 0 ||
          layer.transition.elapsed >= layer.transition.duration
        ) {
          layer.transition = null;
        }
      }

      if (startState.clip && startState.clip.events.length > 0) {
        const crossed = collectCrossedClipEvents(
          startState.clip,
          layer.prevStateTime,
          layer.stateTime,
        );
        for (const ev of crossed) {
          emitScopeEvent(scope, ev.name, ev.data);
        }
      }

      const consumedByLayer = new Set<string>();
      scope.activeLayerConsumedTriggers = consumedByLayer;

      const findMatchingTransition = (): {
        tr: CompiledTransition;
        readTriggers: Set<string>;
      } | null => {
        const curSt = layer.tpl.states.get(layer.currentState)!;
        const meta = getStateMeta(scope, curSt, layer.stateTime);
        scope.evalEnv.stateTime = layer.stateTime;
        scope.evalEnv.stateLoops = meta.loops;
        scope.evalEnv.stateDone = meta.done;

        for (let ti = 0; ti < layer.tpl.transitions.length; ti++) {
          const tr = layer.tpl.transitions[ti];
          const fromMatches = tr.fromAll
            ? tr.to !== layer.currentState
            : tr.fromSet.has(layer.currentState);
          if (!fromMatches) continue;
          if (tr.afterSpec !== undefined && layer.stateTime < layer.afterDelays[ti]) continue;
          if (tr.onDone && !meta.done) continue;

          const readTriggers = new Set<string>();
          if (tr.whenAst) {
            scope.activeWhenReadTriggers = readTriggers;
            const ok = evalExpr(tr.whenAst, scope.evalEnv) !== 0;
            scope.activeWhenReadTriggers = null;
            if (!ok) continue;
          }
          return { tr, readTriggers };
        }
        return null;
      };

      let hops = 0;
      while (hops < MAX_TRANSITIONS_PER_STEP) {
        const match = findMatchingTransition();
        if (!match) break;

        scope.stepStateChanged = true;
        const { tr: firedTr, readTriggers } = match;
        for (const tName of readTriggers) consumedByLayer.add(tName);

        const oldStateName = layer.currentState;
        const newStateName = firedTr.to;
        const oldState = layer.tpl.states.get(oldStateName)!;
        const newState = layer.tpl.states.get(newStateName)!;

        const snapshot = snapshotLayerOutput(scope, layer);
        const weightSnapshot = new Map<string, number>();
        if (!layer.transition) {
          weightSnapshot.set(oldStateName, 1);
        } else {
          const prevTr = layer.transition;
          const prevW =
            prevTr.duration <= 0
              ? 1
              : prevTr.easeFn(clamp(prevTr.elapsed / prevTr.duration, 0, 1));
          for (const [stName, sw] of prevTr.weightSnapshot) {
            const blended = (1 - prevW) * sw;
            if (blended !== 0) weightSnapshot.set(stName, blended);
          }
          weightSnapshot.set(prevTr.to, (weightSnapshot.get(prevTr.to) ?? 0) + prevW);
        }

        if (oldState.onExit.length > 0) {
          executeActions(scope, oldState.onExit);
        }

        layer.currentState = newStateName;
        layer.stateTime = 0;
        layer.prevStateTime = 0;
        layer.afterDelays = rollAfterDelays(layer.rng, layer.tpl.transitions);
        layer.transition =
          firedTr.duration > 0
            ? {
                from: oldStateName,
                to: newStateName,
                elapsed: 0,
                duration: firedTr.duration,
                easeFn: firedTr.easeFn,
                snapshot,
                weightSnapshot,
              }
            : null;

        emitZeroTimeClipEvents(scope, newState);

        if (newState.onEnter.length > 0) {
          executeActions(scope, newState.onEnter);
        }

        if (scope.path === "") {
          if (inAdvance) scope.stepEventEmitted = true;
          emitToHost({
            type: "statechange",
            layer: layer.tpl.name,
            from: oldStateName,
            to: newStateName,
            time: simTime,
          });
        }

        hops++;
      }

      if (hops === MAX_TRANSITIONS_PER_STEP && findMatchingTransition() !== null) {
        emitScopeEvent(scope, "wisp:transition-loop", { layer: layer.tpl.name });
      }

      scope.activeLayerConsumedTriggers = null;
      scope.activeWhenReadTriggers = null;

      composeLayer(scope, layer);
    }

    // Phase (2c): Bindings and emitters
    evaluateScopeBindingsAndEmitters(scope, substeps, true);

    // Phase (2d): Compute transforms, origins, and geometry for this scope
    updateScopeTransformsAndGeometry(scope, parentWorldMat, parentOpacity, parentVisible);

    // Phase (3): Each direct child instance in document order receives mapped inputs & steps itself
    for (let ci = 0; ci < scope.childrenInOrder.length; ci++) {
      const child = scope.childrenInOrder[ci];
      applyMappedInputsToChild(scope, child, "advance", substeps);
      stepScope(
        child,
        dt,
        substeps,
        scope.worldMats[child.hostNodeIndex],
        scope.worldOpacities[child.hostNodeIndex],
        scope.worldVisible[child.hostNodeIndex] === 1,
      );
    }

    scope.currentTriggers.clear();
  };

  const advance = (rawDt: number): void => {
    const dt = rawDt <= 0 ? 0 : Math.min(rawDt, MAX_DT);

    // SPEC §7 & §19: advance(0) re-evaluates pose, bindings, and display list ONLY; leaves settled unchanged
    if (dt === 0) {
      lastDt = 0;
      evaluateStaticTree("static");
      return;
    }

    const stepHostDirty = hostDirty;
    hostDirty = false;
    for (let i = 0; i < allScopes.length; i++) {
      const s = allScopes[i];
      s.stepPointerDispatched = false;
      s.stepTriggerPending = false;
      s.stepStateChanged = false;
      s.stepActionRan = false;
      s.stepEventEmitted = false;
      s.stepMappedInputChanged = false;
    }
    inAdvance = true;

    try {
      lastDt = dt;
      simTime += dt;

      // Global pointer kinematics
      if (!pointerMovedSinceStep) {
        pointerIdle = Math.min(1e9, pointerIdle + dt);
      }
      const dx = pointerX - prevStepPointerX;
      const dy = pointerY - prevStepPointerY;
      const alpha = -Math.expm1(-dt / 0.1);
      const alphaOverDt = alpha / dt;
      pointerVx = pointerVx * (1 - alpha) + dx * alphaOverDt;
      pointerVy = pointerVy * (1 - alpha) + dy * alphaOverDt;
      pointerSpeed = Math.hypot(pointerVx, pointerVy);
      prevStepPointerX = pointerX;
      prevStepPointerY = pointerY;
      pointerMovedSinceStep = false;

      // Global fixed 1/120 s substeps
      let substeps = 0;
      substepAccum += dt;
      while (substepAccum >= FIXED_H - 1e-12) {
        substepAccum -= FIXED_H;
        if (substepAccum < 0) substepAccum = 0;
        substeps++;
      }

      // Pre-step all scopes before Phase (1): integrate unmapped smoothed inputs, snapshot stepInputValues, rotate triggers & child events
      for (let i = 0; i < allScopes.length; i++) {
        const s = allScopes[i];
        for (let k = 0; k < s.smoothedInputs.length; k++) {
          const sm = s.smoothedInputs[k];
          if (sm.mapped) continue; // mapped smoothed inputs integrate in Phase (3) after receiving parent value
          const target = (s.inputValues.get(sm.name) as number | undefined) ?? sm.s;
          for (let sub = 0; sub < substeps; sub++) {
            stepSmoothState(sm, target, sm.smooth, FIXED_H);
          }
        }
        syncScopeStepInputValues(s);
        s.currentTriggers.clear();
        for (const t of s.nextTriggers) s.currentTriggers.add(t);
        s.nextTriggers.clear();
        if (s.currentTriggers.size > 0) s.stepTriggerPending = true;

        s.currentChildEvents = s.nextChildEvents;
        s.nextChildEvents = [];
        syncScopeEvalEnv(s);
      }

      // Phase (1): Dispatch queued pointer events globally (each listener runs in its owning scope)
      processPointerQueue();

      // Phase (2) & (3): Root handles child events, layers, bindings, then instances recursively in document order
      stepScope(rootScope, dt, substeps, null, 1, true);

      // Rebuild unified global display list and hit geometry
      rebuildGlobalDisplayList();
    } finally {
      inAdvance = false;
    }

    hasAdvanced = true;
    for (let i = 0; i < allScopes.length; i++) {
      const s = allScopes[i];
      if (i === 0 && stepHostDirty) {
        s.lastStepQuiet = false;
        s.lastStepQuietReason = "host state change since previous advance";
      } else if (s.stepPointerDispatched) {
        s.lastStepQuiet = false;
        s.lastStepQuietReason = "pointer event dispatched";
      } else if (s.stepTriggerPending) {
        s.lastStepQuiet = false;
        s.lastStepQuietReason = "trigger pending";
      } else if (s.stepStateChanged) {
        s.lastStepQuiet = false;
        s.lastStepQuietReason = "state changed";
      } else if (s.stepActionRan) {
        s.lastStepQuiet = false;
        s.lastStepQuietReason = "action ran";
      } else if (s.stepEventEmitted) {
        s.lastStepQuiet = false;
        s.lastStepQuietReason = "event emitted";
      } else if (s.stepMappedInputChanged) {
        s.lastStepQuiet = false;
        s.lastStepQuietReason = "mapped input changed";
      } else {
        s.lastStepQuiet = true;
        s.lastStepQuietReason = null;
      }
    }
    isSettled = computeAllSettled();
  };

  // ─────────────────────────── Path Resolution Helpers for External Queries ───────────────────────────

  const resolveScopeAndNode = (
    fullNodePath: string,
  ): { scope: RuntimeScope; nodeId: string } | null => {
    const slash = fullNodePath.lastIndexOf("/");
    if (slash < 0) {
      return { scope: rootScope, nodeId: fullNodePath };
    }
    const instParts = fullNodePath.slice(0, slash).split("/");
    const nodeId = fullNodePath.slice(slash + 1);
    let cur: RuntimeScope = rootScope;
    for (let i = 0; i < instParts.length; i++) {
      const next = cur.childByNodeId.get(instParts[i]);
      if (!next) return null;
      cur = next;
    }
    return { scope: cur, nodeId };
  };

  const computeSubtreeBounds = (scope: RuntimeScope, idx: number): Bounds | null => {
    if (scope.worldVisible[idx] === 0) return null;
    const cn = scope.compiled.nodes[idx];
    const n = cn.node;
    if (n.type === "path" || n.type === "ellipse" || n.type === "rect" || n.type === "text") {
      const b = pathBounds(scope.currentSegs[idx], scope.worldMats[idx]);
      if (!b) return null;
      const hasFill =
        cn.hasGradientFill || cn.staticFill !== undefined || scope.workingProps.has(`${cn.id}.fill`);
      const animStrokeWidth = scope.workingProps.get(`${cn.id}.stroke.width`) as number | undefined;
      const strokeWidth = animStrokeWidth ?? cn.staticStroke?.width ?? 0;
      if (!hasFill && strokeWidth > 0) {
        return expandBounds(b, strokeWidth * matrixMaxScale(scope.worldMats[idx]) * 0.5);
      }
      return b;
    }
    if (n.type === "group") {
      let acc: Bounds | null = null;
      for (const ch of cn.childIndices) {
        acc = unionBounds(acc, computeSubtreeBounds(scope, ch));
      }
      return acc;
    }
    if (n.type === "instance") {
      const child = scope.childByLocalNodeIdx.get(idx);
      if (!child) return null;
      let acc: Bounds | null = null;
      for (let i = 0; i < child.compiled.nodes.length; i++) {
        if (child.compiled.nodes[i].parentIndex === -1) {
          acc = unionBounds(acc, computeSubtreeBounds(child, i));
        }
      }
      return acc;
    }
    if (n.type === "emitter") {
      const em = scope.emitterByNodeIdx.get(idx)!;
      const tpl = cn.particleCompiled;
      if (!tpl || !tpl.visible || em.particles.length === 0) return null;
      const sol = n.scaleOverLife ?? [1, 1];
      let acc: Bounds | null = null;
      for (const p of em.particles) {
        const u = clamp(p.age / p.life, 0, 1);
        const ls = lerp(sol[0], sol[1], u);
        const pm = nodeLocalMatrix(p.x, p.y, 0, 0, p.rot, 0, ls, ls);
        const wm = mul(scope.worldMats[idx], mul(pm, tpl.localMat));
        acc = unionBounds(acc, pathBounds(tpl.segs, wm));
      }
      return acc;
    }
    return null;
  };

  // ─────────────────────────── Public WispInstance API ───────────────────────────

  const instance: WispInstance = {
    get doc(): WispDoc {
      return doc;
    },
    get time(): number {
      return simTime;
    },
    get settled(): boolean {
      return isSettled;
    },
    awake(): string[] {
      return computeAwakeReasons();
    },
    advance,
    setInput(name: string, value: number | boolean | string): void {
      if (applyInputSet(rootScope, name, value, true)) {
        markHostDirty();
      }
    },
    getInput(name: string): number | boolean | string | undefined {
      const def = rootScope.compiled.inputDefs.get(name);
      if (!def) return undefined;
      if (def.type === "trigger") {
        return rootScope.nextTriggers.has(name) || rootScope.currentTriggers.has(name);
      }
      return rootScope.inputValues.get(name);
    },
    smoothedInput(name: string): number | undefined {
      const sm = rootScope.smoothedInputs.find((s) => s.name === name);
      if (sm) return sm.s;
      const v = rootScope.inputValues.get(name);
      return typeof v === "number" ? v : undefined;
    },
    fire(trigger: string): void {
      if (rootScope.compiled.inputDefs.get(trigger)?.type === "trigger") {
        rootScope.nextTriggers.add(trigger);
        markHostDirty();
      }
    },
    pointerMove(x: number, y: number): void {
      if (!pointerHasMoved) {
        prevStepPointerX = x;
        prevStepPointerY = y;
      }
      pointerHasMoved = true;
      pointerX = x;
      pointerY = y;
      pointerPresent = true;
      pointerInside = isInArtboard(x, y);
      pointerIdle = 0;
      pointerMovedSinceStep = true;
      pointerQueue.push({ kind: "move", x, y });
      markHostDirty();
    },
    pointerDown(x: number, y: number): void {
      if (!pointerHasMoved) {
        prevStepPointerX = x;
        prevStepPointerY = y;
      }
      pointerHasMoved = true;
      pointerX = x;
      pointerY = y;
      pointerPresent = true;
      pointerInside = isInArtboard(x, y);
      pointerDown = true;
      pointerIdle = 0;
      pointerMovedSinceStep = true;
      pointerQueue.push({ kind: "down", x, y });
      markHostDirty();
    },
    pointerUp(x: number, y: number): void {
      if (!pointerHasMoved) {
        prevStepPointerX = x;
        prevStepPointerY = y;
      }
      pointerHasMoved = true;
      pointerX = x;
      pointerY = y;
      pointerPresent = true;
      pointerInside = isInArtboard(x, y);
      pointerDown = false;
      pointerIdle = 0;
      pointerMovedSinceStep = true;
      pointerQueue.push({ kind: "up", x, y });
      markHostDirty();
    },
    pointerLeave(): void {
      pointerPresent = false;
      pointerInside = false;
      pointerQueue.push({ kind: "leave" });
      markHostDirty();
    },
    pointerCancel(): void {
      pointerQueue.push({ kind: "cancel" });
      markHostDirty();
    },
    layer(name: string): LayerStatus | undefined {
      const l = rootScope.layerByName.get(name);
      if (!l) return undefined;
      const status: LayerStatus = { state: l.currentState, time: l.stateTime };
      if (l.transition) {
        const progress =
          l.transition.duration <= 0
            ? 1
            : l.transition.easeFn(clamp(l.transition.elapsed / l.transition.duration, 0, 1));
        status.transition = {
          from: l.transition.from,
          to: l.transition.to,
          progress,
        };
      }
      return status;
    },
    states(): Record<string, string> {
      const out: Record<string, string> = {};
      for (let i = 0; i < rootScope.layers.length; i++) {
        out[rootScope.layers[i].tpl.name] = rootScope.layers[i].currentState;
      }
      return out;
    },
    forceState(layerName: string, stateName: string): void {
      const l = rootScope.layerByName.get(layerName);
      if (!l || !l.tpl.states.has(stateName)) return;
      markHostDirty();
      const oldStateName = l.currentState;
      const oldState = l.tpl.states.get(oldStateName)!;
      const newState = l.tpl.states.get(stateName)!;

      if (oldState.onExit.length > 0) {
        executeActions(rootScope, oldState.onExit);
      }
      l.currentState = stateName;
      l.stateTime = 0;
      l.prevStateTime = 0;
      l.transition = null;
      l.afterDelays = rollAfterDelays(l.rng, l.tpl.transitions);

      emitZeroTimeClipEvents(rootScope, newState);

      if (newState.onEnter.length > 0) {
        executeActions(rootScope, newState.onEnter);
      }
      emitToHost({
        type: "statechange",
        layer: l.tpl.name,
        from: oldStateName,
        to: stateName,
        time: simTime,
      });

      evaluateStaticTree("static");
    },
    on(type: WispEvent["type"] | "*", cb: (e: WispEvent) => void): () => void {
      eventSubscribers[type].add(cb);
      return () => {
        eventSubscribers[type].delete(cb);
      };
    },
    displayList(): DisplayList {
      return cachedDisplayList;
    },
    value(path: PropPath): Value | undefined {
      const slash = path.lastIndexOf("/");
      let scope = rootScope;
      let localPropPath = path;
      if (slash >= 0) {
        const segs = path.slice(0, slash).split("/");
        let cur: RuntimeScope = rootScope;
        for (let i = 0; i < segs.length; i++) {
          const next = cur.childByNodeId.get(segs[i]);
          if (!next) return undefined;
          cur = next;
        }
        scope = cur;
        localPropPath = path.slice(slash + 1);
      }
      const parsed = parsePropPath(localPropPath);
      if (!parsed) return undefined;
      const node = scope.compiled.nodeById.get(parsed.nodeId);
      if (!node) return undefined;
      if (node.type === "text" && parsed.prop === "text") {
        const idx = scope.compiled.nodeIndexById.get(parsed.nodeId);
        return idx !== undefined ? (scope.textCache[idx]?.str ?? node.text) : node.text;
      }
      const concretePath = parsed.prop === "scale" ? `${parsed.nodeId}.scaleX` : localPropPath;
      const concreteProp = parsed.prop === "scale" ? "scaleX" : parsed.prop;
      const kind = getPropKind(node, concreteProp);
      if (!kind) return undefined;

      const cur = scope.workingProps.get(concretePath);
      if (cur === undefined) {
        const rest = getRestPropValue(node, concreteProp);
        if (rest === undefined) return undefined;
        if (kind === "color") {
          const r = parseColor(rest as string, palette);
          return r.ok ? formatColor(r.color) : rest;
        }
        return rest;
      }
      switch (kind) {
        case "number":
          return cur as number;
        case "boolean":
          return cur as boolean;
        case "color":
          return formatColor(cur as RGBA);
        case "path":
          return formatPath(cur as PathSeg[]);
      }
    },
    worldBounds(nodeId: string): Bounds | null {
      const resolved = resolveScopeAndNode(nodeId);
      if (!resolved) return null;
      const idx = resolved.scope.compiled.nodeIndexById.get(resolved.nodeId);
      if (idx === undefined) return null;
      return computeSubtreeBounds(resolved.scope, idx);
    },
    hitTest(x: number, y: number): string[] {
      const hits: string[] = [];
      for (let i = hitGeom.length - 1; i >= 0; i--) {
        const entry = hitGeom[i];
        if (hitEntryAt(entry, x, y)) {
          hits.push(entry.id);
        }
      }
      return hits;
    },
  };

  instanceRootScopes.set(instance, rootScope);
  return instance;
}
