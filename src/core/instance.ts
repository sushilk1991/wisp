import type {
  Action,
  Binding,
  BoneInfo,
  Bounds,
  ConstraintInfo,
  ComponentDef,
  Constraint,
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
  SpringSpec,
  State,
  Stroke,
  Transition,
  Value,
  WispDoc,
  WispEvent,
  WispInstance,
} from "./types.ts";
import { formatColor, resolveColor } from "./color.ts";
import { trimPathSegs } from "./trim.ts";
import {
  DEFAULT_STRING_MAX_LENGTH,
  hasOwn,
  MAX_EMITTER_MAX,
  MAX_PATH_SEGS_PER_SHAPE,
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
import { arePathsMorphCompatible } from "./path.ts";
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
import { childNodes, getPropKind, getRestPropValue, parsePropPath, type PropKind } from "./props.ts";
import {
  buildSkinGeometry,
  collectBoneRuns,
  defaultBend,
  deformPoints,
  expandBoneList,
  expandBoneNodes,
  flattenPoints,
  mixRotation,
  packShares,
  segsFromPoints,
  solveIk,
  subdivide,
  trailingAngle,
  waveAngle,
  type PackedShares,
} from "./rig.ts";
import { clamp, lerp } from "./util.ts";

const FIXED_H = 1 / 120;
const MAX_DT = 0.25;
const MAX_TRANSITIONS_PER_STEP = 8;
const SMOOTH_OMEGA_FACTOR = 2.14619322; // (1 + x) * e^-x = e^-1 => 63.21% at t = T
const REST_EPS = 1e-3;

const NODE_PROP_SUFFIXES =
  "x,y,rotation,skewX,scaleX,scaleY,opacity,visible,fill,stroke.color,stroke.width,stroke.dashOffset,stroke.trimStart,stroke.trimEnd,stroke.trimOffset,d,cx,cy,rx,ry,width,height,radius,size,letterSpacing,rate".split(",");
const K_X = 0, K_Y = 1, K_ROT = 2, K_SKEWX = 3, K_SX = 4, K_SY = 5, K_OP = 6, K_VIS = 7;
const K_FILL = 8, K_SCOL = 9, K_SW = 10, K_DOFF = 11, K_TS = 12, K_TE = 13, K_TO = 14;
const K_D = 15, K_CX = 16, K_CY = 17, K_RX = 18, K_RY = 19, K_W = 20, K_H = 21, K_RAD = 22, K_SIZE = 23, K_LS = 24, K_RATE = 25;

const D_PTR = 1, D_TRIG = 2, D_STATE = 4, D_ACT = 8, D_EV = 16, D_MAP = 32;
const DIRTY_REASONS = ["pointer event", "trigger pending", "state changed", "action ran", "event emitted", "mapped input changed"];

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
  staticOpacity: number;
  staticLocalMat: Mat | null;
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
  // Precomputed property lookup keys indexed by K_* ("" when never driven by any pose, clip, or binding)
  k: string[];
  gk?: string[];
  sk?: [string, string][];
  /** A bone's tip (its pivot is originX/originY). Undefined for every other node. */
  boneTo?: [number, number];
  /** Index of the last node of this node's subtree (nodes are in document order). */
  subtreeEnd: number;
}

type CompiledSpring =
  | { kind: "smooth"; smooth: number }
  | { kind: "phys"; stiffness: number; damping: number; mass: number };

/** A skinned path (SPEC §22.2): everything that is fixed at load. */
interface CompiledSkin {
  nodeIndex: number;
  /** Listed bones, root first. */
  boneIndices: number[];
  /** Parent node of the root bone; -1 when the root bone is at the top of the scope. */
  anchorIndex: number;
  counts: number[];
  /** The authored `d`, subdivided: the structure of what is drawn. */
  template: PathSeg[];
  /** Path space to the root's parent space, in the bind pose. */
  toAnchor: Mat;
  /** The subdivided authored points in the root's parent space. */
  bindQ: Float64Array;
  shares: PackedShares;
}

interface CompiledConstraintBase {
  /** Position in the scope's `constraints`. */
  index: number;
  /** Bones written, in order. */
  bones: number[];
  label: string;
  mixAst: ExprNode | null;
  mixNum: number;
  clockMask: number;
}

type CompiledConstraint =
  | (CompiledConstraintBase & {
      kind: "ik";
      targetNode: number;
      xAst: ExprNode | null;
      yAst: ExprNode | null;
      bend: 1 | -1;
      soften: number;
      spring?: CompiledSpring;
    })
  | (CompiledConstraintBase & { kind: "follow"; spring: CompiledSpring; gain: number })
  | (CompiledConstraintBase & {
      kind: "wave";
      amp: number | [number, number];
      freq: number;
      spread: number;
      phase: number;
    });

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
        ast?: ExprNode;
        val?: number | boolean | string;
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
  spring?: CompiledSpring;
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
  /** Bones in document order, skinned paths and constraints (SPEC §22). Empty in most documents. */
  boneIndices: number[];
  skins: CompiledSkin[];
  constraints: CompiledConstraint[];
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

/** One constraint's state (SPEC §22.3, §22.4): springs, and what it wrote on the last step. */
interface RuntimeConstraint {
  tpl: CompiledConstraint;
  /** ik: the target spring. follow: one spring point per bone. Flat [x, vx, y, vy] per point. */
  spring: Float64Array;
  /** What each spring is following, flat [x, y] per point. */
  springTarget: Float64Array;
  springInitialized: boolean;
  /** The rotation of each bone after this constraint ran, on the last positive step. */
  prevOut: Float64Array;
  movedOnLastStep: boolean;
  lastMix: number;
  /** ik: the target after its spring, in artboard coordinates, for inspection; NaN until there is one. */
  lastTarget: Float64Array;
}

/** One skinned path's state: what it was last computed from, so an unchanged rig costs nothing. */
interface RuntimeSkin {
  tpl: CompiledSkin;
  pose: Float64Array;
  lastPose: Float64Array;
  lastM: Mat | null;
  lastD: PathSeg[] | null;
  out: PathSeg[] | null;
}

/**
 * Scratch for skin deformation, shared by every skin of every instance. The work is synchronous, and
 * a buffer per instance would multiply a long path by the number of instances that place it.
 */
let skinScratch = new Float64Array(0);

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
  fitSize?: number;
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
  constraintStates: RuntimeConstraint[];
  skinStates: RuntimeSkin[];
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

  activeLayerConsumedTriggers: Set<string> | null;
  activeWhenReadTriggers: Set<string> | null;
  readLivePropsInExpr: boolean;
  evalEnv: ExprEvalEnv;

  stepDirty: number;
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
  worldBounds: Bounds | null | undefined;
  flattened: FlattenedSubpath[] | null;
  activeClips: ActiveClip[];
}

const EMPTY_CLIPS: ActiveClip[] = [];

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

function formatLayerStatus(l: RuntimeLayer): LayerStatus {
  const st: LayerStatus = { state: l.currentState, time: l.stateTime };
  if (l.transition) {
    const { from, to, elapsed, duration, easeFn } = l.transition;
    st.transition = { from, to, progress: duration <= 0 ? 1 : easeFn(clamp(elapsed / duration, 0, 1)) };
  }
  return st;
}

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
      layers[l.tpl.name] = formatLayerStatus(l);
    }
    return {
      id: scope.nodeId,
      path: scope.path,
      of: scope.ofName,
      inputs,
      states,
      layers,
      nodeIds: scope.compiled.nodes.map((n) => n.id),
      children: scope.childrenInOrder.map(buildInfo),
    };
  };

  return root.childrenInOrder.map(buildInfo);
}

/** Every scope of an instance, the document's first, then its instances in document order. */
function scopesOf(inst: WispInstance): RuntimeScope[] {
  const root = instanceRootScopes.get(inst);
  const out: RuntimeScope[] = [];
  const walk = (scope: RuntimeScope): void => {
    out.push(scope);
    scope.childrenInOrder.forEach(walk);
  };
  if (root) walk(root);
  return out;
}

/**
 * Every bone as placed by the latest step (SPEC §22.6). Tools reach it as `instance.bones()`;
 * it lives here, outside the instance, so the web player's bundle does not carry it.
 */
export function rigBones(inst: WispInstance): BoneInfo[] {
  const out: BoneInfo[] = [];
  for (const scope of scopesOf(inst)) {
    const prefix = scope.path === "" ? "" : `${scope.path}/`;
    const nodes = scope.compiled.nodes;
    for (const bi of scope.compiled.boneIndices) {
      const b = nodes[bi];
      const wm = scope.worldMats[bi];
      const parent = b.parentIndex >= 0 && nodes[b.parentIndex].boneTo ? nodes[b.parentIndex].id : undefined;
      out.push({
        id: `${prefix}${b.id}`,
        from: applyPoint(wm, b.originX, b.originY),
        to: applyPoint(wm, b.boneTo![0], b.boneTo![1]),
        ...(parent !== undefined ? { parent: `${prefix}${parent}` } : {}),
      });
    }
  }
  return out;
}

/** What each constraint worked with on the latest step (SPEC §22.6); `instance.constraints()` for tools. */
export function rigConstraints(inst: WispInstance): ConstraintInfo[] {
  const out: ConstraintInfo[] = [];
  for (const scope of scopesOf(inst)) {
    const prefix = scope.path === "" ? "" : `${scope.path}/`;
    const nodes = scope.compiled.nodes;
    for (const rc of scope.constraintStates) {
      const tpl = rc.tpl;
      const info: ConstraintInfo = {
        scope: scope.path,
        index: tpl.index,
        type: tpl.kind,
        bones: tpl.bones.map((bi) => `${prefix}${nodes[bi].id}`),
        mix: rc.lastMix,
      };
      if (tpl.kind === "ik" && Number.isFinite(rc.lastTarget[0]) && Number.isFinite(rc.lastTarget[1])) {
        info.target = [rc.lastTarget[0], rc.lastTarget[1]];
        if (tpl.spring && rc.springInitialized) {
          // What the spring follows is kept in the scope's coordinates; the host node carries it to the artboard.
          const host = scope.parent ? scope.parent.worldMats[scope.hostNodeIndex] : null;
          const gx = rc.springTarget[0], gy = rc.springTarget[1];
          info.goal = host ? applyPoint(host, gx, gy) : [gx, gy];
        }
      }
      if (tpl.kind === "follow" && rc.springInitialized) {
        info.followers = tpl.bones.map((_, i) => [rc.spring[i * 4], rc.spring[i * 4 + 2]] as [number, number]);
      }
      out.push(info);
    }
  }
  return out;
}

// ─────────────────────────── Pure Helpers ───────────────────────────

function deriveStreamSeed(docSeed: number, label: string): number {
  const h = hashString(label);
  const mixed = Math.imul((docSeed | 0) ^ h, 0x9e3779b1) ^ (h >>> 16);
  return mixed >>> 0;
}

function resolveRgba(raw: string, palette: Record<string, string> | undefined, fallback: RGBA): RGBA {
  const r = resolveColor(raw, palette);
  return Array.isArray(r) ? r : fallback;
}

function resolvePaintStatic(
  paint: Paint | null | undefined,
  palette?: Record<string, string>,
): ResolvedPaint | undefined {
  if (paint === null || paint === undefined) return undefined;
  if (typeof paint === "string") {
    const r = resolveColor(paint, palette);
    return Array.isArray(r) ? { type: "solid", color: r } : undefined;
  }
  const stops = paint.stops.map((s) => ({ offset: s.offset, color: resolveRgba(s.color, palette, [0, 0, 0, 1]) }));
  if (paint.type === "linear") {
    return { type: "linear", x1: paint.x1, y1: paint.y1, x2: paint.x2, y2: paint.y2, stops };
  }
  return {
    type: "radial",
    cx: paint.cx,
    cy: paint.cy,
    r: paint.r,
    fx: paint.fx ?? paint.cx,
    fy: paint.fy ?? paint.cy,
    stops,
  };
}

function resolveShadowStatic(
  shadow: { color: string; blur: number; x?: number; y?: number } | undefined,
  palette?: Record<string, string>,
): { color: RGBA; blur: number; x: number; y: number } | undefined {
  return shadow
    ? { color: resolveRgba(shadow.color, palette, [0, 0, 0, 1]), blur: shadow.blur, x: shadow.x ?? 0, y: shadow.y ?? 0 }
    : undefined;
}

function resolveStrokeStatic(
  stroke: Stroke | null | undefined,
  palette?: Record<string, string>,
): ResolvedStroke | undefined {
  if (!stroke) return undefined;
  return {
    color: resolveRgba(stroke.color, palette, [0, 0, 0, 1]),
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

/** One fixed substep of a spring of either kind (SPEC §7), on a state `{ s, v }`. */
function stepSpringState(state: { s: number; v: number }, sp: CompiledSpring, g: number, h: number): void {
  if (sp.kind === "smooth") {
    stepSmoothState(state, g, sp.smooth, h);
  } else {
    const a = (sp.stiffness * (g - state.s) - sp.damping * state.v) / sp.mass;
    state.v += a * h;
    state.s += state.v * h;
  }
}

function stepSingleSpring(b: RuntimeBinding, g: number, h: number): void {
  const sp = b.tpl.spring;
  if (sp) stepSpringState(b, sp, g, h);
}

function compileSpring(sp: SpringSpec): CompiledSpring {
  return "smooth" in sp
    ? { kind: "smooth", smooth: sp.smooth }
    : { kind: "phys", stiffness: sp.stiffness, damping: sp.damping, mass: sp.mass ?? 1 };
}

const SPRING_SCRATCH = { s: 0, v: 0 };

/** Step one axis of a constraint spring kept as [value, velocity] at `o` in `state`: the binding integrators. */
function stepArraySpring(sp: CompiledSpring, state: Float64Array, o: number, g: number, substeps: number): void {
  SPRING_SCRATCH.s = state[o];
  SPRING_SCRATCH.v = state[o + 1];
  for (let i = 0; i < substeps; i++) stepSpringState(SPRING_SCRATCH, sp, g, FIXED_H);
  state[o] = SPRING_SCRATCH.s;
  state[o + 1] = SPRING_SCRATCH.v;
}

// ─────────────────────────── Scene Compilation (once per component / root) ───────────────────────────

function compileScene(
  scene: Pick<ComponentDef, "nodes" | "poses" | "clips" | "machine" | "bindings" | "constraints">,
  palette: Record<string, string> | undefined,
  compiledFonts: Map<string, ParsedFont>,
  compInputDefs: Map<string, Map<string, InputDef>>,
): CompiledScene {
  const nodes: CompiledNodeTemplate[] = [];
  const nodeIndexById = new Map<string, number>();
  const nodeById = new Map<string, Node>();
  const boneIndices: number[] = [];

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
        staticShadow = resolveShadowStatic(node.shadow, palette);
      } else if (node.type === "emitter") {
        emitterResolvedColors = [];
        if (node.colors && node.colors.length > 0) {
          for (const c of node.colors) {
            const parsed = resolveColor(c, palette);
            if (Array.isArray(parsed)) emitterResolvedColors.push({ type: "solid", color: parsed });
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
            if (def.type === "string" && typeof rawVal === "string") {
              const tp = parseTextTemplate(rawVal);
              const parts: TemplatePart[] = tp.ok ? tp.parts : [{ kind: "literal", text: rawVal }];
              let cm = 0;
              for (const part of parts) {
                if (part.kind === "expr" && !(part.bareIdent !== undefined && inputDefs.get(part.bareIdent)?.type === "string")) {
                  cm |= analyzeExprClockMask(part.ast);
                }
              }
              mappingClockMask |= cm;
              inputMappings.push({ inputName: inName, inputType: "string", kind: "template", parts, clockMask: cm });
            } else if (typeof rawVal === "string" && def.type !== "string") {
              const ast = compileExprOrNull(rawVal);
              if (ast) {
                const cm = analyzeExprClockMask(ast);
                mappingClockMask |= cm;
                inputMappings.push({ inputName: inName, inputType: def.type, kind: "expr", ast, clockMask: cm });
              }
            } else if (def.type === "number" || def.type === "bool") {
              inputMappings.push({ inputName: inName, inputType: def.type, kind: "const", val: rawVal as number | boolean, clockMask: 0 });
            }
          }
        }
      }

      // A bone pivots on `from` (SPEC §22.1); `expandBoneNodes` has filled it in.
      const defaultOriginX = node.type === "text" ? (node.at?.[0] ?? 0) : node.type === "bone" ? (node.from?.[0] ?? 0) : 0;
      const defaultOriginY = node.type === "text" ? (node.at?.[1] ?? 0) : node.type === "bone" ? (node.from?.[1] ?? 0) : 0;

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
        staticOpacity: clamp(node.opacity ?? 1, 0, 1),
        staticLocalMat: null,
        fillRule,
        blend: node.blend,
        emitterResolvedColors,
        textFont,
        textTemplate,
        textClockMask,
        instanceOf,
        inputMappings,
        mappingClockMask,
        k: [],
        subtreeEnd: idx,
      };
      if (node.type === "bone") {
        cn.boneTo = [node.to[0], node.to[1]];
        boneIndices.push(idx);
      }
      nodes.push(cn);
      if (parentIndex >= 0) {
        nodes[parentIndex].childIndices.push(idx);
      }
      const kids = childNodes(node);
      if (kids) {
        registerNodes(kids, idx);
        cn.subtreeEnd = nodes.length - 1;
      }
    }
  };
  // Runs become bones and every bone gets its pivot, so documents that did not come through `parse` work too.
  const boneRuns = collectBoneRuns(scene.nodes);
  const boneList = (ids: readonly string[]): string[] => (boneRuns.size > 0 ? expandBoneList(ids, boneRuns) : (ids as string[]));
  registerNodes(expandBoneNodes(scene.nodes), -1);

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
      cn.particleCompiled = {
        segs: shapeToBaseSegs(p),
        localMat: pLocal,
        opacity: p.opacity ?? 1,
        visible: p.visible ?? true,
        fill: resolvePaintStatic(p.fill, palette),
        stroke: resolveStrokeStatic(p.stroke, palette),
        fillRule: p.fillRule ?? "nonzero",
        shadow: resolveShadowStatic(p.shadow, palette),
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
      restValues.set(propPath, resolveRgba((rawRest as string) ?? "#00000000", palette, [0, 0, 0, 0]));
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
  // A constraint writes the rotation of its bones (SPEC §22.3), so those are driven properties too.
  if (scene.constraints) {
    for (const c of scene.constraints) {
      if (!Array.isArray(c.bones)) continue;
      for (const id of boneList(c.bones)) {
        if (nodeById.get(id)?.type === "bone") registerProp(`${id}.rotation`);
      }
    }
  }

  // Precompute driven property lookup keys and static local matrices per node
  for (const cn of nodes) {
    const id = cn.id;
    const n = cn.node;
    const key = (p: string): string => {
      const full = `${id}.${p}`;
      return restValues.has(full) ? full : "";
    };
    const k = NODE_PROP_SUFFIXES.map(key);
    cn.k = k;
    if (!k[K_X] && !k[K_Y] && !k[K_ROT] && !k[K_SKEWX] && !k[K_SX] && !k[K_SY]) {
      cn.staticLocalMat = nodeLocalMatrix(
        n.x ?? 0, n.y ?? 0, cn.originX, cn.originY,
        n.rotation ?? 0, n.skewX ?? 0, n.scaleX ?? 1, n.scaleY ?? 1,
      );
    }
    if (cn.hasGradientFill && cn.staticFill && cn.staticFill.type !== "solid") {
      const coords = cn.staticFill.type === "linear"
        ? ["fill.x1", "fill.y1", "fill.x2", "fill.y2"]
        : ["fill.cx", "fill.cy", "fill.r", "fill.fx", "fill.fy"];
      const gk = coords.map(key);
      const sk: [string, string][] = cn.staticFill.stops.map((_, si) => [
        key(`fill.stops.${si}.offset`),
        key(`fill.stops.${si}.color`),
      ]);
      if (gk.some(Boolean) || sk.some(([o, c]) => o || c)) {
        cn.gk = gk;
        cn.sk = sk;
      }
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
          if (typeof v === "string" && t.def.type !== "string") {
            const ast = compileExprOrNull(v);
            if (ast) entries.push({ childId: t.childId, inputName: t.inputName, targetType: t.def.type, ast });
          } else {
            entries.push({ childId: t.childId, inputName: t.inputName, targetType: t.def.type, val: v });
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
      const spring: CompiledBindingTemplate["spring"] = b.spring ? compileSpring(b.spring) : undefined;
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

  // ── Skins (SPEC §22.2) ──
  const skins: CompiledSkin[] = [];
  let bindMats: Mat[] | null = null;
  for (const cn of nodes) {
    const n = cn.node;
    if (n.type !== "path" || !n.skin) continue;
    const list: number[] = [];
    const parentInList: number[] = [];
    const skinBones = Array.isArray(n.skin.bones) ? boneList(n.skin.bones) : [];
    let ok = skinBones.length > 0;
    for (const id of skinBones) {
      const bi = nodeIndexById.get(id);
      if (bi === undefined || !nodes[bi].boneTo || list.includes(bi)) { ok = false; break; }
      const p = list.indexOf(nodes[bi].parentIndex);
      if (list.length > 0 && p < 0) { ok = false; break; }
      parentInList.push(p);
      list.push(bi);
    }
    if (!ok) continue;
    if (!bindMats) {
      // The bind pose: every bone at 0, every other node at its authored transform.
      bindMats = new Array<Mat>(nodes.length);
      for (const b of nodes) {
        const bn = b.node;
        const local = b.boneTo
          ? identity()
          : nodeLocalMatrix(bn.x ?? 0, bn.y ?? 0, b.originX, b.originY, bn.rotation ?? 0, bn.skewX ?? 0, bn.scaleX ?? 1, bn.scaleY ?? 1);
        bindMats[b.index] = b.parentIndex >= 0 ? mul(bindMats[b.parentIndex], local) : local;
      }
    }
    const anchorIndex = nodes[list[0]].parentIndex;
    let toAnchor: Mat = bindMats[cn.index];
    if (anchorIndex >= 0) {
      const inv = invert(bindMats[anchorIndex]);
      if (!inv) continue;
      toAnchor = mul(inv, toAnchor);
    }
    const boneSegs: number[] = [];
    for (const bi of list) {
      const b = nodes[bi];
      boneSegs.push(b.originX, b.originY, b.boneTo![0], b.boneTo![1]);
    }
    const geo = buildSkinGeometry(cn.baseSegs, toAnchor, boneSegs, parentInList, n.skin, MAX_PATH_SEGS_PER_SHAPE);
    if (!geo) continue;
    const { counts, template, bindQ, rows } = geo;
    skins.push({ nodeIndex: cn.index, boneIndices: list, anchorIndex, counts, template, toAnchor, bindQ, shares: packShares(rows) });
  }

  // ── Constraints (SPEC §22.3) ──
  const constraints: CompiledConstraint[] = [];
  if (scene.constraints) {
    for (let index = 0; index < scene.constraints.length; index++) {
      const c: Constraint = scene.constraints[index];
      const bones: number[] = [];
      const ids = Array.isArray(c.bones) ? boneList(c.bones) : [];
      let ok = ids.length > 0;
      for (const id of ids) {
        const bi = nodeIndexById.get(id);
        if (bi === undefined || !nodes[bi].boneTo) { ok = false; break; }
        bones.push(bi);
      }
      if (!ok) continue;
      // Every bone after the first must be a child bone of the one before it.
      for (let i = 1; i < bones.length; i++) if (nodes[bones[i]].parentIndex !== bones[i - 1]) ok = false;
      if (!ok) continue;
      const mixAst = typeof c.mix === "string" ? compileExprOrNull(c.mix) : null;
      const base: CompiledConstraintBase = {
        index,
        bones,
        label: `${c.type} ${ids[0]}`,
        mixAst,
        mixNum: typeof c.mix === "number" ? c.mix : 1,
        clockMask: mixAst ? analyzeExprClockMask(mixAst) : 0,
      };
      if (c.type === "ik") {
        if (bones.length > 2) continue;
        let targetNode = -1;
        let xAst: ExprNode | null = null;
        let yAst: ExprNode | null = null;
        if (typeof c.target === "string") {
          targetNode = nodeIndexById.get(c.target) ?? -1;
          if (targetNode < 0) continue;
        } else {
          xAst = compileExprOrNull(c.target?.x);
          yAst = compileExprOrNull(c.target?.y);
          if (!xAst || !yAst) continue;
          base.clockMask |= analyzeExprClockMask(xAst) | analyzeExprClockMask(yAst);
        }
        let bend: 1 | -1 = c.bend === -1 ? -1 : 1;
        if (c.bend === undefined && bones.length === 2) {
          const u = nodes[bones[0]], v = nodes[bones[1]];
          const vn = v.node;
          bend = defaultBend(
            v.originX + (vn.x ?? 0) - u.originX, v.originY + (vn.y ?? 0) - u.originY,
            v.boneTo![0] - v.originX, v.boneTo![1] - v.originY,
          ).bend;
        }
        constraints.push({
          ...base, kind: "ik", targetNode, xAst, yAst, bend,
          soften: typeof c.soften === "number" && c.soften > 0 ? c.soften : 0,
          ...(c.spring ? { spring: compileSpring(c.spring) } : {}),
        });
      } else if (c.type === "follow") {
        if (!c.spring) continue;
        constraints.push({ ...base, kind: "follow", spring: compileSpring(c.spring), gain: c.gain ?? 1 });
      } else if (c.type === "wave") {
        constraints.push({
          ...base, kind: "wave",
          amp: Array.isArray(c.amp) ? [c.amp[0], c.amp[1]] : c.amp,
          freq: c.freq,
          spread: c.spread ?? 1 / bones.length,
          phase: c.phase ?? 0,
        });
      }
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
    boneIndices,
    skins,
    constraints,
  };
}

// ─────────────────────────── WispInstance Implementation ───────────────────────────

export function createInstance(doc: WispDoc, opts?: InstanceOptions): WispInstance {
  const docSeed = opts?.seed ?? 1;
  const palette = doc.palette;

  let background: RGBA | null = null;
  if (doc.artboard.background) {
    const r = resolveColor(doc.artboard.background, palette);
    background = Array.isArray(r) ? r : null;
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
    if (inAdvance) scope.stepDirty |= D_EV;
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

    const constraintStates: RuntimeConstraint[] = compiled.constraints.map((tpl) => {
      const points = tpl.kind === "follow" ? tpl.bones.length : 1;
      return {
        tpl,
        spring: new Float64Array(points * 4),
        springTarget: new Float64Array(points * 2),
        springInitialized: false,
        prevOut: new Float64Array(tpl.bones.length),
        movedOnLastStep: false,
        lastMix: 0,
        lastTarget: new Float64Array([NaN, NaN]),
      };
    });
    const skinStates: RuntimeSkin[] = compiled.skins.map((tpl) => ({
      tpl,
      pose: new Float64Array(tpl.boneIndices.length * 5),
      lastPose: new Float64Array(tpl.boneIndices.length * 5),
      lastM: null,
      lastD: null,
      out: null,
    }));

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
      constraintStates,
      skinStates,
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
      activeLayerConsumedTriggers: null,
      activeWhenReadTriggers: null,
      readLivePropsInExpr: false,
      evalEnv: null as unknown as ExprEvalEnv,
      stepDirty: 0,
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
      if (cn.node.type === "group" || cn.node.type === "bone") {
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
    const env = scope.evalEnv;
    if (parentWorldMat === null) {
      env.pointerX = pointerX;
      env.pointerY = pointerY;
      env.pointerVx = pointerVx;
      env.pointerVy = pointerVy;
      env.pointerSpeed = pointerSpeed;
    } else {
      const inv = invert(parentWorldMat);
      if (inv !== null) {
        const [lx, ly] = applyPoint(inv, pointerX, pointerY);
        const lvx = inv[0] * pointerVx + inv[2] * pointerVy;
        const lvy = inv[1] * pointerVx + inv[3] * pointerVy;
        env.pointerX = lx;
        env.pointerY = ly;
        env.pointerVx = lvx;
        env.pointerVy = lvy;
        env.pointerSpeed = Math.hypot(lvx, lvy);
      } else {
        env.pointerX = env.pointerY = env.pointerVx = env.pointerVy = env.pointerSpeed = 0;
      }
    }
    env.time = simTime;
    env.dt = lastDt;
    env.pointerPresent = pointerPresent;
    env.pointerInside = pointerInside;
    env.pointerDown = pointerDown;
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
    let val: number | boolean | string;
    if (def.type === "bool") {
      if (typeof rawVal === "string") return false;
      val = Boolean(rawVal);
    } else if (def.type === "string") {
      if (typeof rawVal !== "string") return false;
      val = sanitizeStringInput(rawVal, def.maxLength ?? DEFAULT_STRING_MAX_LENGTH);
    } else {
      if (typeof rawVal === "string") return false;
      let n = typeof rawVal === "boolean" ? (rawVal ? 1 : 0) : Number(rawVal);
      if (!Number.isFinite(n)) n = 0;
      if (def.min !== undefined && n < def.min) n = def.min;
      if (def.max !== undefined && n > def.max) n = def.max;
      val = n;
    }
    if (scope.inputValues.get(name) === val) return false;
    scope.inputValues.set(name, val);
    if (emitHostInputEvent && scope.path === "") {
      if (inAdvance) scope.stepDirty |= D_EV;
      emitToHost({ type: "input", name, value: val, time: simTime });
    }
    return true;
  };

  const executeActions = (scope: RuntimeScope, actions: CompiledAction[]): void => {
    if (inAdvance && actions.length > 0) scope.stepDirty |= D_ACT;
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
          if (entry.ast) {
            const v = evalExpr(entry.ast, scope.evalEnv);
            applyInputSet(targetScope, entry.inputName, entry.targetType === "bool" ? v !== 0 : v, true);
          } else {
            applyInputSet(targetScope, entry.inputName, entry.val!, true);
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

    if (entry.worldBounds === undefined) {
      entry.worldBounds = pathBounds(entry.segs, entry.worldMat);
    }
    const b = entry.worldBounds;
    if (!b) return false;

    if (entry.hasFill) {
      if (x < b.x || x > b.x + b.width || y < b.y || y > b.y + b.height) return false;
      if (entry.flattened === null) {
        entry.flattened = flattenPath(entry.segs, 0.5, entry.worldMat);
      }
      return pointInSubpaths(x, y, entry.flattened, entry.fillRule);
    }

    if (entry.hasStroke) {
      const pad = entry.strokeWidth * matrixMaxScale(entry.worldMat) * 0.5;
      const sb = expandBounds(b, pad);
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
    if (inAdvance) rootScope.stepDirty |= D_PTR;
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

    const byPrecedence = (
      a: { t: number; hitOrder: number; depth: number },
      b: { t: number; hitOrder: number; depth: number },
    ) => b.hitOrder - a.hitOrder || b.depth - a.depth || b.t - a.t;

    const runListener = (ls: GlobalPointerListener): boolean => {
      syncScopeEvalEnv(ls.scope);
      ls.scope.readLivePropsInExpr = false;
      if (ls.tpl.whenAst && evalExpr(ls.tpl.whenAst, ls.scope.evalEnv) === 0) return false;
      if (inAdvance) ls.scope.stepDirty |= D_PTR;
      executeActions(ls.scope, ls.tpl.actions);
      return true;
    };

    const dispatchEnterLeave = (eventType: "pointerenter" | "pointerleave", targetIdx: number): void => {
      const matching = globalPointerListeners
        .filter((ls) => ls.tpl.on === eventType && ls.globalTargetIdx === targetIdx)
        .sort((a, b) => b.scopeDepth - a.scopeDepth || a.scopeOrder - b.scopeOrder || a.listenerIndex - b.listenerIndex);
      for (const ls of matching) runListener(ls);
    };

    const dispatchPrecedenceEvent = (
      eventType: "pointerdown" | "pointerup" | "click" | "pointermove",
      hitOrderByTarget: Map<number, number>,
    ): void => {
      const candidates: { ls: GlobalPointerListener; hitOrder: number }[] = [];
      for (let i = 0; i < globalPointerListeners.length; i++) {
        const ls = globalPointerListeners[i];
        if (ls.tpl.on !== eventType) continue;
        const hitOrder = hitOrderByTarget.get(ls.globalTargetIdx);
        if (hitOrder !== undefined && hitOrder >= -1) candidates.push({ ls, hitOrder });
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
        if (runListener(ls) && !ls.tpl.pass) break;
      }
    };

    const updateHover = (x: number, y: number): Map<number, number> => {
      const hitOrderByTarget = new Map<number, number>();
      const entered: { t: number; hitOrder: number; depth: number }[] = [];
      const left: { t: number; hitOrder: number; depth: number }[] = [];

      for (const t of listenerTargets) {
        const prevHitOrder = targetHoveredHitOrder.get(t);
        const hitOrder = frontMostHitOrderForTarget(t, x, y);
        const now = hitOrder >= -1;
        if (now) hitOrderByTarget.set(t, hitOrder);
        if (prevHitOrder === undefined && now) {
          targetHoveredHitOrder.set(t, hitOrder);
          entered.push({ t, hitOrder, depth: t >= 0 ? globalDepth[t] : -1 });
        } else if (prevHitOrder !== undefined && now) {
          targetHoveredHitOrder.set(t, hitOrder);
        } else if (prevHitOrder !== undefined && !now) {
          targetHoveredHitOrder.delete(t);
          left.push({ t, hitOrder: prevHitOrder, depth: t >= 0 ? globalDepth[t] : -1 });
        }
      }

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
        toLeave.sort(byPrecedence);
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

  const evalLayerTransition = (
    scope: RuntimeScope,
    tr: ActiveTransition,
    S: Map<string, InternalValue>,
    isAdd: boolean,
    target: Map<string, InternalValue>,
    compose: boolean,
  ): void => {
    const w = tr.duration <= 0 ? 1 : tr.easeFn(clamp(tr.elapsed / tr.duration, 0, 1));
    const keys = new Set<string>([...S.keys(), ...tr.snapshot.keys()]);
    for (const p of keys) {
      const kind = scope.compiled.propKinds.get(p)!;
      if (kind === "boolean") {
        const sVal = S.get(p);
        if (sVal !== undefined) target.set(p, sVal);
        else if (compose) target.set(p, getUnderlying(scope, p));
        continue;
      }
      const isRot = p.endsWith(".rotation");
      if (isAdd) {
        const fRaw = (tr.snapshot.get(p) as number | undefined) ?? 0;
        const s = (S.get(p) as number | undefined) ?? 0;
        const v = lerp(isRot ? shiftAngleNear(fRaw, s) : fRaw, s, w);
        target.set(p, compose ? (getUnderlying(scope, p) as number) + v : v);
      } else {
        const u = getUnderlying(scope, p);
        const fRaw = tr.snapshot.get(p) ?? u;
        const s = S.get(p) ?? u;
        target.set(p, mixInternalValue(kind, isRot ? shiftAngleNear(fRaw as number, s as number) : fRaw, s, w));
      }
    }
  };

  const snapshotLayerOutput = (
    scope: RuntimeScope,
    layer: RuntimeLayer,
  ): Map<string, InternalValue> => {
    const isAdd = layer.tpl.mode === "add";
    const S = sampleStateValues(scope, layer.tpl.states.get(layer.currentState)!, layer.stateTime, isAdd);
    if (!layer.transition) return new Map(S);
    const snap = new Map<string, InternalValue>();
    evalLayerTransition(scope, layer.transition, S, isAdd, snap, false);
    return snap;
  };

  const composeLayer = (scope: RuntimeScope, layer: RuntimeLayer): void => {
    const isAdd = layer.tpl.mode === "add";
    const S = sampleStateValues(scope, layer.tpl.states.get(layer.currentState)!, layer.stateTime, isAdd);
    if (!layer.transition) {
      for (const [p, v] of S) {
        scope.workingProps.set(p, isAdd ? (getUnderlying(scope, p) as number) + (v as number) : v);
      }
      return;
    }
    evalLayerTransition(scope, layer.transition, S, isAdd, scope.workingProps, true);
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

  const numKey = (wp: Map<string, InternalValue>, key: string, fallback: number): number =>
    key ? ((wp.get(key) as number | undefined) ?? fallback) : fallback;

  const boolKey = (wp: Map<string, InternalValue>, key: string, fallback: boolean): boolean =>
    key ? ((wp.get(key) as boolean | undefined) ?? fallback) : fallback;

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
      em.currentRate = numKey(scope.workingProps, scope.compiled.nodes[em.nodeIndex].k[K_RATE], em.node.rate ?? 0);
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
    const wp = scope.workingProps;
    refreshScopeMatrices(scope, 0, nodes.length - 1, parentWorldMat);
    for (let i = 0; i < nodes.length; i++) {
      const cn = nodes[i];
      const n = cn.node;
      const k = cn.k;
      const op = k[K_OP] ? clamp(numKey(wp, k[K_OP], n.opacity ?? 1), 0, 1) : cn.staticOpacity;
      const vis = boolKey(wp, k[K_VIS], n.visible ?? true);

      const scopeMat = scope.scopeMats[i];
      const [sxPos, syPos] = applyPoint(scopeMat, cn.originX, cn.originY);
      scope.scopeOriginsX[i] = sxPos;
      scope.scopeOriginsY[i] = syPos;

      scope.worldOpacities[i] =
        cn.parentIndex >= 0 ? scope.worldOpacities[cn.parentIndex] * op : parentOpacity * op;
      scope.worldVisible[i] =
        vis && (cn.parentIndex < 0 ? parentVisible : scope.worldVisible[cn.parentIndex] === 1) ? 1 : 0;

      if (n.type === "path") {
        const animD = k[K_D] ? wp.get(k[K_D]) : undefined;
        scope.currentSegs[i] = animD !== undefined ? (animD as PathSeg[]) : cn.baseSegs;
      } else if (n.type === "ellipse") {
        if (
          (k[K_CX] && wp.has(k[K_CX])) ||
          (k[K_CY] && wp.has(k[K_CY])) ||
          (k[K_RX] && wp.has(k[K_RX])) ||
          (k[K_RY] && wp.has(k[K_RY]))
        ) {
          scope.currentSegs[i] = ellipseToPath(
            numKey(wp, k[K_CX], n.cx ?? 0),
            numKey(wp, k[K_CY], n.cy ?? 0),
            numKey(wp, k[K_RX], n.rx),
            numKey(wp, k[K_RY], n.ry),
          );
        } else {
          scope.currentSegs[i] = cn.baseSegs;
        }
      } else if (n.type === "rect") {
        if (
          (k[K_CX] && wp.has(k[K_CX])) ||
          (k[K_CY] && wp.has(k[K_CY])) ||
          (k[K_W] && wp.has(k[K_W])) ||
          (k[K_H] && wp.has(k[K_H])) ||
          (k[K_RAD] && wp.has(k[K_RAD]))
        ) {
          scope.currentSegs[i] = rectToPath(
            numKey(wp, k[K_CX], n.cx ?? 0),
            numKey(wp, k[K_CY], n.cy ?? 0),
            numKey(wp, k[K_W], n.width),
            numKey(wp, k[K_H], n.height),
            numKey(wp, k[K_RAD], n.radius ?? 0),
          );
        } else {
          scope.currentSegs[i] = cn.baseSegs;
        }
      } else if (n.type === "text") {
        const size = numKey(wp, k[K_SIZE], n.size);
        const cache = scope.textCache[i]!;
        if (cn.textFont && cn.textTemplate) {
          scope.readLivePropsInExpr = true;
          const resolvedText = evalTextTemplate(cn.textTemplate, scope.evalEnv);
          scope.readLivePropsInExpr = false;
          const letterSpacing = numKey(wp, k[K_LS], n.letterSpacing ?? 0);
          if (
            resolvedText !== cache.str ||
            size !== cache.size ||
            letterSpacing !== cache.letterSpacing ||
            cache.segs === undefined
          ) {
            cache.segs = layoutTextToSegs(
              cn.textFont,
              resolvedText,
              {
                size,
                atX: n.at?.[0] ?? 0,
                atY: n.at?.[1] ?? 0,
                align: n.align ?? "left",
                letterSpacing,
                lineHeight: n.lineHeight ?? 1.2,
                maxWidth: n.maxWidth,
              },
              cache,
            );
            cache.str = resolvedText;
            cache.size = size;
            cache.letterSpacing = letterSpacing;
          }
          scope.currentSegs[i] = cache.segs;
        } else {
          cache.fitSize = size;
          scope.currentSegs[i] = [];
        }
      }
    }

    scope.prevFinalProps = new Map(wp);
  };

  // ─────────────────────────── Bones: constraints and skins (SPEC §22) ───────────────────────────

  /**
   * Recompute the matrices of nodes `start … end` from the working values. Constraints read node
   * positions of this step, so they need matrices before the main transform pass, and again for a
   * bone's subtree each time one of them turns it. Origins, opacity and geometry are left to that
   * pass: `wx()` must keep returning the previous step's positions.
   */
  const refreshScopeMatrices = (
    scope: RuntimeScope,
    start: number,
    end: number,
    parentWorldMat: Mat | null,
  ): void => {
    const nodes = scope.compiled.nodes;
    const wp = scope.workingProps;
    for (let i = start; i <= end; i++) {
      const cn = nodes[i];
      const n = cn.node;
      const k = cn.k;
      const local = cn.staticLocalMat ?? nodeLocalMatrix(
        numKey(wp, k[K_X], n.x ?? 0),
        numKey(wp, k[K_Y], n.y ?? 0),
        cn.originX,
        cn.originY,
        numKey(wp, k[K_ROT], n.rotation ?? 0),
        numKey(wp, k[K_SKEWX], n.skewX ?? 0),
        numKey(wp, k[K_SX], n.scaleX ?? 1),
        numKey(wp, k[K_SY], n.scaleY ?? 1),
      );
      scope.scopeMats[i] = cn.parentIndex >= 0 ? mul(scope.scopeMats[cn.parentIndex], local) : local;
      scope.worldMats[i] =
        cn.parentIndex >= 0
          ? mul(scope.worldMats[cn.parentIndex], local)
          : parentWorldMat !== null
            ? mul(parentWorldMat, local)
            : local;
    }
  };

  /** Constraints, in document order, after the bindings (SPEC §22.3, §22.4). */
  const runScopeConstraints = (
    scope: RuntimeScope,
    substeps: number,
    isPositiveStep: boolean,
    parentWorldMat: Mat | null,
  ): void => {
    const states = scope.constraintStates;
    if (states.length === 0) return;
    const nodes = scope.compiled.nodes;
    const wp = scope.workingProps;
    const env = scope.evalEnv;
    refreshScopeMatrices(scope, 0, nodes.length - 1, parentWorldMat);

    const rotationOf = (bi: number): number => numKey(wp, nodes[bi].k[K_ROT], nodes[bi].node.rotation ?? 0);

    for (let ci = 0; ci < states.length; ci++) {
      const rc = states[ci];
      const tpl = rc.tpl;
      scope.readLivePropsInExpr = true;
      let mix = tpl.mixAst ? evalExpr(tpl.mixAst, env) : tpl.mixNum;
      mix = Number.isFinite(mix) ? clamp(mix, 0, 1) : 0;
      rc.lastMix = mix;
      const first = nodes[tpl.bones[0]];

      if (tpl.kind === "ik") {
        // The target, in the scope's coordinates.
        let tx: number, ty: number;
        if (tpl.targetNode >= 0) {
          const t = nodes[tpl.targetNode];
          [tx, ty] = applyPoint(scope.scopeMats[tpl.targetNode], t.originX, t.originY);
        } else {
          tx = evalExpr(tpl.xAst!, env);
          ty = evalExpr(tpl.yAst!, env);
        }
        if (Number.isFinite(tx) && Number.isFinite(ty)) {
          if (tpl.spring) {
            if (!rc.springInitialized) {
              rc.spring[0] = tx; rc.spring[1] = 0; rc.spring[2] = ty; rc.spring[3] = 0;
              rc.springInitialized = true;
            }
            stepArraySpring(tpl.spring, rc.spring, 0, tx, substeps);
            stepArraySpring(tpl.spring, rc.spring, 2, ty, substeps);
            rc.springTarget[0] = tx;
            rc.springTarget[1] = ty;
            tx = rc.spring[0];
            ty = rc.spring[2];
          }
          rc.lastTarget[0] = parentWorldMat ? parentWorldMat[0] * tx + parentWorldMat[2] * ty + parentWorldMat[4] : tx;
          rc.lastTarget[1] = parentWorldMat ? parentWorldMat[1] * tx + parentWorldMat[3] * ty + parentWorldMat[5] : ty;
          const inv = first.parentIndex >= 0 ? invert(scope.scopeMats[first.parentIndex]) : identity();
          if (inv && mix > 0) {
            [tx, ty] = applyPoint(inv, tx, ty);
            const un = first.node;
            const two = tpl.bones.length === 2;
            const second = two ? nodes[tpl.bones[1]] : first;
            const vn = second.node;
            const rU = rotationOf(tpl.bones[0]);
            const rV = two ? rotationOf(tpl.bones[1]) : 0;
            const sol = solveIk({
              fromUx: first.originX, fromUy: first.originY,
              xU: numKey(wp, first.k[K_X], un.x ?? 0), yU: numKey(wp, first.k[K_Y], un.y ?? 0), rU,
              toUx: first.boneTo![0], toUy: first.boneTo![1],
              two,
              fromVx: second.originX, fromVy: second.originY,
              xV: two ? numKey(wp, second.k[K_X], vn.x ?? 0) : 0, yV: two ? numKey(wp, second.k[K_Y], vn.y ?? 0) : 0, rV,
              toVx: second.boneTo![0], toVy: second.boneTo![1],
              tx, ty,
              bend: tpl.bend,
              soften: tpl.soften,
            });
            if (sol && Number.isFinite(sol.u) && Number.isFinite(sol.v)) {
              wp.set(first.k[K_ROT], mixRotation(rU, sol.u, mix));
              if (two) wp.set(second.k[K_ROT], mixRotation(rV, sol.v, mix));
              refreshScopeMatrices(scope, first.index, first.subtreeEnd, parentWorldMat);
            }
          }
        }
      } else if (tpl.kind === "follow") {
        const k = mix * tpl.gain;
        for (let i = 0; i < tpl.bones.length; i++) {
          const b = nodes[tpl.bones[i]];
          const wm = scope.worldMats[b.index];
          const [ox, oy] = applyPoint(wm, b.originX, b.originY);
          const [tipX, tipY] = applyPoint(wm, b.boneTo![0], b.boneTo![1]);
          const o = i * 4;
          if (!rc.springInitialized) {
            rc.spring[o] = tipX; rc.spring[o + 1] = 0; rc.spring[o + 2] = tipY; rc.spring[o + 3] = 0;
          }
          stepArraySpring(tpl.spring, rc.spring, o, tipX, substeps);
          stepArraySpring(tpl.spring, rc.spring, o + 2, tipY, substeps);
          rc.springTarget[i * 2] = tipX;
          rc.springTarget[i * 2 + 1] = tipY;
          if (k === 0) continue;
          // The trailing angle is measured in the space of the bone's parent, where the bone's turn is a pure rotation.
          const pw = b.parentIndex >= 0 ? scope.worldMats[b.parentIndex] : parentWorldMat;
          const inv = pw ? invert(pw) : identity();
          if (!inv) continue;
          const [lox, loy] = applyPoint(inv, ox, oy);
          const [ltx, lty] = applyPoint(inv, tipX, tipY);
          const [lpx, lpy] = applyPoint(inv, rc.spring[o], rc.spring[o + 2]);
          const ang = trailingAngle(ltx - lox, lty - loy, lpx - lox, lpy - loy);
          if (ang !== 0 && Number.isFinite(ang)) {
            wp.set(b.k[K_ROT], rotationOf(b.index) + k * ang);
            refreshScopeMatrices(scope, b.index, b.subtreeEnd, parentWorldMat);
          }
        }
        rc.springInitialized = true;
      } else {
        if (mix !== 0) {
          const n = tpl.bones.length;
          for (let i = 0; i < n; i++) {
            const b = nodes[tpl.bones[i]];
            const w = mix * waveAngle(tpl.amp, i, n, tpl.freq, simTime, tpl.spread, tpl.phase);
            if (Number.isFinite(w)) wp.set(b.k[K_ROT], rotationOf(b.index) + w);
          }
          refreshScopeMatrices(scope, first.index, first.subtreeEnd, parentWorldMat);
        }
      }

      // SPEC §19 rule 8: is what this constraint wrote still changing?
      if (isPositiveStep || !hasAdvanced) {
        let moved = false;
        for (let i = 0; i < tpl.bones.length; i++) {
          const out = rotationOf(tpl.bones[i]);
          if (Math.abs(out - rc.prevOut[i]) > 1e-9 * Math.max(1, Math.abs(out))) moved = true;
          rc.prevOut[i] = out;
        }
        if (isPositiveStep) rc.movedOnLastStep = moved;
      }
    }
    scope.readLivePropsInExpr = false;
  };

  /** Skins, after the transforms of the step are final (SPEC §22.2). */
  const applyScopeSkins = (scope: RuntimeScope): void => {
    const skinStates = scope.skinStates;
    if (skinStates.length === 0) return;
    const nodes = scope.compiled.nodes;
    const wp = scope.workingProps;
    for (let si = 0; si < skinStates.length; si++) {
      const rs = skinStates[si];
      const sk = rs.tpl;
      const idx = sk.nodeIndex;
      const cur = scope.currentSegs[idx];
      const inv = invert(scope.scopeMats[idx]);
      if (!inv) {
        // The path's own matrix cannot be inverted: it is drawn undeformed.
        rs.out = null;
        continue;
      }
      const m = sk.anchorIndex >= 0 ? mul(inv, scope.scopeMats[sk.anchorIndex]) : inv;
      const pose = rs.pose;
      for (let k = 0; k < sk.boneIndices.length; k++) {
        const b = nodes[sk.boneIndices[k]];
        const bn = b.node;
        const o = k * 5;
        pose[o] = b.originX;
        pose[o + 1] = b.originY;
        pose[o + 2] = numKey(wp, b.k[K_ROT], bn.rotation ?? 0);
        pose[o + 3] = numKey(wp, b.k[K_X], bn.x ?? 0);
        pose[o + 4] = numKey(wp, b.k[K_Y], bn.y ?? 0);
      }
      // A rig at rest costs nothing: same bones, same matrix, same `d` as last time means the same points.
      if (rs.out !== null && rs.lastD === cur && rs.lastM !== null) {
        let same = true;
        for (let j = 0; j < 6 && same; j++) if (m[j] !== rs.lastM[j]) same = false;
        for (let j = 0; j < pose.length && same; j++) if (pose[j] !== rs.lastPose[j]) same = false;
        if (same) {
          scope.currentSegs[idx] = rs.out;
          continue;
        }
      }
      const n = sk.bindQ.length;
      if (skinScratch.length < n * 2) skinScratch = new Float64Array(n * 2);
      const outPts = skinScratch.subarray(0, n);
      let q = sk.bindQ;
      if (cur !== nodes[idx].baseSegs) {
        // A morphing `d`: the same split, then into the space of the root's parent.
        if (!arePathsMorphCompatible(cur, nodes[idx].baseSegs)) {
          rs.out = null;
          continue;
        }
        q = flattenPoints(subdivide(cur, sk.counts), skinScratch.subarray(n, n * 2));
        const t = sk.toAnchor;
        for (let pi = 0; pi < q.length; pi += 2) {
          const x = q[pi], y = q[pi + 1];
          q[pi] = t[0] * x + t[2] * y + t[4];
          q[pi + 1] = t[1] * x + t[3] * y + t[5];
        }
      }
      deformPoints(outPts, q, sk.shares, pose, m);
      rs.out = segsFromPoints(sk.template, outPts);
      rs.lastD = cur;
      rs.lastM = m;
      rs.lastPose.set(pose);
      scope.currentSegs[idx] = rs.out;
    }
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

    const setMapped = (name: string, val: number | boolean | string): void => {
      if (child.inputValues.get(name) !== val) {
        child.inputValues.set(name, val);
        if (mode === "advance") child.stepDirty |= D_MAP;
      }
      child.stepInputValues.set(name, val);
    };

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
          if (!(parent.triggerPrevCond.get(key) ?? false) && cond) {
            child.currentTriggers.add(m.inputName);
            child.stepDirty |= D_TRIG;
          }
          parent.triggerPrevCond.set(key, cond);
        }
        continue;
      }

      if (m.inputType === "string" && m.kind === "template") {
        setMapped(
          m.inputName,
          sanitizeStringInput(
            evalTextTemplate(m.parts, parent.evalEnv),
            def.type === "string" ? (def.maxLength ?? DEFAULT_STRING_MAX_LENGTH) : DEFAULT_STRING_MAX_LENGTH,
          ),
        );
        continue;
      }

      if (m.inputType === "bool") {
        setMapped(m.inputName, m.kind === "const" ? Boolean(m.val) : evalExpr(m.ast, parent.evalEnv) !== 0);
        continue;
      }

      if (m.inputType === "number") {
        let n = m.kind === "const" ? Number(m.val) : evalExpr(m.ast, parent.evalEnv);
        if (!Number.isFinite(n)) n = 0;
        if (def.type === "number") {
          if (def.min !== undefined && n < def.min) n = def.min;
          if (def.max !== undefined && n > def.max) n = def.max;
        }
        setMapped(m.inputName, n);
        const sm = child.smoothedInputs.find((s) => s.name === m.inputName);
        if (sm) {
          if (mode === "construct") { sm.s = n; sm.v = 0; }
          else if (mode === "advance") {
            for (let s = 0; s < substeps; s++) stepSmoothState(sm, n, sm.smooth, FIXED_H);
          }
          child.stepInputValues.set(m.inputName, sm.s);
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

        if (n.type === "group" || n.type === "bone") {
          for (let i = 0; i < cn.childIndices.length; i++) {
            emitNode(cn.childIndices[i]);
          }
        } else if (n.type === "instance") {
          const child = scope.childByLocalNodeIdx.get(idx);
          if (child) {
            emitScopeNodes(child);
          }
        } else if (n.type === "path" || n.type === "ellipse" || n.type === "rect" || n.type === "text") {
          const wp = scope.workingProps;
          const k = cn.k;
          let fill: ResolvedPaint | undefined = cn.staticFill;
          if (!cn.hasGradientFill) {
            if (k[K_FILL]) {
              const animFill = wp.get(k[K_FILL]);
              if (animFill !== undefined) fill = { type: "solid", color: animFill as RGBA };
            }
          } else if (cn.gk && fill && fill.type !== "solid") {
            const gk = cn.gk;
            const sk = cn.sk!;
            let dirty = false;
            for (let gi = 0; gi < gk.length; gi++) {
              if (gk[gi] && wp.has(gk[gi])) { dirty = true; break; }
            }
            if (!dirty) {
              for (let si = 0; si < sk.length; si++) {
                if ((sk[si][0] && wp.has(sk[si][0])) || (sk[si][1] && wp.has(sk[si][1]))) {
                  dirty = true;
                  break;
                }
              }
            }
            if (dirty) {
              const stops = fill.stops.map((st, si) => ({
                offset: numKey(wp, sk[si][0], st.offset),
                color: (sk[si][1] ? (wp.get(sk[si][1]) as RGBA | undefined) : undefined) ?? st.color,
              }));
              fill = fill.type === "linear"
                ? {
                    type: "linear",
                    x1: numKey(wp, gk[0], fill.x1),
                    y1: numKey(wp, gk[1], fill.y1),
                    x2: numKey(wp, gk[2], fill.x2),
                    y2: numKey(wp, gk[3], fill.y2),
                    stops,
                  }
                : {
                    type: "radial",
                    cx: numKey(wp, gk[0], fill.cx),
                    cy: numKey(wp, gk[1], fill.cy),
                    r: numKey(wp, gk[2], fill.r),
                    fx: numKey(wp, gk[3], fill.fx),
                    fy: numKey(wp, gk[4], fill.fy),
                    stops,
                  };
            }
          }

          let stroke: ResolvedStroke | undefined = cn.staticStroke;
          const animStrokeColor = k[K_SCOL] ? (wp.get(k[K_SCOL]) as RGBA | undefined) : undefined;
          const animStrokeWidth = k[K_SW] ? (wp.get(k[K_SW]) as number | undefined) : undefined;
          const animDashOffset = k[K_DOFF] ? (wp.get(k[K_DOFF]) as number | undefined) : undefined;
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
            const trimStart = numKey(wp, k[K_TS], n.stroke?.trimStart ?? 0);
            const trimEnd = numKey(wp, k[K_TE], n.stroke?.trimEnd ?? 1);
            const trimOffset = numKey(wp, k[K_TO], n.stroke?.trimOffset ?? 0);
            const trimmed = trimPathSegs(segs, trimStart, trimEnd, trimOffset);
            if (trimmed.kind === "empty") {
              stroke = undefined;
            } else if (trimmed.kind === "trimmed") {
              strokeSegs = trimmed.segs;
            }
          }

          if (fill !== undefined || stroke !== undefined) {
            const fullId = prefix ? `${prefix}${cn.id}` : cn.id;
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
              worldBounds: undefined,
              flattened: null,
              activeClips: clipStack.length > 0 ? [...clipStack] : EMPTY_CLIPS,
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
    // Nothing has been evaluated yet, so the working values are empty and every node is at rest.
    refreshScopeMatrices(scope, 0, nodes.length - 1, parentWorldMat);
    for (let i = 0; i < nodes.length; i++) {
      const cn = nodes[i];
      const [sxPos, syPos] = applyPoint(scope.scopeMats[i], cn.originX, cn.originY);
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
      runScopeConstraints(scope, 0, false, parentWorldMat);
      updateScopeTransformsAndGeometry(scope, parentWorldMat, parentOpacity, parentVisible);
      applyScopeSkins(scope);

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

  /** Returns true if scope is awake; when `reasons` is provided, appends all reasons instead of short-circuiting. */
  const scanScopeAwake = (scope: RuntimeScope, reasons: string[] | null): boolean => {
    const pfx = reasons && scope.path !== "" ? `${scope.path}: ` : "";
    const add = (msg: string): boolean => {
      if (!reasons) return true;
      reasons.push(`${pfx}${msg}`);
      return false;
    };

    if (!scope.lastStepQuiet) {
      if (!reasons) return true;
      if (hasAdvanced && scope.lastStepQuietReason) reasons.push(`${pfx}${scope.lastStepQuietReason}`);
    }
    if (scope.nextChildEvents.length > 0 && add("child event pending")) return true;

    const lvx = scope.evalEnv.pointerVx;
    const lvy = scope.evalEnv.pointerVy;
    const lspd = scope.evalEnv.pointerSpeed;

    // Conditions 2, 3, 4 & transition clock readers (7)
    for (let li = 0; li < scope.layers.length; li++) {
      const layer = scope.layers[li];
      const lName = layer.tpl.name;
      if (layer.transition !== null && add(`layer ${lName}: transition ${layer.transition.from} -> ${layer.transition.to}`)) {
        return true;
      }

      const st = layer.tpl.states.get(layer.currentState)!;
      const checkClip = (c: CompiledClip): boolean => {
        if (c.loop !== "once") {
          if (add(`layer ${lName}: state ${st.name} looping clip`)) return true;
        } else if (layer.stateTime < c.duration) {
          if (add(`layer ${lName}: state ${st.name} clip playing`)) return true;
        }
        if (c.osc.size > 0 && add(`layer ${lName}: state ${st.name} clip osc`)) return true;
        return false;
      };
      if (st.clip) {
        if (checkClip(st.clip)) return true;
      } else if (st.blend) {
        for (let bi = 0; bi < st.blend.clips.length; bi++) {
          if (checkClip(st.blend.clips[bi].clip)) return true;
        }
      }

      for (let ti = 0; ti < layer.tpl.transitions.length; ti++) {
        const tr = layer.tpl.transitions[ti];
        if (tr.afterSpec === undefined && tr.clockMask === 0) continue;
        const fromMatches = tr.fromAll
          ? tr.to !== layer.currentState
          : tr.fromSet.has(layer.currentState);
        if (!fromMatches) continue;
        if (tr.afterSpec !== undefined && layer.afterDelays[ti] > layer.stateTime) {
          if (add(`layer ${lName}: timed transition to ${tr.to}`)) return true;
        }
        if (tr.clockMask !== 0) {
          const blocker = clockMaskBlocker(tr.clockMask, lvx, lvy, lspd);
          if (blocker !== null && add(`layer ${lName}: transition to ${tr.to} reads ${blocker}`)) return true;
        }
      }
    }

    // Condition 5: springs at rest
    for (let i = 0; i < scope.smoothedInputs.length; i++) {
      const sm = scope.smoothedInputs[i];
      const target = (scope.inputValues.get(sm.name) as number | undefined) ?? sm.s;
      if (!isSpringAtRest(sm.s, target, sm.v) && add(`smoothed input ${sm.name}`)) return true;
    }
    for (let i = 0; i < scope.springBindings.length; i++) {
      const b = scope.springBindings[i];
      if ((!b.springInitialized || !isSpringAtRest(b.s, b.lastTarget, b.v)) && add(`spring ${b.tpl.raw.target}`)) {
        return true;
      }
    }

    // Constraints (SPEC §22.4): their springs (5), their clock readers (7), what they still move (8)
    for (let i = 0; i < scope.constraintStates.length; i++) {
      const rc = scope.constraintStates[i];
      const tpl = rc.tpl;
      const sp = tpl.kind === "ik" ? tpl.spring : tpl.kind === "follow" ? tpl.spring : undefined;
      if (sp) {
        let atRest = rc.springInitialized;
        for (let j = 0; atRest && j < rc.springTarget.length; j++) {
          if (!isSpringAtRest(rc.spring[j * 2], rc.springTarget[j], rc.spring[j * 2 + 1])) atRest = false;
        }
        if (!atRest && add(tpl.kind === "ik" ? `${tpl.label}: target spring` : `${tpl.label}: spring`)) return true;
      }
      if (tpl.kind === "wave" && rc.lastMix !== 0 && tpl.freq !== 0 && add(tpl.label)) return true;
      const blocker = clockMaskBlocker(tpl.clockMask, lvx, lvy, lspd);
      if (blocker !== null && add(`${tpl.label} reads ${blocker}`)) return true;
      if (rc.movedOnLastStep && add(`${tpl.label}: still moving`)) return true;
    }

    // Condition 6: emitters
    for (let i = 0; i < scope.emitters.length; i++) {
      const em = scope.emitters[i];
      if (em.currentRate > 0) {
        if (add(`emitter ${em.node.id} emitting`)) return true;
      } else if (em.particles.length > 0) {
        if (add(`emitter ${em.node.id} particles`)) return true;
      }
    }

    // Condition 7: static clock & pointer velocity readers
    if (clockMaskBlocker(scope.compiled.staticClockMask, lvx, lvy, lspd) !== null) {
      if (!reasons) return true;
      for (let i = 0; i < scope.bindings.length; i++) {
        const b = scope.bindings[i];
        const blocker = clockMaskBlocker(b.tpl.clockMask, lvx, lvy, lspd);
        if (blocker !== null) add(`binding ${b.tpl.raw.target} reads ${blocker}`);
      }
      for (let i = 0; i < scope.compiled.clockTextNodeIndices.length; i++) {
        const cn = scope.compiled.nodes[scope.compiled.clockTextNodeIndices[i]];
        const blocker = clockMaskBlocker(cn.textClockMask, lvx, lvy, lspd);
        if (blocker !== null) add(`text ${cn.id} reads ${blocker}`);
      }
      for (let i = 0; i < scope.compiled.clockInstanceNodeIndices.length; i++) {
        const cn = scope.compiled.nodes[scope.compiled.clockInstanceNodeIndices[i]];
        if (!cn.inputMappings) continue;
        for (const m of cn.inputMappings) {
          if (m.clockMask === 0) continue;
          const blocker = clockMaskBlocker(m.clockMask, lvx, lvy, lspd);
          if (blocker !== null) add(`instance ${cn.id}.${m.inputName} reads ${blocker}`);
        }
      }
    }

    // Condition 8: bindings still moving
    for (let i = 0; i < scope.bindings.length; i++) {
      if (scope.bindings[i].movedOnLastStep && add(`binding ${scope.bindings[i].tpl.raw.target} moving`)) {
        return true;
      }
    }

    return false;
  };

  const computeAllSettled = (): boolean => {
    if (!hasAdvanced || hostDirty) return false;
    for (let i = 0; i < allScopes.length; i++) {
      if (scanScopeAwake(allScopes[i], null)) return false;
    }
    return true;
  };

  const computeAwakeReasons = (): string[] => {
    if (isSettled) return [];
    const reasons: string[] = [];
    if (!hasAdvanced) reasons.push("before first advance");
    if (hostDirty) reasons.push("host state change pending");
    for (let i = 0; i < allScopes.length; i++) {
      scanScopeAwake(allScopes[i], reasons);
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
          scope.stepDirty |= D_ACT;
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

        scope.stepDirty |= D_STATE;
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
          if (inAdvance) scope.stepDirty |= D_EV;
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

    // Phase (2c′): Constraints place bones (SPEC §22.3)
    runScopeConstraints(scope, substeps, true, parentWorldMat);

    // Phase (2d): Compute transforms, origins, and geometry for this scope
    updateScopeTransformsAndGeometry(scope, parentWorldMat, parentOpacity, parentVisible);

    // Phase (2d′): Bones move the points of skinned paths (SPEC §22.2)
    applyScopeSkins(scope);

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
    for (let i = 0; i < allScopes.length; i++) allScopes[i].stepDirty = 0;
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
        if (s.currentTriggers.size > 0) s.stepDirty |= D_TRIG;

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
      let reason: string | null = i === 0 && stepHostDirty ? "host state change" : null;
      if (!reason && s.stepDirty) {
        for (let b = 0; b < 6; b++) {
          if (s.stepDirty & (1 << b)) { reason = DIRTY_REASONS[b]; break; }
        }
      }
      s.lastStepQuiet = reason === null;
      s.lastStepQuietReason = reason;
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
        cn.hasGradientFill || cn.staticFill !== undefined || (cn.k[K_FILL] !== "" && scope.workingProps.has(cn.k[K_FILL]));
      const animStrokeWidth = cn.k[K_SW] ? (scope.workingProps.get(cn.k[K_SW]) as number | undefined) : undefined;
      const strokeWidth = animStrokeWidth ?? cn.staticStroke?.width ?? 0;
      if (!hasFill && strokeWidth > 0) {
        return expandBounds(b, strokeWidth * matrixMaxScale(scope.worldMats[idx]) * 0.5);
      }
      return b;
    }
    if (n.type === "group" || n.type === "bone") {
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

  const recordPointer = (kind: "move" | "down" | "up", x: number, y: number): void => {
    if (!pointerHasMoved) {
      prevStepPointerX = x;
      prevStepPointerY = y;
    }
    pointerHasMoved = true;
    pointerX = x;
    pointerY = y;
    pointerPresent = true;
    pointerInside = isInArtboard(x, y);
    if (kind !== "move") pointerDown = kind === "down";
    pointerIdle = 0;
    pointerMovedSinceStep = true;
    pointerQueue.push({ kind, x, y });
    markHostDirty();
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
    awake: computeAwakeReasons,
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
    pointerMove: (x: number, y: number) => recordPointer("move", x, y),
    pointerDown: (x: number, y: number) => recordPointer("down", x, y),
    pointerUp: (x: number, y: number) => recordPointer("up", x, y),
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
      return l ? formatLayerStatus(l) : undefined;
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
    displayList: () => cachedDisplayList,
    value(path: PropPath): Value | undefined {
      const resolved = resolveScopeAndNode(path);
      if (!resolved) return undefined;
      const { scope, nodeId: localPropPath } = resolved;
      const parsed = parsePropPath(localPropPath);
      if (!parsed) return undefined;
      const node = scope.compiled.nodeById.get(parsed.nodeId);
      if (!node) return undefined;
      if (node.type === "bone" && (parsed.prop === "tipX" || parsed.prop === "tipY")) {
        const idx = scope.compiled.nodeIndexById.get(parsed.nodeId);
        if (idx === undefined) return undefined;
        const tip = applyPoint(scope.worldMats[idx], node.to[0], node.to[1]);
        return parsed.prop === "tipX" ? tip[0] : tip[1];
      }
      if (node.type === "text" && (parsed.prop === "text" || parsed.prop === "fitSize")) {
        const idx = scope.compiled.nodeIndexById.get(parsed.nodeId);
        const cache = idx !== undefined ? scope.textCache[idx] : undefined;
        return parsed.prop === "text" ? (cache?.str ?? node.text) : (cache?.fitSize ?? node.size);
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
          const r = resolveColor(rest as string, palette);
          return Array.isArray(r) ? formatColor(r) : rest;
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
