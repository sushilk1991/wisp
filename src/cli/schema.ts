/**
 * The queryable authoring schema (SPEC §10, round 2 P1).
 *
 * One metadata table (owned by the CLI) drives both the human and --json
 * output of `wisp schema`. It mirrors the contract in src/core/types.ts,
 * the animatable-property lists the validator uses (src/core/props.ts),
 * the easing table (src/core/ease.ts) and the expression built-ins
 * (src/core/expr.ts); test/cli/schema.test.ts cross-checks it against
 * SPEC §3.1 / §11 / §12 so drift fails loudly.
 */

export const SCHEMA_VERSION = "0.2.2";

export interface KeyMeta {
  key: string;
  type: string;
  required?: boolean;
  default?: unknown;
  unit?: string;
  range?: string;
  animatable?: boolean;
  interpolation?: string;
  values?: string[];
  note?: string;
}
export interface TypeMeta {
  name: string;
  aliases?: string[];
  summary: string;
  keys: KeyMeta[];
}
export interface CodeMeta { code: string; meaning: string }

const K = (key: string, type: string, extra: Partial<KeyMeta> = {}): KeyMeta => ({ key, type, ...extra });
const ANIM = { animatable: true, interpolation: "linear" } as const;

const NODE_BASE: KeyMeta[] = [
  K("id", "string", { required: true, range: "/^[A-Za-z_][A-Za-z0-9_]*$/", note: "unique in the scope (document or component)" }),
  K("type", "string", { required: true, values: ["group", "path", "ellipse", "rect", "emitter", "text", "instance"] }),
  K("x", "number", { default: 0, unit: "px", ...ANIM, note: "translation offset from rest, parent space" }),
  K("y", "number", { default: 0, unit: "px", ...ANIM }),
  K("rotation", "number", { default: 0, unit: "degrees (clockwise)", ...ANIM }),
  K("scaleX", "number", { default: 1, ...ANIM }),
  K("scaleY", "number", { default: 1, ...ANIM }),
  K("scale", "number", { ...ANIM, note: "write-only alias in property paths: sets scaleX and scaleY" }),
  K("skewX", "number", { default: 0, unit: "degrees", ...ANIM }),
  K("origin", "[number, number]", { default: [0, 0], unit: "px", note: "rotation/scale/skew pivot in local space; not animatable" }),
  K("opacity", "number", { default: 1, range: "0..1", ...ANIM, note: "multiplies down the tree" }),
  K("visible", "boolean", { default: true, animatable: true, interpolation: "stepped (nearer key wins)" }),
  K("clip", "string", { note: "id of a shape node whose filled geometry clips this subtree" }),
  K("blend", "string", { note: "canvas composite mode, e.g. multiply, screen; static" }),
  K("note", "string", { note: "for agents/humans; ignored by the runtime" }),
];
const SHAPE_STYLE: KeyMeta[] = [
  K("fill", "Paint | null", { animatable: true, interpolation: "linear sRGB, solid colors only", note: "color string or gradient; null = no fill" }),
  K("stroke", "Stroke | null", { note: "see Stroke; stroke.color and stroke.width are animatable" }),
  K("fillRule", "string", { default: "nonzero", values: ["nonzero", "evenodd"] }),
  K("shadow", "{color, blur, x?, y?}", { unit: "px", note: "static; applied to the fill pass (stroke pass when no fill)" }),
];

export const TYPES: TypeMeta[] = [
  { name: "WispDoc", aliases: ["document", "doc"], summary: "the root document", keys: [
    K("wisp", "\"0.1\"", { required: true, note: "format version" }),
    K("name", "string", { required: true }),
    K("description", "string", { note: "what this animation is and how to drive it" }),
    K("artboard", "Artboard", { required: true }),
    K("palette", "Record<string, Color>", { note: "named colors, referenced as \"$name\"" }),
    K("components", "Record<string, ComponentDef>", { note: "reusable scenes placed by instance nodes (SPEC §21)" }),
    K("fonts", "Record<string, EmbeddedFont>", { note: "named embedded fonts for text nodes (0.2 preview)" }),
    K("nodes", "Node[]", { required: true, note: "draw order: first is furthest back" }),
    K("poses", "Record<string, Pose>"),
    K("clips", "Record<string, Clip>"),
    K("machine", "Machine"),
    K("bindings", "Binding[]"),
  ]},
  { name: "Artboard", summary: "the stage", keys: [
    K("width", "number", { required: true, unit: "px", range: "> 0" }),
    K("height", "number", { required: true, unit: "px", range: "> 0" }),
    K("background", "Color | null", { note: "null = transparent" }),
  ]},
  { name: "GroupNode", aliases: ["group"], summary: "a transformable container", keys: [...NODE_BASE, K("children", "Node[]", { required: true })] },
  { name: "ComponentDef", aliases: ["component", "components"], summary: "a reusable scene with its own namespace (SPEC §21)", keys: [
    K("nodes", "Node[]", { required: true, note: "component-local draw order; shares document palette and fonts" }),
    K("poses", "Record<string, Pose>"),
    K("clips", "Record<string, Clip>"),
    K("machine", "Machine"),
    K("bindings", "Binding[]"),
    K("note", "string"),
  ] },
  { name: "InstanceNode", aliases: ["instance"], summary: "a private copy of a component (SPEC §21)", keys: [
    ...NODE_BASE,
    K("of", "string", { required: true, note: "key of top-level components" }),
    K("inputs", "Record<string, number | boolean | Expr>", { note: "maps component inputs to constants, parent-scope expressions (number/bool), rising-edge conditions (trigger), or templates (string)" }),
  ] },
  { name: "PathNode", aliases: ["path"], summary: "an SVG path shape", keys: [...NODE_BASE, ...SHAPE_STYLE,
    K("d", "string", { required: true, animatable: true, interpolation: "morph (same normalized segment sequence)", note: "full SVG path grammar; engine normalizes to M/L/C/Z" })] },
  { name: "EllipseNode", aliases: ["ellipse", "circle"], summary: "an ellipse (r is expressed as rx=ry)", keys: [...NODE_BASE, ...SHAPE_STYLE,
    K("cx", "number", { default: 0, unit: "px", ...ANIM }), K("cy", "number", { default: 0, unit: "px", ...ANIM }),
    K("rx", "number", { required: true, unit: "px", range: ">= 0", ...ANIM, note: "horizontal radius; full width is 2*rx" }),
    K("ry", "number", { required: true, unit: "px", range: ">= 0", ...ANIM, note: "vertical radius; full height is 2*ry" })] },
  { name: "RectNode", aliases: ["rect"], summary: "a center-based rounded rectangle", keys: [...NODE_BASE, ...SHAPE_STYLE,
    K("cx", "number", { default: 0, unit: "px", ...ANIM }), K("cy", "number", { default: 0, unit: "px", ...ANIM }),
    K("width", "number", { required: true, unit: "px", range: ">= 0", ...ANIM }), K("height", "number", { required: true, unit: "px", range: ">= 0", ...ANIM }),
    K("radius", "number", { default: 0, unit: "px", ...ANIM, note: "corner radius" })] },
  { name: "TextNode", aliases: ["text"], summary: "text laid out as outlines from an embedded font (0.2 preview)", keys: [
    ...NODE_BASE.filter((key) => key.key !== "origin"), ...SHAPE_STYLE.filter((key) => key.key !== "fillRule"),
    K("origin", "[number, number]", { note: "transform pivot; defaults to at" }),
    K("text", "string", { required: true, note: "literal text, ${stringInput}, and numeric ${expr} or ${expr:N} templates; write $${ for a literal ${" }),
    K("font", "string", { required: true, note: "key in the document's fonts map" }),
    K("size", "number", { required: true, unit: "px per em", range: "> 0", ...ANIM }),
    K("at", "[number, number]", { default: [0, 0], unit: "px", note: "anchor at the first line's baseline" }),
    K("align", "string", { default: "left", values: ["left", "center", "right"] }),
    K("letterSpacing", "number", { default: 0, unit: "px", ...ANIM }),
    K("lineHeight", "number", { default: 1.2, note: "line advance as a multiple of size" }),
    K("maxWidth", "number", { unit: "px", range: "> 0", note: "shrink text to fit this width (static); read fitted size with value('<id>.fitSize')" })] },
  { name: "EmbeddedFont", aliases: ["font", "fonts"], summary: "a static TrueType font for text nodes", keys: [
    K("data", "string", { required: true, range: "up to 2 MiB decoded", note: "base64 TrueType font with glyf outlines; create a subset with wisp font embed" })] },
  { name: "EmitterNode", aliases: ["emitter"], summary: "a deterministic particle emitter", keys: [...NODE_BASE,
    K("particle", "PathNode | EllipseNode | RectNode (no id)", { required: true, note: "drawn once per particle, centered on it" }),
    K("rate", "number", { default: 0, unit: "particles/second", ...ANIM }),
    K("max", "number", { default: 64, note: "hard cap on live particles" }),
    K("life", "number | [number, number]", { required: true, unit: "seconds" }),
    K("speed", "number | [number, number]", { unit: "px/s" }),
    K("angle", "number | [number, number]", { unit: "degrees", note: "0 = +x, 90 = +y (down)" }),
    K("spawnX", "number | [number, number]", { unit: "px" }), K("spawnY", "number | [number, number]", { unit: "px" }),
    K("gravity", "[number, number]", { unit: "px/s^2" }),
    K("drag", "number", { note: "velocity damping per second; 0 = none" }),
    K("spin", "number | [number, number]", { unit: "degrees/second" }),
    K("scaleOverLife", "[number, number]", { default: [1, 1] }),
    K("opacityOverLife", "[number, number]", { default: [1, 0] }),
    K("colors", "Color[]", { note: "optional solid fill palette picked per particle at spawn (seeded), replacing particle.fill (SPEC §3.2)" })] },
  { name: "Stroke", aliases: ["stroke"], summary: "shape outline", keys: [
    K("color", "Color", { required: true, animatable: true, interpolation: "linear sRGB", note: "property path: <id>.stroke.color" }),
    K("width", "number", { required: true, unit: "px", ...ANIM, note: "property path: <id>.stroke.width; scales with the transform" }),
    K("cap", "string", { default: "butt", values: ["butt", "round", "square"] }),
    K("join", "string", { default: "miter", values: ["miter", "round", "bevel"] }),
    K("dash", "number[]", { unit: "px" }),
    K("dashOffset", "number", { default: 0, unit: "px", ...ANIM, note: "property path: <id>.stroke.dashOffset; offset into the dash pattern" }),
    K("trimStart", "number", { default: 0, range: "0..1", ...ANIM, note: "property path: <id>.stroke.trimStart; start fraction of path length (SPEC §3.3)" }),
    K("trimEnd", "number", { default: 1, range: "0..1", ...ANIM, note: "property path: <id>.stroke.trimEnd; end fraction of path length (SPEC §3.3)" }),
    K("trimOffset", "number", { default: 0, ...ANIM, note: "property path: <id>.stroke.trimOffset; phase offset wrapping around 1 (SPEC §3.3)" })] },
  { name: "LinearGradient", aliases: ["linear"], summary: "linear gradient paint (local space)", keys: [
    K("type", "\"linear\"", { required: true }),
    K("x1", "number", { required: true, unit: "px", ...ANIM }), K("y1", "number", { required: true, unit: "px", ...ANIM }),
    K("x2", "number", { required: true, unit: "px", ...ANIM }), K("y2", "number", { required: true, unit: "px", ...ANIM }),
    K("stops", "GradientStop[]", { required: true })] },
  { name: "RadialGradient", aliases: ["radial"], summary: "radial gradient paint (local space)", keys: [
    K("type", "\"radial\"", { required: true }),
    K("cx", "number", { required: true, unit: "px", ...ANIM }), K("cy", "number", { required: true, unit: "px", ...ANIM }), K("r", "number", { required: true, unit: "px", ...ANIM }),
    K("fx", "number", { unit: "px", ...ANIM, note: "focal x; default cx" }), K("fy", "number", { unit: "px", ...ANIM, note: "focal y; default cy" }),
    K("stops", "GradientStop[]", { required: true })] },
  { name: "GradientStop", summary: "one gradient stop", keys: [
    K("offset", "number", { required: true, range: "0..1", ...ANIM }),
    K("color", "Color", { required: true, animatable: true, interpolation: "linear sRGB" })] },
  { name: "Pose", aliases: ["pose"], summary: "a partial set of property values", keys: [
    K("$extends", "string", { note: "another pose to start from" }),
    K("<propPath>", "number | string | boolean", { note: "e.g. \"head.rotation\": 8" })] },
  { name: "Clip", aliases: ["clip"], summary: "a timeline of tracks, pose keys and oscillators", keys: [
    K("duration", "number", { required: true, unit: "seconds", range: "> 0" }),
    K("loop", "string", { default: "loop", values: ["loop", "once", "pingpong"] }),
    K("tracks", "Record<PropPath, Keyframe[] | Value>", { note: "a bare value is a constant track" }),
    K("poses", "PoseKey[]"),
    K("osc", "Record<PropPath, Osc | Osc[]>", { note: "additive oscillators, numeric properties only" }),
    K("oscEnvelope", "{in?, out?}", { unit: "seconds", note: "ramp oscillator amplitude in/out" }),
    K("events", "ClipEvent[]"), K("note", "string")] },
  { name: "Keyframe", aliases: ["keyframe"], summary: "one track key", keys: [
    K("t", "number", { required: true, unit: "seconds", range: "0..duration" }),
    K("v", "number | string | boolean", { required: true }),
    K("ease", "Ease", { default: "inOutSine", note: "easing used to ARRIVE at this key; \"hold\" jumps at the key" })] },
  { name: "PoseKey", summary: "a pose placed on a clip timeline", keys: [
    K("t", "number", { required: true, unit: "seconds" }), K("pose", "string", { required: true }), K("ease", "Ease", { default: "inOutSine" })] },
  { name: "Osc", aliases: ["oscillator"], summary: "an additive procedural oscillator", keys: [
    K("wave", "string", { default: "sine", values: ["sine", "triangle", "square", "saw", "noise"] }),
    K("amp", "number", { required: true }), K("freq", "number", { required: true, unit: "Hz" }),
    K("phase", "number", { default: 0, unit: "turns", range: "0..1" }), K("bias", "number", { default: 0 })] },
  { name: "ClipEvent", summary: "an event emitted when clip playback crosses t", keys: [
    K("t", "number", { required: true, unit: "seconds" }), K("name", "string", { required: true }), K("data", "unknown")] },
  { name: "Machine", summary: "inputs, layers and pointer listeners", keys: [
    K("inputs", "Record<string, InputDef>"), K("layers", "Layer[]", { required: true, note: "evaluated in order" }), K("listeners", "Listener[]")] },
  { name: "InputDef", aliases: ["input"], summary: "a host-driveable input", keys: [
    K("type", "string", { required: true, values: ["bool", "number", "trigger", "string"] }),
    K("default", "number | boolean | string", { note: "bool/number/string" }),
    K("min", "number", { note: "number only: clamp lower bound" }), K("max", "number", { note: "number only: clamp upper bound" }),
    K("smooth", "number", { unit: "seconds", note: "number only: spring-followed value for expressions and blends; getInput returns the target" }),
    K("maxLength", "number", { default: 256, range: "1..4096", unit: "code points", note: "string only: longer values are cut at a code-point boundary after control chars are stripped" }),
    K("note", "string")] },
  { name: "Layer", summary: "one always-in-exactly-one-state animation layer", keys: [
    K("name", "string", { required: true }),
    K("mode", "string", { default: "override", values: ["override", "add"], note: "add: state values are offsets (numeric only)" }),
    K("initial", "string", { required: true, note: "initial state name" }),
    K("states", "Record<string, State>", { required: true }), K("transitions", "Transition[]", { note: "evaluated in array order" })] },
  { name: "State", aliases: ["state"], summary: "what a layer plays while in a state", keys: [
    K("clip", "string", { note: "clip name" }), K("pose", "string", { note: "pose to hold" }),
    K("blend", "{input, clips: [{clip, at}]}", { note: "1D blend between clips by a number input" }),
    K("speed", "number | Expr", { default: 1 }), K("onEnter", "Action[]"), K("onExit", "Action[]"), K("note", "string")] },
  { name: "Transition", aliases: ["transition"], summary: "an edge between states", keys: [
    K("from", "string | string[]", { required: true, note: "\"*\" = any state other than `to`" }),
    K("to", "string", { required: true }),
    K("when", "Expr", { note: "all present conditions must hold; at least one of when/after/onDone is required" }),
    K("after", "number | [number, number]", { unit: "seconds", note: "time in from-state; range = seeded random per entry" }),
    K("onDone", "boolean", { note: "fire when the from-state's once clip finished" }),
    K("duration", "number", { default: 0.2, unit: "seconds", note: "crossfade" }),
    K("ease", "Ease", { default: "inOutSine", note: "crossfade curve" })] },
  { name: "Listener", aliases: ["listener"], summary: "a pointer interaction or child component event listener", keys: [
    K("on", "string", { required: true, values: ["pointerdown", "pointerup", "click", "pointerenter", "pointerleave", "pointermove", "event"] }),
    K("from", "string", { note: "for on: \"event\": direct child instance id; omit to hear any direct child" }),
    K("name", "string", { note: "for on: \"event\": event name emitted by the child (required)" }),
    K("target", "string", { note: "for pointer events: node id to hit-test; omitted = whole artboard" }),
    K("when", "Expr", { note: "optional extra condition" }),
    K("do", "Action[]", { required: true }),
    K("pass", "boolean", { default: false, note: "for pointer events: let listeners under this one also run" })] },
  { name: "SimStep", aliases: ["sim", "step"], summary: "a scripted simulation step (SPEC §10)", keys: [
    K("at", "number", { required: true, unit: "seconds" }),
    K("pointer", "[number, number] | null", { note: "move to artboard coordinates, or leave with null" }),
    K("down", "[number, number]"),
    K("up", "[number, number]"),
    K("cancel", "true", { note: "cancel the current press without moving the pointer or firing listeners" }),
    K("click", "[number, number]", { note: "queue down and up at the same point" }),
    K("set", "Record<string, number | boolean | string>"),
    K("fire", "string", { note: "trigger name" }),
    K("expect", "object", { note: "states, values, drawn, notDrawn, bounds, events and settled" }),
    K("snapshot", "string", { note: "relative PNG destination inside the sim output directory" })] },
  { name: "Action", aliases: ["action"], summary: "what onEnter/onExit/listeners can do (exactly one key)", keys: [
    K("fire", "string", { note: "{fire: triggerName} or {fire: \"instance.trigger\"}" }),
    K("set", "Record<string, number | boolean | Expr>", { note: "{set: {input: value}}; keys may be \"instance.input\"; literal string for string inputs, else expression; visible next step" }),
    K("toggle", "string", { note: "{toggle: boolInputName} or {toggle: \"instance.boolInput\"}" }),
    K("emit", "string", { note: "{emit: eventName, data?}" })] },
  { name: "Binding", aliases: ["binding"], summary: "a property driven by an expression every frame", keys: [
    K("target", "PropPath", { required: true }), K("expr", "Expr", { required: true }),
    K("mode", "string", { default: "add", values: ["set", "add", "mul"] }),
    K("weight", "Expr", { default: "1", range: "0..1", note: "multiplier on the result" }),
    K("spring", "SpringSpec", { note: "{stiffness, damping, mass?} or {smooth: seconds}" }),
    K("output", "string", { default: "value", values: ["value", "lag"], note: "lag = spring - target (requires spring); follow-through" }),
    K("gain", "number", { note: "scales a lag output" }),
    K("clamp", "[number, number]"), K("note", "string")] },
  { name: "SpringSpec", aliases: ["spring"], summary: "spring parameters for a binding", keys: [
    K("stiffness", "number", { note: "with damping: force constant" }), K("damping", "number"), K("mass", "number", { default: 1 }),
    K("smooth", "number", { unit: "seconds", note: "alternative form: critically damped, ~63% in T seconds" })] },
];

export const EASINGS = [
  "linear", "hold",
  "inSine", "outSine", "inOutSine",
  "inQuad", "outQuad", "inOutQuad",
  "inCubic", "outCubic", "inOutCubic",
  "inQuart", "outQuart", "inOutQuart",
  "inExpo", "outExpo", "inOutExpo",
  "inBack", "outBack", "inOutBack",
  "inElastic", "outElastic", "inOutElastic",
  "inBounce", "outBounce", "inOutBounce",
];
export const POINTER_EVENTS = ["pointerdown", "pointerup", "click", "pointerenter", "pointerleave", "pointermove"];
export const ACTION_KINDS = [
  { kind: "fire", shape: "{fire: string}", meaning: "fire a trigger input" },
  { kind: "set", shape: "{set: {input: value | Expr}}", meaning: "set inputs (visible next step)" },
  { kind: "toggle", shape: "{toggle: string}", meaning: "toggle a bool input" },
  { kind: "emit", shape: "{emit: string, data?: unknown}", meaning: "emit a host event" },
];
export const EXPRESSION_NAMES = [
  "time (seconds)", "dt (seconds)",
  "pointer.x", "pointer.y",
  "pointer.present (true from the first pointer event until pointerLeave)",
  "pointer.inside (present AND within the artboard rectangle)",
  "pointer.down", "pointer.vx", "pointer.vy",
  "pointer.speed (px/s, smoothed)", "pointer.idle (seconds since last move)",
  "state.time (transitions only)", "state.loops (transitions only)", "state.done (transitions only)",
  "<inputName> (any declared input)",
];
export const EXPRESSION_FUNCTIONS = [
  { name: "min(a, b, ...)", argTypes: ["number..."] }, { name: "max(a, b, ...)", argTypes: ["number..."] },
  { name: "clamp(x, lo, hi)", argTypes: ["number", "number", "number"] },
  { name: "abs(x)", argTypes: ["number"] }, { name: "sign(x)", argTypes: ["number"] },
  { name: "floor(x)", argTypes: ["number"] }, { name: "ceil(x)", argTypes: ["number"] }, { name: "round(x)", argTypes: ["number"] },
  { name: "sqrt(x)", argTypes: ["number"] }, { name: "pow(a, b)", argTypes: ["number", "number"] },
  { name: "sin(x)", argTypes: ["number (radians)"] }, { name: "cos(x)", argTypes: ["number (radians)"] }, { name: "tan(x)", argTypes: ["number (radians)"] },
  { name: "atan2(y, x)", argTypes: ["number", "number"] },
  { name: "deg(radians)", argTypes: ["number"] }, { name: "rad(degrees)", argTypes: ["number"] },
  { name: "lerp(a, b, t)", argTypes: ["number", "number", "number"] },
  { name: "map(x, a, b, c, d)", argTypes: ["number x5"], },
  { name: "smoothstep(e0, e1, x)", argTypes: ["number", "number", "number"] },
  { name: "step(edge, x)", argTypes: ["number", "number"] },
  { name: "dist(x1, y1, x2, y2)", argTypes: ["number x4"] },
  { name: "noise(x)", argTypes: ["number"], },
  { name: "is(\"layer\", \"state\")", argTypes: ["string", "string"] },
  { name: "mix(\"layer\", \"state\")", argTypes: ["string", "string"] },
  { name: "wx(\"node\")", argTypes: ["string"] }, { name: "wy(\"node\")", argTypes: ["string"] },
  { name: "lookX(\"node\", maxOffset, falloff)", argTypes: ["string", "number (px)", "number (px)"] },
  { name: "lookY(\"node\", maxOffset, falloff)", argTypes: ["string", "number (px)", "number (px)"] },
  { name: "aimX(\"node\", targetX, targetY, maxOffset, falloff)", argTypes: ["string", "number (px)", "number (px)", "number (px)", "number (px)"] },
  { name: "aimY(\"node\", targetX, targetY, maxOffset, falloff)", argTypes: ["string", "number (px)", "number (px)", "number (px)", "number (px)"] },
  { name: "prop(\"node.prop\")", argTypes: ["string"] },
  { name: "rand()", argTypes: [], note: "actions only (E151 elsewhere); seeded uniform [0,1)" },
];
/** SPEC §17 engine limits. */
export const LIMITS = [
  { name: "document size", value: "8 MiB of JSON", beyond: "E170" },
  { name: "nodes", value: "20,000", beyond: "E170" },
  { name: "tree depth", value: "64", beyond: "E170" },
  { name: "path segments per shape / total", value: "20,000 / 400,000", beyond: "E170" },
  { name: "keyframes per track", value: "10,000", beyond: "E170" },
  { name: "expression length / nesting depth", value: "4,000 characters / 64", beyond: "E150" },
  { name: "layers / states per layer / transitions per layer", value: "64 / 256 / 2,048", beyond: "E170" },
  { name: "emitter max", value: "clamped to 2,000", beyond: "clamp" },
  { name: "particles spawned per emitter per step", value: "at most max, excess credit discarded arithmetically", beyond: "clamp" },
  { name: "numbers", value: "finite; magnitude <= 1e9 for geometry and time", beyond: "E103" },
  { name: "string inputs / length", value: "64 / maxLength <= 4,096 code points", beyond: "E170 / cut" },
  { name: "component instances after expansion / nesting depth", value: "1,000 (their nodes count toward the node limit) / 4", beyond: "E170 / E191" },
];

export const COLOR_FORMATS = ["#rgb", "#rrggbb", "#rrggbbaa", "rgb(r, g, b)", "rgba(r, g, b, a)", "$paletteName"];

export const ERRORS: CodeMeta[] = [
  { code: "E100", meaning: "not JSON / wrong root type" },
  { code: "E101", meaning: "missing or wrong wisp version" },
  { code: "E102", meaning: "unknown key (lists allowed keys and closest match)" },
  { code: "E103", meaning: "wrong type" },
  { code: "E110", meaning: "duplicate node id" },
  { code: "E111", meaning: "invalid id" },
  { code: "E112", meaning: "unknown node id reference" },
  { code: "E113", meaning: "unknown palette color" },
  { code: "E114", meaning: "invalid color" },
  { code: "E115", meaning: "invalid path data (with offset)" },
  { code: "E120", meaning: "unknown or static property in a path" },
  { code: "E121", meaning: "value type does not match property" },
  { code: "E130", meaning: "path morph structure mismatch inside a clip" },
  { code: "E131", meaning: "keyframes out of order or outside 0..duration" },
  { code: "E132", meaning: "unknown easing" },
  { code: "E133", meaning: "unknown pose" },
  { code: "E135", meaning: "path morph mismatch across transition-joined states or blend clips" },
  { code: "E136", meaning: "(warning) clips of one blend drive different property sets" },
  { code: "E137", meaning: "transition-joined states need different paint kinds or gradient stop counts" },
  { code: "E140", meaning: "unknown clip" },
  { code: "E141", meaning: "unknown state" },
  { code: "E142", meaning: "unknown layer" },
  { code: "E143", meaning: "unknown input" },
  { code: "E144", meaning: "wrong input type for the action" },
  { code: "E145", meaning: "transition with no condition" },
  { code: "E146", meaning: "non-numeric property in an add layer or oscillator" },
  { code: "E147", meaning: "onDone where no from-state plays a once clip" },
  { code: "E148", meaning: "listener target is an emitter" },
  { code: "E150", meaning: "expression parse error (with column)" },
  { code: "E151", meaning: "rand() used outside an action" },
  { code: "E152", meaning: "unknown name or function in an expression" },
  { code: "E160", meaning: "binding target is not numeric" },
  { code: "E170", meaning: "engine limit exceeded (SPEC §17: size, nodes, depth, segments, keyframes, layers/states/transitions)" },
  { code: "E180", meaning: "(text preview) the text node references a missing embedded font" },
  { code: "E181", meaning: "(text preview) malformed, unsupported, or oversized embedded font" },
  { code: "E182", meaning: "(text preview) a string input used in a numeric expression" },
  { code: "E190", meaning: "(components) unknown component in `of`" },
  { code: "E191", meaning: "(components) nested in a cycle or deeper than 4" },
  { code: "E192", meaning: "(components) unknown or wrongly typed input on an instance" },
  { code: "E193", meaning: "(components) something outside an instance targets a node inside it" },
];
export const LINTS: CodeMeta[] = [
  { code: "L201", meaning: "looping clip track ends where it did not start (loop seam)" },
  { code: "L202", meaning: "keyframe segment under 2 frames at 60 fps (unless hold)" },
  { code: "L203", meaning: "zero-duration transition between different values (pop)" },
  { code: "L204", meaning: "unreachable or dead-end state" },
  { code: "L205", meaning: "input/clip/pose/trigger defined but never used" },
  { code: "L206", meaning: "pointer binding with no spring (mechanical motion)" },
  { code: "L207", meaning: "opacity/scale key outside a sensible range" },
  { code: "L208", meaning: "emitter can exceed max at its highest rate" },
  { code: "L209", meaning: "node drawn entirely outside the artboard at rest, with nothing able to move it in" },
  { code: "L210", meaning: "(sim) a pop: a per-frame change above the limit (rotation 14°, position 16 px, scale 0.25, opacity 0.4) that is also more than 2.5× the neighbouring frames" },
  { code: "L211", meaning: "document has no always-on life: no initial looping clip/oscillator and no bindings (info, once per doc)" },
  { code: "L212", meaning: "binding reads wx/wy/look of a node it moves, with no spring" },
  { code: "L213", meaning: "transitions can chase each other forever" },
  { code: "L214", meaning: "shape can never be seen: transparent paint, zero area, or hidden with nothing animating visible/opacity (CLI lint)" },
  { code: "L215", meaning: "(text preview) a character has no glyph in the node's font" },
  { code: "L216", meaning: "(string input) text node shows a string input but its font does not cover printable ASCII" },
  { code: "L217", meaning: "(components) a component defined in components is never placed" },
  { code: "L218", meaning: "blend on a group or an instance has no effect; put blend on the shapes inside" },
];

export interface SchemaOutput {
  schemaVersion: string;
  types: TypeMeta[];
  colorFormats: string[];
  easings: string[];
  pointerEvents: string[];
  actions: typeof ACTION_KINDS;
  expressionNames: string[];
  expressionFunctions: typeof EXPRESSION_FUNCTIONS;
  errors: CodeMeta[];
  lints: CodeMeta[];
  limits: typeof LIMITS;
  counts: { properties: number; animatable: number; codes: number; types: number };
}

const includesCI = (s: string, q: string) => s.toLowerCase().includes(q.toLowerCase());

export function buildSchema(opts: { type?: string; search?: string; animatableOnly?: boolean } = {}): SchemaOutput {
  const q = opts.search?.trim();
  let types = TYPES;
  if (opts.type) {
    const t = opts.type.toLowerCase();
    types = types.filter((x) => x.name.toLowerCase() === t || (x.aliases ?? []).some((a) => a.toLowerCase() === t));
  }
  if (opts.animatableOnly) {
    types = types.map((x) => ({ ...x, keys: x.keys.filter((k) => k.animatable) })).filter((x) => x.keys.length > 0);
  }
  if (q) {
    types = types
      .map((x) => ({ ...x, keys: x.keys.filter((k) => includesCI(`${x.name}.${k.key} ${k.type} ${k.note ?? ""}`, q)) }))
      .filter((x) => x.keys.length > 0 || includesCI(x.name, q));
  }
  const filtList = <T,>(arr: T[], text: (v: T) => string): T[] => (q ? arr.filter((v) => includesCI(text(v), q)) : arr);
  const allProps = TYPES.flatMap((t) => t.keys);
  return {
    schemaVersion: SCHEMA_VERSION,
    types,
    colorFormats: COLOR_FORMATS,
    easings: filtList(EASINGS, (v) => v),
    pointerEvents: filtList(POINTER_EVENTS, (v) => v),
    actions: filtList(ACTION_KINDS, (v) => `${v.kind} ${v.meaning}`),
    expressionNames: filtList(EXPRESSION_NAMES, (v) => v),
    expressionFunctions: filtList(EXPRESSION_FUNCTIONS, (v) => v.name),
    limits: filtList(LIMITS, (v) => `${v.name} ${v.value}`),
    errors: filtList(ERRORS, (v) => `${v.code} ${v.meaning}`),
    lints: filtList(LINTS, (v) => `${v.code} ${v.meaning}`),
    counts: {
      properties: allProps.length,
      animatable: allProps.filter((k) => k.animatable).length,
      codes: ERRORS.length + LINTS.length,
      types: TYPES.length,
    },
  };
}
