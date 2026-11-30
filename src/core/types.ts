/**
 * Wisp 0.1 — normative type contract.
 *
 * This file is the seam between the engine (`src/core`), the renderer
 * (`src/canvas`), the browser player (`src/player`) and the CLI (`src/cli`).
 * Semantics are specified in `docs/SPEC.md`; where the two disagree, fix the
 * spec and this file together, never one alone.
 *
 * Rules: types only (no runtime code), no DOM types, no Node types.
 */

// ───────────────────────────── Document ─────────────────────────────

/** "#rgb", "#rrggbb", "#rrggbbaa", "rgb()/rgba()", or "$name" (palette reference). */
export type Color = string;

/** A dotted property path: "<nodeId>.<prop>" e.g. "head.rotation", "mouth.d", "iris.stroke.width". */
export type PropPath = string;

/** Expression source text (see SPEC §6). */
export type Expr = string;

/** Named easing ("linear", "hold", "inOutSine", "outBack", …) or cubic-bezier control points [x1,y1,x2,y2]. */
export type Ease = string | [number, number, number, number];

export type Value = number | string | boolean;

export interface WispDoc {
  /** Format version. */
  wisp: "0.1";
  name: string;
  /** Free text for humans and agents: what this animation is and how to drive it. */
  description?: string;
  artboard: { width: number; height: number; background?: Color | null };
  palette?: Record<string, Color>;
  /** Reusable scenes placed by `instance` nodes (SPEC §21). */
  components?: Record<string, ComponentDef>;
  /** Embedded fonts for text nodes (SPEC §18): name → base64 TrueType data. */
  fonts?: Record<string, { data: string }>;
  /** Draw order: first is furthest back. */
  nodes: Node[];
  poses?: Record<string, Pose>;
  clips?: Record<string, Clip>;
  machine?: Machine;
  bindings?: Binding[];
}

// ─────────────────────────────── Nodes ───────────────────────────────

export interface NodeBase {
  /** Unique in the document. /^[A-Za-z_][A-Za-z0-9_]*$/ */
  id: string;
  /** Translation offset from the rest position, in parent space. Default 0. */
  x?: number;
  y?: number;
  /** Degrees, clockwise (y points down). Default 0. */
  rotation?: number;
  scaleX?: number;
  scaleY?: number;
  /** Degrees. Default 0. */
  skewX?: number;
  /** Transform origin in this node's local space: rotation/scale/skew pivot. Default [0,0]. Not animatable. */
  origin?: [number, number];
  /** 0..1, multiplies down the tree. Default 1. */
  opacity?: number;
  /** Default true. Animatable (stepped). */
  visible?: boolean;
  /** Id of a shape node whose filled geometry clips this node and its descendants. */
  clip?: string;
  /** Canvas composite mode, e.g. "multiply", "screen". Static. Applies to what a shape draws; on a group or instance it has no effect (lint L218). */
  blend?: string;
  /** Notes for agents/humans. Ignored by the runtime. */
  note?: string;
}

export interface GroupNode extends NodeBase {
  type: "group";
  children: Node[];
}

export interface ShapeStyle {
  fill?: Paint | null;
  stroke?: Stroke | null;
  fillRule?: "nonzero" | "evenodd";
  shadow?: { color: Color; blur: number; x?: number; y?: number };
}

export interface PathNode extends NodeBase, ShapeStyle {
  type: "path";
  /** SVG path data. Animatable by morphing between structurally compatible paths. */
  d: string;
}

export interface EllipseNode extends NodeBase, ShapeStyle {
  type: "ellipse";
  cx?: number;
  cy?: number;
  rx: number;
  ry: number;
}

export interface RectNode extends NodeBase, ShapeStyle {
  type: "rect";
  /** Center-based, like ellipse. */
  cx?: number;
  cy?: number;
  width: number;
  height: number;
  radius?: number;
}

/** Deterministic particle emitter. Particles are drawn in the emitter's local space. */
export interface EmitterNode extends NodeBase {
  type: "emitter";
  /** Shape drawn once per particle, centered on the particle. Its own transform props are the per-particle base. */
  particle: Omit<PathNode, "id"> | Omit<EllipseNode, "id"> | Omit<RectNode, "id">;
  /** Particles per second. Animatable ("tears.rate"). Default 0. */
  rate?: number;
  /** Hard cap on live particles. Default 64. */
  max?: number;
  /** Lifetime seconds, fixed or [min,max]. */
  life: number | [number, number];
  /** Initial speed px/s. */
  speed?: number | [number, number];
  /** Emission direction in degrees (0 = +x, 90 = +y/down). */
  angle?: number | [number, number];
  /** Spawn offset ranges in emitter space. */
  spawnX?: number | [number, number];
  spawnY?: number | [number, number];
  /** Acceleration px/s². */
  gravity?: [number, number];
  /** Velocity damping per second (0 = none). */
  drag?: number;
  /** Rotation speed deg/s. */
  spin?: number | [number, number];
  /** Scale over life [start, end]. Default [1,1]. */
  scaleOverLife?: [number, number];
  /** Opacity over life [start, end]. Default [1,0]. */
  opacityOverLife?: [number, number];
  /** Each particle takes one of these colors at spawn (seeded pick) as its solid fill. */
  colors?: Color[];
}

/** Text drawn as vector outlines from an embedded font (SPEC §18, 0.2 preview). */
export interface TextNode extends NodeBase, Omit<ShapeStyle, "fillRule"> {
  type: "text";
  /** May contain `${expr}` / `${expr:N}` templates evaluated every step. */
  text: string;
  /** Key of `WispDoc.fonts`. */
  font: string;
  /** Pixels per em. Animatable. */
  size: number;
  /** Anchor on the first line's baseline. Static. Default [0,0]. */
  at?: [number, number];
  align?: "left" | "center" | "right";
  /** Px between glyphs. Animatable. Default 0. */
  letterSpacing?: number;
  /** Line advance as a multiple of size. Default 1.2. */
  lineHeight?: number;
  /**
   * Px, > 0. Static. Shrink to fit: when a line would be wider than this at `size`, the node is laid
   * out at the largest smaller size at which every line fits (SPEC §18 "Fit"); read it back with
   * `value("<id>.fitSize")`.
   */
  maxWidth?: number;
}

/** A reusable scene: the same parts as a document, in their own namespace (SPEC §21). */
export interface ComponentDef {
  nodes: Node[];
  poses?: Record<string, Pose>;
  clips?: Record<string, Clip>;
  machine?: Machine;
  bindings?: Binding[];
  note?: string;
}

/** A private copy of a component. Has a group's transform, opacity, visible and clip; no children. */
export interface InstanceNode extends NodeBase {
  type: "instance";
  /** Key of `WispDoc.components`. */
  of: string;
  /**
   * Component input → constant, or (number/bool inputs) an expression in the parent's scope evaluated every step,
   * or (trigger inputs) a condition whose rising edge fires it, or (string inputs) a text template.
   */
  inputs?: Record<string, number | boolean | Expr>;
}

export type ShapeNode = PathNode | EllipseNode | RectNode;
export type Node = GroupNode | ShapeNode | EmitterNode | TextNode | InstanceNode;

export interface GradientStop {
  offset: number;
  color: Color;
}
export interface LinearGradient {
  type: "linear";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  stops: GradientStop[];
}
export interface RadialGradient {
  type: "radial";
  cx: number;
  cy: number;
  r: number;
  fx?: number;
  fy?: number;
  stops: GradientStop[];
}
/** Gradient coordinates are in the node's local space. */
export type Paint = Color | LinearGradient | RadialGradient;

export interface Stroke {
  color: Color;
  width: number;
  cap?: "butt" | "round" | "square";
  join?: "miter" | "round" | "bevel";
  dash?: number[];
  /** Offset into the dash pattern, px. Animatable. Default 0. */
  dashOffset?: number;
  /** Stroke trim, fractions of the path length (SPEC §3.3). Animatable. Defaults 0, 1, 0. */
  trimStart?: number;
  trimEnd?: number;
  trimOffset?: number;
}

// ─────────────────────────── Poses and clips ───────────────────────────

/** A partial set of property values. `$extends` names another pose to start from. */
export type Pose = { $extends?: string } & Record<PropPath, Value>;

export interface Keyframe {
  /** Seconds from clip start, 0..duration. */
  t: number;
  v: Value;
  /** Easing used to ARRIVE at this key from the previous one. Default "inOutSine". "hold" = jump at this key. */
  ease?: Ease;
}

/** Additive procedural oscillator. Time base is seconds since the state was entered (never wraps). */
export interface Osc {
  wave?: "sine" | "triangle" | "square" | "saw" | "noise";
  amp: number;
  /** Hz. */
  freq: number;
  /** 0..1 turns. */
  phase?: number;
  bias?: number;
}

export interface PoseKey {
  t: number;
  pose: string;
  ease?: Ease;
}

export interface ClipEvent {
  t: number;
  name: string;
  data?: unknown;
}

export interface Clip {
  /** Seconds, > 0. */
  duration: number;
  /** Default "loop". */
  loop?: "loop" | "once" | "pingpong";
  /** A constant value is shorthand for a single key. */
  tracks?: Record<PropPath, Keyframe[] | Value>;
  /** Pose keys expand to keyframes for every property in the pose. Explicit `tracks` win on conflict. */
  poses?: PoseKey[];
  /** Added on top of the track value (or the underlying value when there is no track). Numbers only. */
  osc?: Record<PropPath, Osc | Osc[]>;
  /** Fade oscillator amplitude in/out (seconds) at state entry / before a "once" clip ends. */
  oscEnvelope?: { in?: number; out?: number };
  events?: ClipEvent[];
  note?: string;
}

// ──────────────────────────── State machine ────────────────────────────

export type InputDef =
  | { type: "bool"; default?: boolean; note?: string }
  | { type: "number"; default?: number; min?: number; max?: number; /** Seconds: follow the set value with a critically damped spring. */ smooth?: number; note?: string }
  | { type: "trigger"; note?: string }
  /** Text set by the host or by actions; usable only as `${name}` in text templates (SPEC §20). */
  | { type: "string"; default?: string; maxLength?: number; note?: string };

export type Action =
  | { fire: string }
  /** For a string input the string is the literal value; otherwise a string is an expression. Keys may be `instance.input` (SPEC §21). */
  | { set: Record<string, number | boolean | Expr> }
  | { toggle: string }
  | { emit: string; data?: unknown };

export interface State {
  /** Clip to play. A state with neither clip, pose nor blend drives nothing ("rest"). */
  clip?: string;
  /** Hold a pose. */
  pose?: string;
  /** 1D blend between clips by a number input. */
  blend?: { input: string; clips: { clip: string; at: number }[] };
  /** Playback rate multiplier (number or expression). Default 1. */
  speed?: number | Expr;
  onEnter?: Action[];
  onExit?: Action[];
  note?: string;
}

export interface Transition {
  /** State name, list of names, or "*" for any state other than `to`. */
  from: string | string[];
  to: string;
  /** Condition expression. All of when/after/onDone that are present must hold. */
  when?: Expr;
  /** Seconds spent in the from-state; [min,max] picks a seeded random value on each state entry. */
  after?: number | [number, number];
  /** Fire when the from-state's "once" clip has finished. */
  onDone?: boolean;
  /** Crossfade seconds. Default 0.2. */
  duration?: number;
  /** Crossfade curve. Default "inOutSine". */
  ease?: Ease;
}

export interface Layer {
  name: string;
  /** "override" (default): driven properties replace what is below. "add": values are offsets added to what is below. */
  mode?: "override" | "add";
  initial: string;
  states: Record<string, State>;
  transitions?: Transition[];
}

export type PointerEventName = "pointerdown" | "pointerup" | "click" | "pointerenter" | "pointerleave" | "pointermove";

export interface Listener {
  /** A pointer event, or "event": an event emitted by a child instance (SPEC §21; delivered at the start of the next step). */
  on: PointerEventName | "event";
  /** For `on: "event"`: the child instance id (omit for any direct child) and the event name. */
  from?: string;
  name?: string;
  /** Node id to hit-test (the node and its descendants). Omitted = the whole artboard. */
  target?: string;
  /** Optional extra condition. */
  when?: Expr;
  do: Action[];
  /** After this listener runs, let listeners on targets behind it also receive the event. Default false. */
  pass?: boolean;
}

export interface Machine {
  inputs?: Record<string, InputDef>;
  layers: Layer[];
  listeners?: Listener[];
}

// ─────────────────────────────── Bindings ───────────────────────────────

export type SpringSpec = { stiffness: number; damping: number; mass?: number } | { smooth: number };

/** A property driven by an expression every frame, applied after the state machine. */
export interface Binding {
  target: PropPath;
  expr: Expr;
  /** Default "add": offset on top of the machine output. */
  mode?: "set" | "add" | "mul";
  /** 0..1 multiplier on the expression result (for "mul": lerp(1, expr, weight)). Default 1. */
  weight?: Expr;
  spring?: SpringSpec;
  clamp?: [number, number];
  /** "value" (default): apply the (spring-followed) expression value. "lag": apply spring − target, the follow-through offset; requires `spring`. */
  output?: "value" | "lag";
  /** Multiplier on the result before it is applied. Default 1. */
  gain?: number;
  note?: string;
}

// ───────────────────────────── Diagnostics ─────────────────────────────

export interface Diagnostic {
  severity: "error" | "warning" | "info";
  /** Stable code, e.g. "E101" (validation), "L201" (lint). */
  code: string;
  /** JSON pointer into the document, e.g. "/clips/cry/tracks/mouth.d/1". */
  path: string;
  message: string;
  /** How to fix it. Always present for errors. */
  hint?: string;
}

// ───────────────────────────── Display list ─────────────────────────────

/** Canvas setTransform order: [a, b, c, d, e, f]. */
export type Mat = [number, number, number, number, number, number];

/** Absolute, normalized path segments in local space. */
export type PathSeg = ["M", number, number] | ["L", number, number] | ["C", number, number, number, number, number, number] | ["Z"];

/** Non-premultiplied, components 0..1. */
export type RGBA = [number, number, number, number];

export type ResolvedPaint =
  | { type: "solid"; color: RGBA }
  | { type: "linear"; x1: number; y1: number; x2: number; y2: number; stops: { offset: number; color: RGBA }[] }
  | { type: "radial"; cx: number; cy: number; r: number; fx: number; fy: number; stops: { offset: number; color: RGBA }[] };

export interface ResolvedStroke {
  color: RGBA;
  width: number;
  cap: "butt" | "round" | "square";
  join: "miter" | "round" | "bevel";
  dash?: number[];
  dashOffset?: number;
}

export type DrawOp =
  | { op: "save" }
  | { op: "restore" }
  /** Intersect the clip region. Scoped by the enclosing save/restore. */
  | { op: "clip"; segs: PathSeg[]; transform: Mat; fillRule: "nonzero" | "evenodd" }
  | {
      op: "path";
      /** Source node id (particles: "<emitterId>#<n>"). */
      id: string;
      segs: PathSeg[];
      /** Present when the stroke is trimmed (SPEC §3.3): stroke along these segments instead of `segs`. */
      strokeSegs?: PathSeg[];
      transform: Mat;
      /** Effective opacity 0..1 (already multiplied down the tree). */
      opacity: number;
      fill?: ResolvedPaint;
      stroke?: ResolvedStroke;
      fillRule?: "nonzero" | "evenodd";
      shadow?: { color: RGBA; blur: number; x: number; y: number };
      blend?: string;
    };

export interface DisplayList {
  width: number;
  height: number;
  background: RGBA | null;
  ops: DrawOp[];
}

// ─────────────────────────────── Runtime ───────────────────────────────

export interface LayerStatus {
  state: string;
  /** Seconds since this state was entered. */
  time: number;
  /** Present while a crossfade is in progress. progress is 0..1 (eased). */
  transition?: { from: string; to: string; progress: number };
}

export type WispEvent =
  /** `source` is the path of the instance that emitted it (`"s1"`, `"tabs/t2"`); absent for the root. */
  | { type: "event"; name: string; data?: unknown; time: number; source?: string }
  | { type: "statechange"; layer: string; from: string; to: string; time: number }
  | { type: "input"; name: string; value: number | boolean | string; time: number };

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface InstanceOptions {
  /** PRNG seed. Default 1. Same doc + seed + input sequence ⇒ identical output. */
  seed?: number;
}

export interface WispInstance {
  readonly doc: WispDoc;
  /** Seconds since creation (sum of advance dt). */
  readonly time: number;
  /** Step the simulation. dt in seconds, ≥ 0. dt = 0 re-evaluates without moving time. */
  advance(dt: number): void;
  /** True when nothing can change until the host acts, so the frame loop may stop (SPEC §19). */
  readonly settled: boolean;
  /** Why the instance is not settled, as short sentences in a stable order; empty when settled. */
  awake(): string[];
  setInput(name: string, value: number | boolean | string): void;
  getInput(name: string): number | boolean | string | undefined;
  /** Current spring-followed value of a smoothed number input (optional, for inspection tools). */
  smoothedInput?(name: string): number | undefined;
  fire(trigger: string): void;
  /** Pointer in artboard coordinates. May lie outside the artboard. */
  pointerMove(x: number, y: number): void;
  pointerDown(x: number, y: number): void;
  pointerUp(x: number, y: number): void;
  /** The pointer left the tracking surface. */
  pointerLeave(): void;
  /** The system took the press away: clear `pointer.down` and the pressed set; no click, no movement (SPEC §5.3). */
  pointerCancel(): void;
  layer(name: string): LayerStatus | undefined;
  /** layer name → current state name. */
  states(): Record<string, string>;
  /** Jump a layer to a state with no crossfade (tools and tests). */
  forceState(layer: string, state: string): void;
  /** Subscribe; returns an unsubscribe function. */
  on(type: WispEvent["type"] | "*", cb: (e: WispEvent) => void): () => void;
  /** Result of the latest advance. */
  displayList(): DisplayList;
  /** Current resolved value of a property after layers and bindings. */
  value(path: PropPath): Value | undefined;
  /** World-space bounds of a node and its descendants (fill geometry), or null if nothing is drawn. */
  worldBounds(nodeId: string): Bounds | null;
  /** Node ids under the point, front-most first. */
  hitTest(x: number, y: number): string[];
}

export interface ParseResult {
  /** Present when there are no errors. Normalized: defaults filled, palette references kept. */
  doc?: WispDoc;
  diagnostics: Diagnostic[];
}

/** Public API of `src/core/index.ts`. */
export interface CoreApi {
  /** Parse JSON text or an object, validate, and return the document plus diagnostics. */
  parse(input: string | unknown): ParseResult;
  /** Motion-quality lints on a valid document. */
  lint(doc: WispDoc): Diagnostic[];
  createInstance(doc: WispDoc, opts?: InstanceOptions): WispInstance;
}
