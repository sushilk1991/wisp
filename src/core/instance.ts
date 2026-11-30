import type {
  Action,
  Binding,
  Bounds,
  DisplayList,
  DrawOp,
  EmitterNode,
  GroupNode,
  InputDef,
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
import { MAX_EMITTER_MAX } from "./limits.ts";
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
import { evalExpr, parseExpr, type ExprEvalEnv, type ExprNode } from "./expr.ts";
import { applyPoint, identity, mul, nodeLocalMatrix } from "./mat.ts";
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

// ─────────────────────────── Internal Runtime Types ───────────────────────────

interface CompiledNode {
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
  textFont?: ParsedFont | null;
  textTemplate?: TemplatePart[];
  lastTextStr?: string;
  lastTextSize?: number;
  lastTextLetterSpacing?: number;
}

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

interface CompiledTransition {
  raw: Transition;
  fromAll: boolean;
  fromSet: Set<string>;
  to: string;
  whenAst: ExprNode | null;
  afterSpec?: number | [number, number];
  onDone: boolean;
  duration: number;
  easeFn: EaseFn;
}

interface CompiledAction {
  raw: Action;
  setExprs?: Map<string, { kind: "literal"; val: number | boolean } | { kind: "expr"; ast: ExprNode }>;
}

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
  name: string;
  mode: "override" | "add";
  rng: SeededRng;
  states: Map<string, CompiledState>;
  transitions: CompiledTransition[];
  currentState: string;
  stateTime: number;
  prevStateTime: number;
  afterDelays: number[];
  transition: ActiveTransition | null;
}

interface CompiledListener {
  index: number;
  on: PointerEventName;
  targetNodeIndex: number; // -1 = whole artboard
  targetDepth: number; // tree depth of target node, or -1 for artboard
  pass: boolean;
  whenAst: ExprNode | null;
  actions: CompiledAction[];
}

interface CompiledBinding {
  raw: Binding;
  targetPaths: string[]; // 1 normally, 2 for ".scale" alias
  exprAst: ExprNode;
  weightAst: ExprNode | null;
  mode: "set" | "add" | "mul";
  output: "value" | "lag";
  gain: number;
  clamp?: [number, number];
  spring?:
    | { kind: "smooth"; smooth: number }
    | { kind: "phys"; stiffness: number; damping: number; mass: number };
  springInitialized: boolean;
  s: number;
  v: number;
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

type QueuedPointerEvent =
  | { kind: "move" | "down" | "up"; x: number; y: number }
  | { kind: "leave" | "cancel" };

interface HitGeometryEntry {
  nodeIndex: number;
  id: string;
  segs: PathSeg[];
  worldMat: Mat;
  fillRule: "nonzero" | "evenodd";
  hasFill: boolean;
  hasStroke: boolean;
  strokeWidth: number;
  worldBounds: Bounds | null;
  flattened: FlattenedSubpath[] | null;
  activeClipIndices: number[];
}

// ─────────────────────────── Helpers ───────────────────────────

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

function compileActions(actions: Action[] | undefined): CompiledAction[] {
  if (!actions || actions.length === 0) return [];
  return actions.map((raw): CompiledAction => {
    if ("set" in raw) {
      const setExprs = new Map<
        string,
        { kind: "literal"; val: number | boolean } | { kind: "expr"; ast: ExprNode }
      >();
      for (const [k, v] of Object.entries(raw.set)) {
        if (typeof v === "string") {
          const ast = compileExprOrNull(v);
          if (ast) setExprs.set(k, { kind: "expr", ast });
        } else {
          setExprs.set(k, { kind: "literal", val: v });
        }
      }
      return { raw, setExprs };
    }
    return { raw };
  });
}

function drawRange(rng: SeededRng, spec: number | [number, number] | undefined, fallback = 0): number {
  if (spec === undefined) return fallback;
  if (typeof spec === "number") return spec;
  return spec[0] === spec[1] ? spec[0] : rng.range(spec[0], spec[1]);
}

// ─────────────────────────── WispInstance Implementation ───────────────────────────

export function createInstance(doc: WispDoc, opts?: InstanceOptions): WispInstance {
  const seed = opts?.seed ?? 1;
  const randRng = new SeededRng(deriveStreamSeed(seed, "rand"));
  const palette = doc.palette;

  let background: RGBA | null = null;
  if (doc.artboard.background) {
    const r = parseColor(doc.artboard.background, palette);
    background = r.ok ? r.color : null;
  }

  // 0. Parse embedded TrueType fonts (cached globally by base64 string)
  const compiledFonts = new Map<string, ParsedFont>();
  if (doc.fonts) {
    for (const [fName, fDef] of Object.entries(doc.fonts)) {
      const res = parseTrueTypeBase64(fDef.data);
      if (res.ok) compiledFonts.set(fName, res.font);
    }
  }

  // 1. Index nodes in document order
  const compiledNodes: CompiledNode[] = [];
  const nodeIndexById = new Map<string, number>();
  const nodeById = new Map<string, Node>();
  const emitterByNodeIdx = new Map<number, RuntimeEmitter>();
  const emitters: RuntimeEmitter[] = [];

  const registerNodes = (nodes: Node[], parentIndex: number): void => {
    for (const node of nodes) {
      const idx = compiledNodes.length;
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

      if (node.type === "path" || node.type === "ellipse" || node.type === "rect" || node.type === "text") {
        if (node.type === "text") {
          textFont = compiledFonts.get(node.font) ?? null;
          const tp = parseTextTemplate(node.text);
          textTemplate = tp.ok ? tp.parts : [{ kind: "literal", text: node.text }];
          baseSegs = [];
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
      }

      const defaultOriginX = node.type === "text" ? (node.at?.[0] ?? 0) : 0;
      const defaultOriginY = node.type === "text" ? (node.at?.[1] ?? 0) : 0;

      const cn: CompiledNode = {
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
        textFont,
        textTemplate,
      };
      compiledNodes.push(cn);
      if (parentIndex >= 0) {
        compiledNodes[parentIndex].childIndices.push(idx);
      }
      if (node.type === "group") {
        registerNodes((node as GroupNode).children, idx);
      } else if (node.type === "emitter") {
        const resolvedColors: ResolvedPaint[] = [];
        if (node.colors && node.colors.length > 0) {
          for (const c of node.colors) {
            const parsed = parseColor(c, palette);
            if (parsed.ok) resolvedColors.push({ type: "solid", color: parsed.color });
          }
        }
        const em: RuntimeEmitter = {
          nodeIndex: idx,
          node,
          rng: new SeededRng(deriveStreamSeed(seed, `emitter:${node.id}`)),
          spawnAccum: 0,
          nextParticleSeq: 0,
          particles: [],
          currentRate: node.rate ?? 0,
          resolvedColors,
        };
        emitters.push(em);
        emitterByNodeIdx.set(idx, em);
      }
    }
  };
  registerNodes(doc.nodes, -1);

  for (const cn of compiledNodes) {
    if (cn.node.clip !== undefined) {
      cn.clipNodeIndex = nodeIndexById.get(cn.node.clip) ?? -1;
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

  // Subtree end index (Euler-tour DFS interval [i, subtreeEnd[i]]) and tree depth per node (SPEC §5.3 & §17)
  const subtreeEnd = new Int32Array(compiledNodes.length);
  const nodeDepth = new Int32Array(compiledNodes.length);
  for (let i = 0; i < compiledNodes.length; i++) {
    const p = compiledNodes[i].parentIndex;
    nodeDepth[i] = p >= 0 ? nodeDepth[p] + 1 : 0;
  }
  for (let i = compiledNodes.length - 1; i >= 0; i--) {
    let end = i;
    for (const ch of compiledNodes[i].childIndices) {
      if (subtreeEnd[ch] > end) end = subtreeEnd[ch];
    }
    subtreeEnd[i] = end;
  }

  // 2. Compile poses & clips
  const compiledPoses = compilePoses(doc, nodeById);
  const compiledClips = compileClips(doc, nodeById, compiledPoses);

  // 3. Rest property values cache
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
      restValues.set(propPath, compiledNodes[idx].baseSegs);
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
  if (doc.bindings) {
    for (const b of doc.bindings) {
      for (const tp of expandScaleAlias(b.target)) registerProp(tp);
    }
  }

  // 4. Inputs (double-buffered for action visibility per SPEC §5.1) & double-buffered triggers
  const inputDefs = new Map<string, InputDef>();
  const inputValues = new Map<string, number | boolean>(); // live external/next values (targets for smoothed inputs)
  let stepInputValues = new Map<string, number | boolean>(); // snapshot read during current step
  const smoothedInputs: { name: string; smooth: number; s: number; v: number }[] = [];
  const nextTriggers = new Set<string>();
  const currentTriggers = new Set<string>();

  if (doc.machine?.inputs) {
    for (const [name, def] of Object.entries(doc.machine.inputs)) {
      inputDefs.set(name, def);
      if (def.type === "bool") {
        inputValues.set(name, def.default ?? false);
      } else if (def.type === "number") {
        let v = def.default ?? 0;
        if (def.min !== undefined && v < def.min) v = def.min;
        if (def.max !== undefined && v > def.max) v = def.max;
        inputValues.set(name, v);
        if (def.smooth !== undefined && def.smooth > 0) {
          smoothedInputs.push({ name, smooth: def.smooth, s: v, v: 0 });
        }
      }
    }
  }
  const syncStepInputValues = (): void => {
    stepInputValues = new Map(inputValues);
    for (let i = 0; i < smoothedInputs.length; i++) {
      const sm = smoothedInputs[i];
      stepInputValues.set(sm.name, sm.s);
    }
  };
  syncStepInputValues();

  // 5. Compile layers (each with its own independent PRNG stream per SPEC §1.4)
  const layers: RuntimeLayer[] = [];
  const layerByName = new Map<string, RuntimeLayer>();

  const rollAfterDelays = (layerRng: SeededRng, transitions: CompiledTransition[]): number[] =>
    transitions.map((tr) =>
      tr.afterSpec === undefined ? Infinity : drawRange(layerRng, tr.afterSpec, 0),
    );

  if (doc.machine?.layers) {
    for (const layerDef of doc.machine.layers) {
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
          onEnter: compileActions(sDef.onEnter),
          onExit: compileActions(sDef.onExit),
        });
      }

      const transitions: CompiledTransition[] = (layerDef.transitions ?? []).map((tr) => {
        const fromList = Array.isArray(tr.from) ? tr.from : [tr.from];
        const fromAll = fromList.includes("*");
        return {
          raw: tr,
          fromAll,
          fromSet: new Set(fromList),
          to: tr.to,
          whenAst: compileExprOrNull(tr.when),
          afterSpec: tr.after,
          onDone: tr.onDone === true,
          duration: tr.duration ?? 0.2,
          easeFn: resolveEase(tr.ease),
        };
      });

      const layerRng = new SeededRng(deriveStreamSeed(seed, `layer:${layerDef.name}`));
      const rtLayer: RuntimeLayer = {
        name: layerDef.name,
        mode: layerDef.mode ?? "override",
        rng: layerRng,
        states,
        transitions,
        currentState: layerDef.initial,
        stateTime: 0,
        prevStateTime: 0,
        afterDelays: rollAfterDelays(layerRng, transitions),
        transition: null,
      };
      layers.push(rtLayer);
      layerByName.set(rtLayer.name, rtLayer);
    }
  }

  // 6. Compile listeners (ranked dynamically at each hit point per SPEC §5.3)
  const listeners: CompiledListener[] = (doc.machine?.listeners ?? []).map(
    (ls, index): CompiledListener => {
      const targetNodeIndex = ls.target ? (nodeIndexById.get(ls.target) ?? -1) : -1;
      return {
        index,
        on: ls.on,
        targetNodeIndex,
        targetDepth: targetNodeIndex >= 0 ? nodeDepth[targetNodeIndex] : -1,
        pass: ls.pass === true,
        whenAst: compileExprOrNull(ls.when),
        actions: compileActions(ls.do),
      };
    },
  );

  // Distinct listener targets
  const listenerTargets: number[] = [];
  const seenTargets = new Set<number>();
  for (const ls of listeners) {
    if (!seenTargets.has(ls.targetNodeIndex)) {
      seenTargets.add(ls.targetNodeIndex);
      listenerTargets.push(ls.targetNodeIndex);
    }
  }
  // Map target nodeIndex -> last front-most hit shape index while hovered (omitted when not hovered)
  const targetHoveredHitShape = new Map<number, number>();
  const targetPressed = new Map<number, boolean>();
  for (const t of listenerTargets) {
    targetPressed.set(t, false);
  }

  // 7. Compile bindings
  const bindings: CompiledBinding[] = [];
  if (doc.bindings) {
    for (const b of doc.bindings) {
      const exprAst = compileExprOrNull(b.expr);
      if (!exprAst) continue;
      let spring: CompiledBinding["spring"];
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
        weightAst: compileExprOrNull(b.weight),
        mode: b.mode ?? "add",
        output: b.output ?? "value",
        gain: b.gain ?? 1,
        clamp: b.clamp,
        spring,
        springInitialized: false,
        s: 0,
        v: 0,
      });
    }
  }

  // 8. Mutable simulation state
  let simTime = 0;
  let lastDt = 0;
  let substepAccum = 0;

  // Pointer state (SPEC §6)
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

  // Event subscribers
  type ListenerCb = (e: WispEvent) => void;
  const eventSubscribers: Record<WispEvent["type"] | "*", Set<ListenerCb>> = {
    event: new Set(),
    statechange: new Set(),
    input: new Set(),
    "*": new Set(),
  };

  const emitEvent = (ev: WispEvent): void => {
    for (const cb of eventSubscribers[ev.type]) cb(ev);
    for (const cb of eventSubscribers["*"]) cb(ev);
  };

  // Current step working properties & previous step final properties (for prop() in when/speed/weight)
  const workingProps = new Map<string, InternalValue>();
  let prevFinalProps = new Map<string, InternalValue>();

  // Per-node computed frame state
  const nodeCount = compiledNodes.length;
  const worldMats: Mat[] = new Array(nodeCount);
  const worldOriginsX = new Float64Array(nodeCount);
  const worldOriginsY = new Float64Array(nodeCount);
  const worldOpacities = new Float64Array(nodeCount);
  const worldVisible = new Uint8Array(nodeCount);
  const currentSegs: PathSeg[][] = new Array(nodeCount);
  for (let i = 0; i < nodeCount; i++) {
    worldMats[i] = identity();
    currentSegs[i] = compiledNodes[i].baseSegs;
  }

  let hitGeom: HitGeometryEntry[] = [];
  let cachedDisplayList: DisplayList = {
    width: doc.artboard.width,
    height: doc.artboard.height,
    background,
    ops: [],
  };

  // Trigger consumption tracking during transition `when` evaluations
  let activeLayerConsumedTriggers: Set<string> | null = null;
  let activeWhenReadTriggers: Set<string> | null = null;
  let readLivePropsInExpr = false;

  const readNumericProp = (propPath: string, live: boolean): number => {
    const parsed = parsePropPath(propPath);
    if (!parsed) return 0;
    const concrete = parsed.prop === "scale" ? `${parsed.nodeId}.scaleX` : propPath;
    const map = live ? workingProps : prevFinalProps;
    const v = map.get(concrete);
    if (typeof v === "number") return v;
    const rest = restValues.get(concrete);
    if (typeof rest === "number") return rest;
    const node = nodeById.get(parsed.nodeId);
    if (!node) return 0;
    const raw = getRestPropValue(node, parsed.prop === "scale" ? "scaleX" : parsed.prop);
    return typeof raw === "number" ? raw : 0;
  };

  const evalEnv: ExprEvalEnv = {
    time: 0,
    dt: 0,
    pointerX,
    pointerY,
    pointerPresent,
    pointerInside,
    pointerDown,
    pointerVx,
    pointerVy,
    pointerSpeed,
    pointerIdle,
    stateTime: 0,
    stateLoops: 0,
    stateDone: false,
    getInput(name: string): number {
      const def = inputDefs.get(name);
      if (!def) return 0;
      if (def.type === "trigger") {
        const isSet =
          currentTriggers.has(name) &&
          !(activeLayerConsumedTriggers && activeLayerConsumedTriggers.has(name));
        if (isSet && activeWhenReadTriggers) activeWhenReadTriggers.add(name);
        return isSet ? 1 : 0;
      }
      const v = stepInputValues.get(name);
      if (typeof v === "boolean") return v ? 1 : 0;
      return typeof v === "number" ? v : 0;
    },
    isState(layerName: string, stateName: string): number {
      const l = layerByName.get(layerName);
      return l && l.currentState === stateName ? 1 : 0;
    },
    mixState(layerName: string, stateName: string): number {
      const l = layerByName.get(layerName);
      if (!l) return 0;
      if (!l.transition) return l.currentState === stateName ? 1 : 0;
      const { to, elapsed, duration, easeFn, weightSnapshot } = l.transition;
      const w = duration <= 0 ? 1 : easeFn(clamp(elapsed / duration, 0, 1));
      const fromW = weightSnapshot.get(stateName) ?? 0;
      return (1 - w) * fromW + (stateName === to ? w : 0);
    },
    wx(nodeId: string): number {
      const idx = nodeIndexById.get(nodeId);
      return idx !== undefined ? worldOriginsX[idx] : 0;
    },
    wy(nodeId: string): number {
      const idx = nodeIndexById.get(nodeId);
      return idx !== undefined ? worldOriginsY[idx] : 0;
    },
    prop(propPath: string): number {
      return readNumericProp(propPath, readLivePropsInExpr);
    },
    rand(): number {
      return randRng.next();
    },
    noiseSeed: seed,
  };

  const syncEvalEnv = (): void => {
    evalEnv.time = simTime;
    evalEnv.dt = lastDt;
    evalEnv.pointerX = pointerX;
    evalEnv.pointerY = pointerY;
    evalEnv.pointerPresent = pointerPresent;
    evalEnv.pointerInside = pointerInside;
    evalEnv.pointerDown = pointerDown;
    evalEnv.pointerVx = pointerVx;
    evalEnv.pointerVy = pointerVy;
    evalEnv.pointerSpeed = pointerSpeed;
    evalEnv.pointerIdle = pointerIdle;
  };

  // ─────────────────────────── Action Execution ───────────────────────────

  const applyInputSet = (name: string, rawVal: number | boolean): void => {
    const def = inputDefs.get(name);
    if (!def || def.type === "trigger") return;
    if (def.type === "bool") {
      const b = Boolean(rawVal);
      inputValues.set(name, b);
      emitEvent({ type: "input", name, value: b, time: simTime });
    } else {
      let n = typeof rawVal === "boolean" ? (rawVal ? 1 : 0) : Number(rawVal);
      if (!Number.isFinite(n)) n = 0;
      if (def.min !== undefined && n < def.min) n = def.min;
      if (def.max !== undefined && n > def.max) n = def.max;
      inputValues.set(name, n);
      emitEvent({ type: "input", name, value: n, time: simTime });
    }
  };

  /**
   * Execute actions. Per SPEC §5.1:
   * - `fire` adds to `nextTriggers` (readable in the following step)
   * - `set` / `toggle` update live `inputValues` (readable via getInput immediately, visible to expressions from next step)
   * - `emit` emits immediately
   */
  const executeActions = (actions: CompiledAction[], fireImmediate = false): void => {
    syncEvalEnv();
    readLivePropsInExpr = false;
    for (const act of actions) {
      const raw = act.raw;
      if ("fire" in raw) {
        if (inputDefs.get(raw.fire)?.type === "trigger") {
          if (fireImmediate) currentTriggers.add(raw.fire);
          else nextTriggers.add(raw.fire);
        }
      } else if ("toggle" in raw) {
        const def = inputDefs.get(raw.toggle);
        if (def?.type === "bool") {
          const next = !Boolean(inputValues.get(raw.toggle));
          applyInputSet(raw.toggle, next);
        }
      } else if ("set" in raw && act.setExprs) {
        for (const [inName, spec] of act.setExprs) {
          const def = inputDefs.get(inName);
          if (!def || def.type === "trigger") continue;
          if (spec.kind === "literal") {
            applyInputSet(inName, spec.val);
          } else {
            const v = evalExpr(spec.ast, evalEnv);
            applyInputSet(inName, def.type === "bool" ? v !== 0 : v);
          }
        }
      } else if ("emit" in raw) {
        emitEvent({ type: "event", name: raw.emit, data: raw.data, time: simTime });
      }
    }
  };

  // Emit clip events at t == 0 on state entry (SPEC §4)
  const emitZeroTimeClipEvents = (st: CompiledState): void => {
    if (!st.clip || st.clip.events.length === 0) return;
    for (const ev of st.clip.events) {
      if (ev.t === 0) {
        emitEvent({ type: "event", name: ev.name, data: ev.data, time: simTime });
      }
    }
  };

  // ─────────────────────────── Hit Testing & Pointer Dispatch (SPEC §5.3) ───────────────────────────

  const hitEntryAt = (entry: HitGeometryEntry, x: number, y: number): boolean => {
    for (let c = 0; c < entry.activeClipIndices.length; c++) {
      const clipIdx = entry.activeClipIndices[c];
      const clipSegs = currentSegs[clipIdx];
      const clipMat = worldMats[clipIdx];
      const clipBounds = pathBounds(clipSegs, clipMat);
      if (
        !clipBounds ||
        x < clipBounds.x ||
        x > clipBounds.x + clipBounds.width ||
        y < clipBounds.y ||
        y > clipBounds.y + clipBounds.height
      ) {
        return false;
      }
      const clipFlat = flattenPath(clipSegs, 0.5, clipMat);
      if (!pointInSubpaths(x, y, clipFlat, compiledNodes[clipIdx].fillRule)) {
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
   * Returns the front-most actually hit shape index inside `targetNodeIdx` at (x, y),
   * -1 if artboard-wide target (-1) is hit, or -2 if not hit.
   */
  const frontMostHitShapeForTarget = (targetNodeIdx: number, x: number, y: number): number => {
    if (targetNodeIdx === -1) {
      return x >= 0 && x <= doc.artboard.width && y >= 0 && y <= doc.artboard.height ? -1 : -2;
    }
    const end = subtreeEnd[targetNodeIdx];
    for (let i = hitGeom.length - 1; i >= 0; i--) {
      const entry = hitGeom[i];
      if (entry.nodeIndex < targetNodeIdx || entry.nodeIndex > end) continue;
      if (hitEntryAt(entry, x, y)) return entry.nodeIndex;
    }
    return -2;
  };

  const processPointerQueue = (): void => {
    if (pointerQueue.length === 0) return;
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

    syncEvalEnv();
    readLivePropsInExpr = false;

    const dispatchEnterLeave = (eventType: "pointerenter" | "pointerleave", targetIdx: number): void => {
      for (const ls of listeners) {
        if (ls.on !== eventType || ls.targetNodeIndex !== targetIdx) continue;
        if (ls.whenAst && evalExpr(ls.whenAst, evalEnv) === 0) continue;
        executeActions(ls.actions, false);
      }
    };

    /**
     * SPEC §5.3:
     * Order matching listeners by:
     * 1. front-most shape each listener's target actually hits at that point (descending; artboard = -1 last)
     * 2. target nearer to that shape in the tree (higher targetDepth descending)
     * 3. document / listener array order (ascending)
     * Stop after first matching listener runs unless `pass: true`.
     */
    const dispatchPrecedenceEvent = (
      eventType: "pointerdown" | "pointerup" | "click" | "pointermove",
      hitShapeByTarget: Map<number, number>,
    ): void => {
      const candidates: { ls: CompiledListener; hitShape: number }[] = [];
      for (const ls of listeners) {
        if (ls.on !== eventType) continue;
        const hitShape = hitShapeByTarget.get(ls.targetNodeIndex);
        if (hitShape === undefined || hitShape < -1) continue;
        candidates.push({ ls, hitShape });
      }
      candidates.sort(
        (a, b) =>
          b.hitShape - a.hitShape ||
          b.ls.targetDepth - a.ls.targetDepth ||
          a.ls.index - b.ls.index,
      );
      for (const { ls } of candidates) {
        if (ls.whenAst && evalExpr(ls.whenAst, evalEnv) === 0) continue;
        executeActions(ls.actions, false);
        if (!ls.pass) break;
      }
    };

    const updateHover = (x: number, y: number): Map<number, number> => {
      const hitShapeByTarget = new Map<number, number>();
      const entered: { t: number; hitShape: number; depth: number }[] = [];
      const left: { t: number; hitShape: number; depth: number }[] = [];

      for (const t of listenerTargets) {
        const prevHitShape = targetHoveredHitShape.get(t);
        const was = prevHitShape !== undefined;
        const hitShape = frontMostHitShapeForTarget(t, x, y);
        const now = hitShape >= -1;
        if (now) hitShapeByTarget.set(t, hitShape);
        if (!was && now) {
          targetHoveredHitShape.set(t, hitShape);
          entered.push({ t, hitShape, depth: t >= 0 ? nodeDepth[t] : -1 });
        } else if (was && now) {
          targetHoveredHitShape.set(t, hitShape);
        } else if (was && !now) {
          targetHoveredHitShape.delete(t);
          left.push({ t, hitShape: prevHitShape, depth: t >= 0 ? nodeDepth[t] : -1 });
        }
      }

      const byPrecedence = (
        a: { t: number; hitShape: number; depth: number },
        b: { t: number; hitShape: number; depth: number },
      ) => b.hitShape - a.hitShape || b.depth - a.depth || b.t - a.t;

      entered.sort(byPrecedence);
      left.sort(byPrecedence);
      for (const item of left) dispatchEnterLeave("pointerleave", item.t);
      for (const item of entered) dispatchEnterLeave("pointerenter", item.t);
      return hitShapeByTarget;
    };

    let cancelled = false;
    for (const ev of events) {
      if (ev.kind === "cancel") {
        pointerDown = evalEnv.pointerDown = false;
        targetPressed.clear();
        cancelled = true;
        continue;
      }
      // Down/up are normally reflected when queued. Once a cancel dispatches,
      // later button events in this batch must replace its cleared state.
      if (cancelled && (ev.kind === "down" || ev.kind === "up")) {
        pointerDown = evalEnv.pointerDown = ev.kind === "down";
      }
      if (listeners.length === 0) continue;
      if (ev.kind === "move") {
        const hitMap = updateHover(ev.x, ev.y);
        dispatchPrecedenceEvent("pointermove", hitMap);
      } else if (ev.kind === "down") {
        const hitMap = updateHover(ev.x, ev.y);
        // SPEC §5.3: every down replaces the pressed set so an earlier press does not count after a later miss
        for (const t of listenerTargets) targetPressed.set(t, false);
        for (const t of hitMap.keys()) targetPressed.set(t, true);
        dispatchPrecedenceEvent("pointerdown", hitMap);
      } else if (ev.kind === "up") {
        const hitMap = updateHover(ev.x, ev.y);
        const clickMap = new Map<number, number>();
        for (const t of listenerTargets) {
          const wasPressed = targetPressed.get(t) ?? false;
          targetPressed.set(t, false);
          const hitShape = hitMap.get(t);
          if (wasPressed && hitShape !== undefined) clickMap.set(t, hitShape);
        }
        dispatchPrecedenceEvent("pointerup", hitMap);
        if (clickMap.size > 0) {
          dispatchPrecedenceEvent("click", clickMap);
        }
      } else if (ev.kind === "leave") {
        const toLeave: { t: number; hitShape: number; depth: number }[] = [];
        for (const t of listenerTargets) {
          const hitShape = targetHoveredHitShape.get(t);
          if (hitShape !== undefined) {
            toLeave.push({ t, hitShape, depth: t >= 0 ? nodeDepth[t] : -1 });
          }
        }
        toLeave.sort((a, b) => b.hitShape - a.hitShape || b.depth - a.depth || b.t - a.t);
        for (const item of toLeave) {
          targetHoveredHitShape.delete(item.t);
          dispatchEnterLeave("pointerleave", item.t);
        }
        for (const t of listenerTargets) targetPressed.set(t, false);
      }
    }
  };

  // ─────────────────────────── State Sampling & Composition ───────────────────────────

  const getUnderlying = (propPath: string): InternalValue => {
    const v = workingProps.get(propPath);
    if (v !== undefined) return v;
    return restValues.get(propPath)!;
  };

  const sampleClipInto = (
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
        const oscVal = sampleOscList(oscList, stateTime, envFactor, seed);
        const existing = out.get(propPath);
        if (existing !== undefined) {
          out.set(propPath, (existing as number) + oscVal);
        } else if (isAddLayer) {
          out.set(propPath, oscVal);
        } else {
          out.set(propPath, (getUnderlying(propPath) as number) + oscVal);
        }
      }
    }
  };

  const sampleStateValues = (
    st: CompiledState,
    stateTime: number,
    isAddLayer: boolean,
  ): Map<string, InternalValue> => {
    const out = new Map<string, InternalValue>();
    if (st.clip) {
      sampleClipInto(st.clip, stateTime, isAddLayer, out);
      return out;
    }
    if (st.pose) {
      for (const [propPath, entry] of st.pose) {
        out.set(propPath, entry.value);
      }
      return out;
    }
    if (st.blend && st.blend.clips.length > 0) {
      const x = (stepInputValues.get(st.blend.input) as number | undefined) ?? 0;
      const list = st.blend.clips;
      if (list.length === 1 || x <= list[0].at) {
        sampleClipInto(list[0].clip, stateTime, isAddLayer, out);
        return out;
      }
      const last = list[list.length - 1];
      if (x >= last.at) {
        sampleClipInto(last.clip, stateTime, isAddLayer, out);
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
      sampleClipInto(a.clip, stateTime, isAddLayer, mapA);
      sampleClipInto(b.clip, stateTime, isAddLayer, mapB);

      const allProps = new Set<string>([...mapA.keys(), ...mapB.keys()]);
      for (const propPath of allProps) {
        const kind = propKinds.get(propPath)!;
        const fallback = isAddLayer ? 0 : getUnderlying(propPath);
        const va = mapA.get(propPath) ?? fallback;
        const vb = mapB.get(propPath) ?? fallback;
        out.set(propPath, mixInternalValue(kind, va, vb, w));
      }
      return out;
    }
    return out;
  };

  /** SPEC §5.2: shift `from` by whole turns (360°) to lie within 180° of `to` before crossfade mixing. */
  const shiftAngleNear = (from: number, to: number): number => {
    const d = to - from;
    if (d > 180 || d < -180) {
      return from + Math.round(d / 360) * 360;
    }
    return from;
  };

  const snapshotLayerOutput = (layer: RuntimeLayer): Map<string, InternalValue> => {
    const isAdd = layer.mode === "add";
    const st = layer.states.get(layer.currentState)!;
    const S = sampleStateValues(st, layer.stateTime, isAdd);
    const snap = new Map<string, InternalValue>();

    if (!layer.transition) {
      for (const [p, v] of S) snap.set(p, v);
      return snap;
    }

    const tr = layer.transition;
    const w = tr.duration <= 0 ? 1 : tr.easeFn(clamp(tr.elapsed / tr.duration, 0, 1));
    const keys = new Set<string>([...S.keys(), ...tr.snapshot.keys()]);
    for (const p of keys) {
      const kind = propKinds.get(p)!;
      if (kind === "boolean") {
        // Stepped properties are never mixed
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
        const u = getUnderlying(p);
        const fRaw = tr.snapshot.get(p) ?? u;
        const s = S.get(p) ?? u;
        const f = isRot ? shiftAngleNear(fRaw as number, s as number) : fRaw;
        snap.set(p, mixInternalValue(kind, f, s, w));
      }
    }
    return snap;
  };

  const composeLayer = (layer: RuntimeLayer): void => {
    const isAdd = layer.mode === "add";
    const st = layer.states.get(layer.currentState)!;
    const S = sampleStateValues(st, layer.stateTime, isAdd);
    const tr = layer.transition;

    if (!tr) {
      if (isAdd) {
        for (const [p, v] of S) {
          workingProps.set(p, (getUnderlying(p) as number) + (v as number));
        }
      } else {
        for (const [p, v] of S) {
          workingProps.set(p, v);
        }
      }
      return;
    }

    const w = tr.duration <= 0 ? 1 : tr.easeFn(clamp(tr.elapsed / tr.duration, 0, 1));
    const keys = new Set<string>([...S.keys(), ...tr.snapshot.keys()]);
    for (const p of keys) {
      const kind = propKinds.get(p)!;
      if (kind === "boolean") {
        // SPEC §3.1 & §5.2 F13: stepped `visible` takes S's value (or U's) immediately
        const u = getUnderlying(p);
        workingProps.set(p, S.get(p) ?? u);
        continue;
      }
      const isRot = p.endsWith(".rotation");
      if (isAdd) {
        const u = getUnderlying(p) as number;
        const fRaw = (tr.snapshot.get(p) as number | undefined) ?? 0;
        const s = (S.get(p) as number | undefined) ?? 0;
        const f = isRot ? shiftAngleNear(fRaw, s) : fRaw;
        workingProps.set(p, u + lerp(f, s, w));
      } else {
        const u = getUnderlying(p);
        const fRaw = tr.snapshot.get(p) ?? u;
        const s = S.get(p) ?? u;
        const f = isRot ? shiftAngleNear(fRaw as number, s as number) : fRaw;
        workingProps.set(p, mixInternalValue(kind, f, s, w));
      }
    }
  };

  const getStateMeta = (st: CompiledState, stateTime: number): { loops: number; done: boolean } => {
    if (st.clip) {
      const m = mapClipTime(st.clip, stateTime);
      return { loops: m.loops, done: m.done };
    }
    if (st.blend && st.blend.clips.length > 0) {
      const x = (stepInputValues.get(st.blend.input) as number | undefined) ?? 0;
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
      // SPEC §4: state.done is always false for states without a single clip (including blend states)
      return { loops: m.loops, done: false };
    }
    return { loops: 0, done: false };
  };

  // ─────────────────────────── Emitters & Springs Fixed Substep ───────────────────────────

  const stepSmoothState = (state: { s: number; v: number }, g: number, smooth: number, h: number): void => {
    const omega = SMOOTH_OMEGA_FACTOR / smooth;
    const exp = Math.exp(-omega * h);
    const d = state.s - g;
    const temp = (state.v + omega * d) * h;
    state.v = (state.v - omega * temp) * exp;
    state.s = g + (d + temp) * exp;
  };

  const stepSingleSpring = (b: CompiledBinding, g: number, h: number): void => {
    if (!b.spring) return;
    if (b.spring.kind === "smooth") {
      stepSmoothState(b, g, b.spring.smooth, h);
    } else {
      const { stiffness, damping, mass } = b.spring;
      const a = (stiffness * (g - b.s) - damping * b.v) / mass;
      b.v += a * h;
      b.s += b.v * h;
    }
  };

  const stepEmitters = (h: number): void => {
    for (let e = 0; e < emitters.length; e++) {
      const em = emitters[e];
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
          // SPEC §17: discard excess spawn credit arithmetically in O(1); preserve fractional credit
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
              id: `${def.id}#${em.nextParticleSeq++}`,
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

  // ─────────────────────────── Scene Evaluation & Display List ───────────────────────────

  const numProp = (nodeId: string, prop: string, fallback: number): number => {
    const v = workingProps.get(`${nodeId}.${prop}`);
    return v !== undefined ? (v as number) : fallback;
  };

  const boolProp = (nodeId: string, prop: string, fallback: boolean): boolean => {
    const v = workingProps.get(`${nodeId}.${prop}`);
    return v !== undefined ? (v as boolean) : fallback;
  };

  const rebuildSceneAndDisplayList = (): void => {
    // Pass 1: world transforms, opacities, visibility, current shape segments
    for (let i = 0; i < nodeCount; i++) {
      const cn = compiledNodes[i];
      const n = cn.node;
      const x = numProp(cn.id, "x", n.x ?? 0);
      const y = numProp(cn.id, "y", n.y ?? 0);
      const rot = numProp(cn.id, "rotation", n.rotation ?? 0);
      const sx = numProp(cn.id, "scaleX", n.scaleX ?? 1);
      const sy = numProp(cn.id, "scaleY", n.scaleY ?? 1);
      const skx = numProp(cn.id, "skewX", n.skewX ?? 0);
      const op = clamp(numProp(cn.id, "opacity", n.opacity ?? 1), 0, 1);
      const vis = boolProp(cn.id, "visible", n.visible ?? true);

      const local = nodeLocalMatrix(x, y, cn.originX, cn.originY, rot, skx, sx, sy);
      const world = cn.parentIndex >= 0 ? mul(worldMats[cn.parentIndex], local) : local;
      worldMats[i] = world;

      const [wxPos, wyPos] = applyPoint(world, cn.originX, cn.originY);
      worldOriginsX[i] = wxPos;
      worldOriginsY[i] = wyPos;

      worldOpacities[i] = cn.parentIndex >= 0 ? worldOpacities[cn.parentIndex] * op : op;
      worldVisible[i] = vis && (cn.parentIndex < 0 || worldVisible[cn.parentIndex] === 1) ? 1 : 0;

      if (n.type === "path") {
        const animD = workingProps.get(`${cn.id}.d`);
        currentSegs[i] = animD !== undefined ? (animD as PathSeg[]) : cn.baseSegs;
      } else if (n.type === "ellipse") {
        const cxKey = `${cn.id}.cx`, cyKey = `${cn.id}.cy`, rxKey = `${cn.id}.rx`, ryKey = `${cn.id}.ry`;
        if (
          workingProps.has(cxKey) ||
          workingProps.has(cyKey) ||
          workingProps.has(rxKey) ||
          workingProps.has(ryKey)
        ) {
          currentSegs[i] = ellipseToPath(
            numProp(cn.id, "cx", n.cx ?? 0),
            numProp(cn.id, "cy", n.cy ?? 0),
            numProp(cn.id, "rx", n.rx),
            numProp(cn.id, "ry", n.ry),
          );
        } else {
          currentSegs[i] = cn.baseSegs;
        }
      } else if (n.type === "rect") {
        const cxKey = `${cn.id}.cx`,
          cyKey = `${cn.id}.cy`,
          wKey = `${cn.id}.width`,
          hKey = `${cn.id}.height`,
          rKey = `${cn.id}.radius`;
        if (
          workingProps.has(cxKey) ||
          workingProps.has(cyKey) ||
          workingProps.has(wKey) ||
          workingProps.has(hKey) ||
          workingProps.has(rKey)
        ) {
          currentSegs[i] = rectToPath(
            numProp(cn.id, "cx", n.cx ?? 0),
            numProp(cn.id, "cy", n.cy ?? 0),
            numProp(cn.id, "width", n.width),
            numProp(cn.id, "height", n.height),
            numProp(cn.id, "radius", n.radius ?? 0),
          );
        } else {
          currentSegs[i] = cn.baseSegs;
        }
      } else if (n.type === "text") {
        if (cn.textFont && cn.textTemplate) {
          readLivePropsInExpr = true;
          const resolvedText = evalTextTemplate(cn.textTemplate, evalEnv);
          readLivePropsInExpr = false;
          const size = numProp(cn.id, "size", n.size);
          const letterSpacing = numProp(cn.id, "letterSpacing", n.letterSpacing ?? 0);
          if (
            resolvedText !== cn.lastTextStr ||
            size !== cn.lastTextSize ||
            letterSpacing !== cn.lastTextLetterSpacing
          ) {
            cn.baseSegs = layoutTextToSegs(cn.textFont, resolvedText, {
              size,
              atX: n.at?.[0] ?? 0,
              atY: n.at?.[1] ?? 0,
              align: n.align ?? "left",
              letterSpacing,
              lineHeight: n.lineHeight ?? 1.2,
            });
            cn.lastTextStr = resolvedText;
            cn.lastTextSize = size;
            cn.lastTextLetterSpacing = letterSpacing;
          }
          currentSegs[i] = cn.baseSegs;
        } else {
          currentSegs[i] = [];
        }
      }
    }

    // Pass 2: emit display list + hit geometry in document order
    const ops: DrawOp[] = [];
    const newHitGeom: HitGeometryEntry[] = [];
    const clipStack: number[] = [];

    const emitNode = (idx: number): void => {
      if (worldVisible[idx] === 0 || worldOpacities[idx] <= 0) return;
      const cn = compiledNodes[idx];
      const n = cn.node;

      const hasClip = cn.clipNodeIndex >= 0;
      if (hasClip) {
        const clipIdx = cn.clipNodeIndex;
        ops.push({ op: "save" });
        ops.push({
          op: "clip",
          segs: currentSegs[clipIdx],
          transform: worldMats[clipIdx],
          fillRule: compiledNodes[clipIdx].fillRule,
        });
        clipStack.push(clipIdx);
      }

      if (n.type === "group") {
        for (let i = 0; i < cn.childIndices.length; i++) {
          emitNode(cn.childIndices[i]);
        }
      } else if (n.type === "path" || n.type === "ellipse" || n.type === "rect" || n.type === "text") {
        let fill: ResolvedPaint | undefined = cn.staticFill;
        if (!cn.hasGradientFill) {
          const animFill = workingProps.get(`${cn.id}.fill`);
          if (animFill !== undefined) {
            fill = { type: "solid", color: animFill as RGBA };
          }
        } else if (fill && fill.type === "linear") {
          let dirty =
            workingProps.has(`${cn.id}.fill.x1`) ||
            workingProps.has(`${cn.id}.fill.y1`) ||
            workingProps.has(`${cn.id}.fill.x2`) ||
            workingProps.has(`${cn.id}.fill.y2`);
          if (!dirty) {
            for (let si = 0; si < fill.stops.length; si++) {
              if (
                workingProps.has(`${cn.id}.fill.stops.${si}.offset`) ||
                workingProps.has(`${cn.id}.fill.stops.${si}.color`)
              ) {
                dirty = true;
                break;
              }
            }
          }
          if (dirty) {
            const stops = fill.stops.map((st, si) => ({
              offset: numProp(cn.id, `fill.stops.${si}.offset`, st.offset),
              color: (workingProps.get(`${cn.id}.fill.stops.${si}.color`) as RGBA | undefined) ?? st.color,
            }));
            fill = {
              type: "linear",
              x1: numProp(cn.id, "fill.x1", fill.x1),
              y1: numProp(cn.id, "fill.y1", fill.y1),
              x2: numProp(cn.id, "fill.x2", fill.x2),
              y2: numProp(cn.id, "fill.y2", fill.y2),
              stops,
            };
          }
        } else if (fill && fill.type === "radial") {
          let dirty =
            workingProps.has(`${cn.id}.fill.cx`) ||
            workingProps.has(`${cn.id}.fill.cy`) ||
            workingProps.has(`${cn.id}.fill.r`) ||
            workingProps.has(`${cn.id}.fill.fx`) ||
            workingProps.has(`${cn.id}.fill.fy`);
          if (!dirty) {
            for (let si = 0; si < fill.stops.length; si++) {
              if (
                workingProps.has(`${cn.id}.fill.stops.${si}.offset`) ||
                workingProps.has(`${cn.id}.fill.stops.${si}.color`)
              ) {
                dirty = true;
                break;
              }
            }
          }
          if (dirty) {
            const stops = fill.stops.map((st, si) => ({
              offset: numProp(cn.id, `fill.stops.${si}.offset`, st.offset),
              color: (workingProps.get(`${cn.id}.fill.stops.${si}.color`) as RGBA | undefined) ?? st.color,
            }));
            const cx = numProp(cn.id, "fill.cx", fill.cx);
            const cy = numProp(cn.id, "fill.cy", fill.cy);
            fill = {
              type: "radial",
              cx,
              cy,
              r: numProp(cn.id, "fill.r", fill.r),
              fx: numProp(cn.id, "fill.fx", fill.fx),
              fy: numProp(cn.id, "fill.fy", fill.fy),
              stops,
            };
          }
        }

        let stroke: ResolvedStroke | undefined = cn.staticStroke;
        const animStrokeColor = workingProps.get(`${cn.id}.stroke.color`) as RGBA | undefined;
        const animStrokeWidth = workingProps.get(`${cn.id}.stroke.width`) as number | undefined;
        const animDashOffset = workingProps.get(`${cn.id}.stroke.dashOffset`) as number | undefined;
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

        const segs = currentSegs[idx];
        const worldMat = worldMats[idx];
        let strokeSegs: PathSeg[] | undefined;
        if (stroke !== undefined && stroke.width > 0) {
          const trimStart =
            (workingProps.get(`${cn.id}.stroke.trimStart`) as number | undefined) ??
            n.stroke?.trimStart ??
            0;
          const trimEnd =
            (workingProps.get(`${cn.id}.stroke.trimEnd`) as number | undefined) ??
            n.stroke?.trimEnd ??
            1;
          const trimOffset =
            (workingProps.get(`${cn.id}.stroke.trimOffset`) as number | undefined) ??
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
          ops.push({
            op: "path",
            id: cn.id,
            segs,
            ...(strokeSegs !== undefined ? { strokeSegs } : {}),
            transform: worldMat,
            opacity: worldOpacities[idx],
            ...(fill !== undefined ? { fill } : {}),
            ...(stroke !== undefined ? { stroke } : {}),
            fillRule: cn.fillRule,
            ...(cn.staticShadow !== undefined ? { shadow: cn.staticShadow } : {}),
            ...(cn.blend !== undefined ? { blend: cn.blend } : {}),
          });

          newHitGeom.push({
            nodeIndex: idx,
            id: cn.id,
            segs,
            worldMat,
            fillRule: cn.fillRule,
            hasFill: fill !== undefined,
            hasStroke: stroke !== undefined && stroke.width > 0,
            strokeWidth: stroke?.width ?? 0,
            worldBounds: pathBounds(segs, worldMat),
            flattened: null,
            activeClipIndices: clipStack.length > 0 ? [...clipStack] : [],
          });
        }
      } else if (n.type === "emitter") {
        const em = emitterByNodeIdx.get(idx)!;
        const tpl = cn.particleCompiled;
        if (tpl && tpl.visible && em.particles.length > 0) {
          const sol = n.scaleOverLife ?? [1, 1];
          const ool = n.opacityOverLife ?? [1, 0];
          const emWorld = worldMats[idx];
          const emOp = worldOpacities[idx];

          const hasPClip = tpl.clipNodeIndex >= 0;
          if (hasPClip) {
            ops.push({ op: "save" });
            ops.push({
              op: "clip",
              segs: currentSegs[tpl.clipNodeIndex],
              transform: worldMats[tpl.clipNodeIndex],
              fillRule: compiledNodes[tpl.clipNodeIndex].fillRule,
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

    for (let i = 0; i < nodeCount; i++) {
      if (compiledNodes[i].parentIndex === -1) {
        emitNode(i);
      }
    }

    hitGeom = newHitGeom;
    cachedDisplayList = {
      width: doc.artboard.width,
      height: doc.artboard.height,
      background,
      ops,
    };

    // Snapshot final properties for next step's prop() in when/speed/weight
    prevFinalProps = new Map(workingProps);
  };

  // ─────────────────────────── Sequential Bindings & Fixed Substeps ───────────────────────────

  const evaluateBindingsAndEmitters = (substeps: number): void => {
    syncEvalEnv();

    // Sequential binding evaluation (SPEC §7): each binding reads live workingProps left by layers and earlier bindings
    for (let i = 0; i < bindings.length; i++) {
      const b = bindings[i];
      readLivePropsInExpr = true;
      let g = evalExpr(b.exprAst, evalEnv);
      if (!Number.isFinite(g)) g = 0;
      if (b.clamp) g = clamp(g, b.clamp[0], b.clamp[1]);

      if (b.spring) {
        if (!b.springInitialized) {
          b.s = g;
          b.v = 0;
          b.springInitialized = true;
        }
        for (let s = 0; s < substeps; s++) {
          stepSingleSpring(b, g, FIXED_H);
        }
      }

      const rawR = b.output === "lag" ? b.s - g : b.spring ? b.s : g;
      const r = rawR * b.gain;

      // SPEC §6: prop() in weight reads previous step's final value
      readLivePropsInExpr = false;
      const k = b.weightAst ? evalExpr(b.weightAst, evalEnv) : 1;

      for (let t = 0; t < b.targetPaths.length; t++) {
        const propPath = b.targetPaths[t];
        const cur = getUnderlying(propPath) as number;
        let next = cur;
        if (b.mode === "add") {
          next = cur + r * k;
        } else if (b.mode === "set") {
          next = lerp(cur, r, k);
        } else {
          next = cur * lerp(1, r, k);
        }
        workingProps.set(propPath, next);
      }
    }

    // Update emitter rates from final post-binding workingProps and step emitters
    for (let e = 0; e < emitters.length; e++) {
      const em = emitters[e];
      em.currentRate = numProp(em.node.id, "rate", em.node.rate ?? 0);
    }
    for (let s = 0; s < substeps; s++) {
      stepEmitters(FIXED_H);
    }
  };

  /** Re-evaluate layers, bindings, and display list without advancing time, transitions, or queues. */
  const evaluateStaticPose = (): void => {
    syncStepInputValues();
    workingProps.clear();
    for (let i = 0; i < layers.length; i++) {
      composeLayer(layers[i]);
    }
    evaluateBindingsAndEmitters(0);
    rebuildSceneAndDisplayList();
  };

  // Seed worldOrigins with rest world transforms so initial wx/wy at t=0 are accurate
  for (let i = 0; i < nodeCount; i++) {
    const cn = compiledNodes[i];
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
    const world = cn.parentIndex >= 0 ? mul(worldMats[cn.parentIndex], local) : local;
    worldMats[i] = world;
    const [wxPos, wyPos] = applyPoint(world, cn.originX, cn.originY);
    worldOriginsX[i] = wxPos;
    worldOriginsY[i] = wyPos;
  }

  evaluateStaticPose();

  // ─────────────────────────── Core advance(dt) ───────────────────────────

  const advance = (rawDt: number): void => {
    const dt = rawDt <= 0 ? 0 : Math.min(rawDt, MAX_DT);

    // SPEC §7 Rev 0.1.2: advance(0) re-evaluates clip values, layer output, bindings, and display list ONLY
    if (dt === 0) {
      lastDt = 0;
      evaluateStaticPose();
      return;
    }

    lastDt = dt;
    simTime += dt;

    // 1. Update pointer kinematics (use -expm1 and alpha/dt so tiny positive dt preserves velocity)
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

    // 2. Compute fixed 1/120 s substeps, integrate smoothed number inputs, snapshot step inputs, rotate triggers
    let substeps = 0;
    substepAccum += dt;
    while (substepAccum >= FIXED_H - 1e-12) {
      substepAccum -= FIXED_H;
      if (substepAccum < 0) substepAccum = 0;
      substeps++;
    }
    for (let i = 0; i < smoothedInputs.length; i++) {
      const sm = smoothedInputs[i];
      const target = (inputValues.get(sm.name) as number | undefined) ?? sm.s;
      for (let s = 0; s < substeps; s++) {
        stepSmoothState(sm, target, sm.smooth, FIXED_H);
      }
    }
    syncStepInputValues();
    currentTriggers.clear();
    for (const t of nextTriggers) currentTriggers.add(t);
    nextTriggers.clear();

    // 3. Process queued pointer events & listeners (using previous step's hit geometry)
    processPointerQueue();

    // 4. Step each state-machine layer in order
    workingProps.clear();
    syncEvalEnv();
    readLivePropsInExpr = false;

    for (let li = 0; li < layers.length; li++) {
      const layer = layers[li];
      const startState = layer.states.get(layer.currentState)!;

      // 4.1 Advance current state time & active crossfade
      const rawSpeed = startState.speedAst ? evalExpr(startState.speedAst, evalEnv) : startState.speedNum;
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

      // Emit crossed clip events for the current state
      if (startState.clip && startState.clip.events.length > 0) {
        const crossed = collectCrossedClipEvents(
          startState.clip,
          layer.prevStateTime,
          layer.stateTime,
        );
        for (const ev of crossed) {
          emitEvent({ type: "event", name: ev.name, data: ev.data, time: simTime });
        }
      }

      // 4.2–4.4 Transition loop: up to MAX_TRANSITIONS_PER_STEP (8) hops per layer per step (SPEC §5.1 F7)
      const consumedByLayer = new Set<string>();
      activeLayerConsumedTriggers = consumedByLayer;

      const findMatchingTransition = (): {
        tr: CompiledTransition;
        readTriggers: Set<string>;
      } | null => {
        const curSt = layer.states.get(layer.currentState)!;
        const meta = getStateMeta(curSt, layer.stateTime);
        evalEnv.stateTime = layer.stateTime;
        evalEnv.stateLoops = meta.loops;
        evalEnv.stateDone = meta.done;

        for (let ti = 0; ti < layer.transitions.length; ti++) {
          const tr = layer.transitions[ti];
          const fromMatches = tr.fromAll
            ? tr.to !== layer.currentState
            : tr.fromSet.has(layer.currentState);
          if (!fromMatches) continue;
          if (tr.afterSpec !== undefined && layer.stateTime < layer.afterDelays[ti]) continue;
          if (tr.onDone && !meta.done) continue;

          const readTriggers = new Set<string>();
          if (tr.whenAst) {
            activeWhenReadTriggers = readTriggers;
            const ok = evalExpr(tr.whenAst, evalEnv) !== 0;
            activeWhenReadTriggers = null;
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

        const { tr: firedTr, readTriggers } = match;
        for (const tName of readTriggers) consumedByLayer.add(tName);

        const oldStateName = layer.currentState;
        const newStateName = firedTr.to;
        const oldState = layer.states.get(oldStateName)!;
        const newState = layer.states.get(newStateName)!;

        // Snapshot current output and per-state weights BEFORE switching state (SPEC §5.2)
        const snapshot = snapshotLayerOutput(layer);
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
          executeActions(oldState.onExit, false);
        }

        layer.currentState = newStateName;
        layer.stateTime = 0;
        layer.prevStateTime = 0;
        layer.afterDelays = rollAfterDelays(layer.rng, layer.transitions);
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

        emitZeroTimeClipEvents(newState);

        if (newState.onEnter.length > 0) {
          executeActions(newState.onEnter, false);
        }

        emitEvent({
          type: "statechange",
          layer: layer.name,
          from: oldStateName,
          to: newStateName,
          time: simTime,
        });

        hops++;
      }

      // If we hit the bound and another transition would still fire, emit wisp:transition-loop
      if (hops === MAX_TRANSITIONS_PER_STEP && findMatchingTransition() !== null) {
        emitEvent({
          type: "event",
          name: "wisp:transition-loop",
          data: { layer: layer.name },
          time: simTime,
        });
      }

      activeLayerConsumedTriggers = null;
      activeWhenReadTriggers = null;

      // 4.5 Compute layer output once onto workingProps
      composeLayer(layer);
    }

    // 5. Evaluate bindings sequentially, step springs & emitters in fixed 1/120 s substeps
    evaluateBindingsAndEmitters(substeps);

    // 6. Compute world transforms and display list
    rebuildSceneAndDisplayList();

    // 7. Clear current step triggers (nextTriggers stays intact for the next step!)
    currentTriggers.clear();
  };

  // ─────────────────────────── Public WispInstance API ───────────────────────────

  const instance: WispInstance = {
    get doc(): WispDoc {
      return doc;
    },
    get time(): number {
      return simTime;
    },
    advance,
    setInput(name: string, value: number | boolean): void {
      applyInputSet(name, value);
    },
    getInput(name: string): number | boolean | undefined {
      const def = inputDefs.get(name);
      if (!def) return undefined;
      if (def.type === "trigger") return nextTriggers.has(name) || currentTriggers.has(name);
      return inputValues.get(name);
    },
    smoothedInput(name: string): number | undefined {
      const sm = smoothedInputs.find((s) => s.name === name);
      if (sm) return sm.s;
      const v = inputValues.get(name);
      return typeof v === "number" ? v : undefined;
    },
    fire(trigger: string): void {
      if (inputDefs.get(trigger)?.type === "trigger") {
        nextTriggers.add(trigger);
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
    },
    pointerLeave(): void {
      pointerPresent = false;
      pointerInside = false;
      pointerQueue.push({ kind: "leave" });
    },
    pointerCancel(): void {
      pointerQueue.push({ kind: "cancel" });
    },
    layer(name: string): LayerStatus | undefined {
      const l = layerByName.get(name);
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
      for (let i = 0; i < layers.length; i++) {
        out[layers[i].name] = layers[i].currentState;
      }
      return out;
    },
    forceState(layerName: string, stateName: string): void {
      const l = layerByName.get(layerName);
      if (!l || !l.states.has(stateName)) return;
      const oldStateName = l.currentState;
      const oldState = l.states.get(oldStateName)!;
      const newState = l.states.get(stateName)!;

      // SPEC §7: forceState performs a normal state entry (onExit, entry resets, onEnter) with no crossfade
      if (oldState.onExit.length > 0) {
        executeActions(oldState.onExit, false);
      }
      l.currentState = stateName;
      l.stateTime = 0;
      l.prevStateTime = 0;
      l.transition = null;
      l.afterDelays = rollAfterDelays(l.rng, l.transitions);

      emitZeroTimeClipEvents(newState);

      if (newState.onEnter.length > 0) {
        executeActions(newState.onEnter, false);
      }
      emitEvent({
        type: "statechange",
        layer: l.name,
        from: oldStateName,
        to: stateName,
        time: simTime,
      });

      evaluateStaticPose();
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
      const parsed = parsePropPath(path);
      if (!parsed) return undefined;
      const node = nodeById.get(parsed.nodeId);
      if (!node) return undefined;
      if (node.type === "text" && parsed.prop === "text") {
        const idx = nodeIndexById.get(parsed.nodeId);
        return idx !== undefined ? (compiledNodes[idx].lastTextStr ?? node.text) : node.text;
      }
      const concretePath = parsed.prop === "scale" ? `${parsed.nodeId}.scaleX` : path;
      const concreteProp = parsed.prop === "scale" ? "scaleX" : parsed.prop;
      const kind = getPropKind(node, concreteProp);
      if (!kind) return undefined;

      const cur = workingProps.get(concretePath);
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
      const idx = nodeIndexById.get(nodeId);
      if (idx === undefined || worldVisible[idx] === 0) return null;

      const computeSubtreeBounds = (i: number): Bounds | null => {
        if (worldVisible[i] === 0) return null;
        const cn = compiledNodes[i];
        const n = cn.node;
        if (n.type === "path" || n.type === "ellipse" || n.type === "rect" || n.type === "text") {
          const b = pathBounds(currentSegs[i], worldMats[i]);
          if (!b) return null;
          // SPEC §5.3: stroke-only shapes expand worldBounds by half the stroke width
          const hasFill = cn.hasGradientFill || cn.staticFill !== undefined || workingProps.has(`${cn.id}.fill`);
          const animStrokeWidth = workingProps.get(`${cn.id}.stroke.width`) as number | undefined;
          const strokeWidth = animStrokeWidth ?? cn.staticStroke?.width ?? 0;
          if (!hasFill && strokeWidth > 0) {
            return expandBounds(b, (strokeWidth * matrixMaxScale(worldMats[i])) * 0.5);
          }
          return b;
        }
        if (n.type === "group") {
          let acc: Bounds | null = null;
          for (const ch of cn.childIndices) {
            acc = unionBounds(acc, computeSubtreeBounds(ch));
          }
          return acc;
        }
        if (n.type === "emitter") {
          const em = emitterByNodeIdx.get(i)!;
          const tpl = cn.particleCompiled;
          if (!tpl || !tpl.visible || em.particles.length === 0) return null;
          const sol = n.scaleOverLife ?? [1, 1];
          let acc: Bounds | null = null;
          for (const p of em.particles) {
            const u = clamp(p.age / p.life, 0, 1);
            const ls = lerp(sol[0], sol[1], u);
            const pm = nodeLocalMatrix(p.x, p.y, 0, 0, p.rot, 0, ls, ls);
            const wm = mul(worldMats[i], mul(pm, tpl.localMat));
            acc = unionBounds(acc, pathBounds(tpl.segs, wm));
          }
          return acc;
        }
        return null;
      };

      return computeSubtreeBounds(idx);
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

  return instance;
}
