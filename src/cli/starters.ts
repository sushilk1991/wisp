/**
 * `wisp new <name> --kind <kind> [--palette <mood>]`: small documents that already look finished.
 *
 * A model improves a good thing more reliably than it invents one, so each starter is a complete,
 * working piece in the house look: a palette with roles, gradient shading lit from the upper left,
 * a ground shadow that reacts, and motion with anticipation, overshoot and follow-through. Every
 * colour is a `$role` reference, so recolouring is an edit to `palette` and nothing else.
 *
 * Each starter passes `wisp check --strict` as written (test/cli/new-starters.test.ts).
 */
import type { WispDoc } from "../core/types.ts";

export const STARTER_KINDS = ["character", "icon", "scene"] as const;
export type StarterKind = (typeof STARTER_KINDS)[number];

/**
 * Palettes by role. `ground` is the artboard, `glow` the soft backdrop behind the subject,
 * `surface` a card or button face, `body` / `shade` / `light` the subject's mid, shadow and lit
 * tones, `accent` the one colour that pops (and `accentLight` its lit tone), `ink` the darkest
 * tone for eyes, lines and marks. `mute` is ink at about 45% (an unselected icon, secondary marks); `shadow`, `line` and `blush` are
 * ink or accent with alpha.
 */
export const PALETTES = {
  fresh: { ground: "#EEF6F4", glow: "#D6EFE9", surface: "#FFFFFF", body: "#4DBFB0", shade: "#2A8F8A", light: "#B5EDE1", accent: "#FF8A65", accentLight: "#FFC4A8", ink: "#17363B", mute: "#17363B73", shadow: "#17363B24", line: "#17363B1F", blush: "#FFB59CE6" },
  calm: { ground: "#F3F4EC", glow: "#E2EBD7", surface: "#FFFFFF", body: "#8DBB93", shade: "#5B916E", light: "#D5EDD2", accent: "#F4A261", accentLight: "#FBD3A6", ink: "#26392F", mute: "#26392F73", shadow: "#26392F24", line: "#26392F1F", blush: "#F9C29AE6" },
  warm: { ground: "#FFF4EA", glow: "#FFE4CE", surface: "#FFFFFF", body: "#FF8E6B", shade: "#E25A45", light: "#FFCDB3", accent: "#FFC53D", accentLight: "#FFE49A", ink: "#3B2233", mute: "#3B223373", shadow: "#3B223324", line: "#3B22331F", blush: "#E25A4573" },
  berry: { ground: "#F8F1FB", glow: "#ECDDF8", surface: "#FFFFFF", body: "#A77BF3", shade: "#7B4FD1", light: "#DDCBFF", accent: "#FF5F8F", accentLight: "#FFA3BE", ink: "#2C1D45", mute: "#2C1D4573", shadow: "#2C1D4524", line: "#2C1D451F", blush: "#FF8FB4D9" },
  night: { ground: "#14161F", glow: "#1F2440", surface: "#2E3450", body: "#7C8CFF", shade: "#4B57D6", light: "#BFC7FF", accent: "#FF7AA8", accentLight: "#FFB3CC", ink: "#0F1120", mute: "#EEF0FF80", shadow: "#00000066", line: "#EEF0FF2E", blush: "#FF9EC0CC" },
} as const;
export type PaletteName = keyof typeof PALETTES;
export const PALETTE_NAMES = Object.keys(PALETTES) as PaletteName[];

/** The palette each kind looks best in when none is asked for. */
export const DEFAULT_PALETTE: Record<StarterKind, PaletteName> = { character: "fresh", icon: "warm", scene: "calm" };

export const STARTER_SUMMARY: Record<StarterKind, string> = {
  character: "a creature that breathes, blinks, watches the pointer and hops when pressed",
  icon: "a favourite (star) button: dips while pressed, pops with overshoot, ring, rays and sparks, a calm off",
  scene: "a spot illustration for an empty state (photo cards and an add badge): staggered entrance, floating idle, pointer depth, a tap reaction",
};

interface Starter { doc: WispDoc; sim: unknown }

const stop = (offset: number, color: string) => ({ offset, color });
const radial = (cx: number, cy: number, r: number, stops: ReturnType<typeof stop>[]) => ({ type: "radial", cx, cy, r, stops });
const linear = (x1: number, y1: number, x2: number, y2: number, stops: ReturnType<typeof stop>[]) => ({ type: "linear", x1, y1, x2, y2, stops });
/** A four-point sparkle centred on 0,0 with radius r. */
const sparkle = (r: number) => { const k = +(r * 0.28).toFixed(2); return `M0 ${-r} Q${k} ${-k} ${r} 0 Q${k} ${k} 0 ${r} Q${-k} ${k} ${-r} 0 Q${-k} ${-k} 0 ${-r} Z`; };

/* ------------------------------------------------------------------ character */

function character(name: string): Starter {
  const eye = (side: "L" | "R") => {
    const cx = side === "L" ? 137 : 183, cy = 178;
    return { id: `eye${side}`, type: "group", origin: [cx, cy], children: [
      { id: `eyeWhite${side}`, type: "ellipse", cx, cy, rx: 15, ry: 17, fill: "#FFFFFF" },
      { id: `pupil${side}`, type: "group", origin: [cx, cy], clip: `eyeWhite${side}`, children: [
        { id: `iris${side}`, type: "ellipse", cx, cy: cy + 1, rx: 9, ry: 10, fill: "$ink" },
        { id: `glint${side}`, type: "ellipse", cx: cx - 3.5, cy: cy - 3.5, rx: 3.4, ry: 3.8, fill: "#FFFFFF" },
        { id: `glintSmall${side}`, type: "ellipse", cx: cx + 3.5, cy: cy + 5, rx: 1.5, ry: 1.5, fill: "#FFFFFFCC" },
      ] },
    ] };
  };
  const doc = {
    wisp: "0.1",
    name,
    description: "A round sprout creature. It breathes, blinks, watches the pointer and hops with a burst of sparkles when pressed. Host: fire `tap` to make it hop (pressing the creature fires it too); it emits `hopped` at take-off. Recolour by editing `palette`; every colour is a role. This is the starter creature, the same for everyone: redraw it as your own before shipping, and rewrite this description.",
    artboard: { width: 320, height: 320, background: "$ground" },
    palette: {},
    nodes: [
      { id: "glow", type: "ellipse", cx: 160, cy: 172, rx: 132, ry: 132, fill: radial(160, 172, 132, [stop(0, "$glow"), stop(0.6, "$glow"), stop(1, "$ground")]) },
      { id: "dotA", type: "ellipse", cx: 58, cy: 96, rx: 6, ry: 6, fill: "$accent" },
      { id: "dotB", type: "ellipse", cx: 266, cy: 232, rx: 4, ry: 4, fill: "$light" },
      { id: "ringA", type: "ellipse", cx: 264, cy: 112, rx: 7, ry: 7, fill: null, stroke: { color: "$body", width: 3 } },
      { id: "sparkA", type: "path", x: 62, y: 222, d: sparkle(8), fill: "$accentLight" },
      { id: "shadow", type: "ellipse", origin: [160, 270], cx: 160, cy: 270, rx: 64, ry: 9, fill: "$shadow" },
      { id: "buddy", type: "group", origin: [160, 268], children: [
        { id: "footL", type: "ellipse", cx: 136, cy: 264, rx: 18, ry: 9, fill: "$shade" },
        { id: "footR", type: "ellipse", cx: 184, cy: 264, rx: 18, ry: 9, fill: "$shade" },
        { id: "body", type: "group", origin: [160, 264], children: [
          { id: "armL", type: "ellipse", origin: [100, 190], cx: 94, cy: 204, rx: 11, ry: 19, rotation: 16, fill: "$shade" },
          { id: "armR", type: "ellipse", origin: [220, 190], cx: 226, cy: 204, rx: 11, ry: 19, rotation: -16, fill: "$shade" },
          { id: "torso", type: "path", d: "M160 104 C206 104 230 150 230 198 C230 242 200 264 160 264 C120 264 90 242 90 198 C90 150 114 104 160 104 Z",
            fill: radial(134, 146, 150, [stop(0, "$light"), stop(0.45, "$body"), stop(1, "$shade")]) },
          { id: "belly", type: "ellipse", cx: 160, cy: 226, rx: 38, ry: 29, fill: radial(152, 214, 44, [stop(0, "#FFFFFF"), stop(1, "$light")]), opacity: 0.85 },
          { id: "shine", type: "ellipse", origin: [124, 136], cx: 124, cy: 136, rx: 17, ry: 9, rotation: -32, fill: "#FFFFFF66" },
          { id: "face", type: "group", origin: [160, 182], children: [
            eye("L"), eye("R"),
            { id: "cheekL", type: "ellipse", cx: 116, cy: 199, rx: 9, ry: 6, fill: "$blush" },
            { id: "cheekR", type: "ellipse", cx: 204, cy: 199, rx: 9, ry: 6, fill: "$blush" },
            { id: "mouth", type: "path", origin: [160, 198], d: "M151 196 Q160 205 169 196", fill: null, stroke: { color: "$ink", width: 3.2, cap: "round" } },
          ] },
          { id: "sprout", type: "group", origin: [160, 106], children: [
            { id: "stem", type: "path", d: "M160 108 Q158 96 161 86", fill: null, stroke: { color: "$shade", width: 4, cap: "round" } },
            { id: "leafL", type: "path", d: "M161 88 C150 90 138 84 134 72 C146 68 158 74 161 88 Z", fill: "$accent" },
            { id: "leafR", type: "path", d: "M161 88 C166 76 178 70 190 74 C188 86 176 92 161 88 Z", fill: "$accentLight" },
          ] },
        ] },
      ] },
      { id: "sparkles", type: "emitter", x: 160, y: 118, particle: { type: "path", d: sparkle(10), fill: "$accent" },
        colors: ["$accent", "$accentLight", "#FFFFFF"], rate: 0, max: 48, life: [0.5, 0.8], speed: [150, 260], angle: [205, 335],
        spawnX: [-40, 40], gravity: [0, 300], spin: [-180, 180], scaleOverLife: [1, 0.4], opacityOverLife: [1, 0] },
    ],
    clips: {
      breathe: { duration: 3, loop: "loop", note: "Inhale is ~42% of the cycle; the face and sprout peak later than the body: that lag is the life.",
        tracks: {
          "body.scaleY": [{ t: 0, v: 1 }, { t: 1.26, v: 1.03 }, { t: 3, v: 1 }],
          "body.scaleX": [{ t: 0, v: 1 }, { t: 1.26, v: 0.985 }, { t: 3, v: 1 }],
          "face.y": [{ t: 0, v: 0 }, { t: 1.38, v: -1.5 }, { t: 3, v: 0 }],
          "sprout.rotation": [{ t: 0, v: -2 }, { t: 1.5, v: 3 }, { t: 3, v: -2 }],
          "armL.rotation": [{ t: 0, v: 16 }, { t: 1.4, v: 20 }, { t: 3, v: 16 }],
          "armR.rotation": [{ t: 0, v: -16 }, { t: 1.4, v: -20 }, { t: 3, v: -16 }],
        },
        osc: {
          "dotA.y": { amp: 5, freq: 0.22 }, "dotB.y": { amp: 4, freq: 0.3, phase: 0.4 },
          "ringA.y": { amp: 6, freq: 0.18, phase: 0.7 }, "sparkA.rotation": { amp: 14, freq: 0.16, phase: 0.2 },
        } },
      hop: { duration: 0.9, loop: "once", events: [{ t: 0.12, name: "hopped" }],
        note: "Squash down (anticipation), stretch up, land, squash, settle. scaleX x scaleY stays near 1.",
        tracks: {
          "buddy.y": [{ t: 0, v: 0 }, { t: 0.12, v: 5 }, { t: 0.36, v: -48, ease: "outQuad" }, { t: 0.56, v: 0, ease: "inQuad" }, { t: 0.9, v: 0 }],
          "body.scaleY": [{ t: 0, v: 1 }, { t: 0.12, v: 0.84, ease: "outQuad" }, { t: 0.26, v: 1.1, ease: "outQuad" }, { t: 0.5, v: 1.02 }, { t: 0.6, v: 0.9, ease: "outQuad" }, { t: 0.76, v: 1.03, ease: "outBack" }, { t: 0.9, v: 1 }],
          "body.scaleX": [{ t: 0, v: 1 }, { t: 0.12, v: 1.14, ease: "outQuad" }, { t: 0.26, v: 0.93, ease: "outQuad" }, { t: 0.5, v: 0.99 }, { t: 0.6, v: 1.09, ease: "outQuad" }, { t: 0.76, v: 0.98, ease: "outBack" }, { t: 0.9, v: 1 }],
          "armL.rotation": [{ t: 0, v: 16 }, { t: 0.12, v: 6 }, { t: 0.34, v: 70, ease: "outBack" }, { t: 0.62, v: 8 }, { t: 0.9, v: 16, ease: "outBack" }],
          "armR.rotation": [{ t: 0, v: -16 }, { t: 0.12, v: -6 }, { t: 0.38, v: -70, ease: "outBack" }, { t: 0.66, v: -8 }, { t: 0.9, v: -16, ease: "outBack" }],
          "mouth.scaleY": [{ t: 0, v: 1 }, { t: 0.3, v: 1.7, ease: "outCubic" }, { t: 0.66, v: 1.7 }, { t: 0.9, v: 1 }],
          "mouth.scaleX": [{ t: 0, v: 1 }, { t: 0.3, v: 1.2, ease: "outCubic" }, { t: 0.66, v: 1.2 }, { t: 0.9, v: 1 }],
          "sparkles.rate": [{ t: 0, v: 0 }, { t: 0.1, v: 0 }, { t: 0.14, v: 60 }, { t: 0.26, v: 60 }, { t: 0.3, v: 0 }],
        } },
      blink: { duration: 0.22, loop: "once", tracks: {
        "eyeL.scaleY": [{ t: 0, v: 1 }, { t: 0.07, v: 0.1, ease: "inQuad" }, { t: 0.11, v: 0.1 }, { t: 0.22, v: 1, ease: "outSine" }],
        "eyeR.scaleY": [{ t: 0, v: 1 }, { t: 0.07, v: 0.1, ease: "inQuad" }, { t: 0.11, v: 0.1 }, { t: 0.22, v: 1, ease: "outSine" }],
      } },
    },
    machine: {
      inputs: { tap: { type: "trigger", note: "make it hop" } },
      layers: [
        { name: "life", initial: "idle", states: { idle: { clip: "breathe" } }, transitions: [] },
        { name: "react", initial: "rest", states: { rest: {}, hop: { clip: "hop" } }, transitions: [
          { from: "rest", to: "hop", when: "tap", duration: 0.05 },
          { from: "hop", to: "rest", onDone: true, duration: 0.25 },
        ] },
        { name: "blink", initial: "open", states: { open: {}, blink: { clip: "blink" } }, transitions: [
          { from: "open", to: "blink", after: [2.4, 5.2], duration: 0.05 },
          { from: "blink", to: "open", onDone: true, duration: 0.05 },
        ] },
      ],
      listeners: [{ on: "pointerdown", target: "buddy", do: [{ fire: "tap" }] }],
    },
    bindings: [
      { target: "pupilL.x", expr: "lookX(\"pupilL\", 5, 240)", mode: "add", spring: { smooth: 0.06 } },
      { target: "pupilL.y", expr: "lookY(\"pupilL\", 5, 240)", mode: "add", spring: { smooth: 0.06 } },
      { target: "pupilR.x", expr: "lookX(\"pupilR\", 5, 240)", mode: "add", spring: { smooth: 0.06 } },
      { target: "pupilR.y", expr: "lookY(\"pupilR\", 5, 240)", mode: "add", spring: { smooth: 0.06 } },
      { target: "face.x", expr: "lookX(\"face\", 5, 300)", mode: "add", spring: { smooth: 0.16 } },
      { target: "body.rotation", expr: "lookX(\"body\", 4, 320) * 0.6", mode: "add", spring: { smooth: 0.3 }, clamp: [-4, 4] },
      { target: "sprout.rotation", expr: "prop(\"body.rotation\") * 3 + prop(\"buddy.y\") * 0.4", mode: "add", output: "lag", gain: 1.4, spring: { stiffness: 110, damping: 9 } },
      { target: "shadow.scaleX", expr: "clamp(1 + prop(\"buddy.y\") / 110, 0.5, 1.1)", mode: "mul" },
      { target: "shadow.opacity", expr: "clamp(1 + prop(\"buddy.y\") / 80, 0.35, 1)", mode: "mul" },
    ],
  };
  const sim = {
    seed: 1, until: 3,
    steps: [
      { at: 0, pointer: [290, 120] },
      { at: 0.7, expect: { states: { life: "idle", react: "rest" }, values: { "pupilL.x": { gt: 2 } }, drawn: ["torso", "eyeWhiteL"] } },
      { at: 1.0, down: [160, 200] },
      { at: 1.1, up: [160, 200] },
      { at: 1.34, expect: { states: { react: "hop" }, events: ["hopped"], values: { "buddy.y": { lt: -30 }, "shadow.scaleX": { lt: 0.8 } }, drawn: ["sparkles#*"] } },
      { at: 2.6, expect: { states: { react: "rest" }, values: { "buddy.y": { near: 0, tol: 0.5 } } } },
    ],
  };
  return { doc: doc as unknown as WispDoc, sim };
}

/* ------------------------------------------------------------------------ icon */

function icon(name: string): Starter {
  // A five-point star around 0,0; a same-colour round-joined stroke softens its points.
  const STAR = "M0 -30 L7.9 -10.9 L28.5 -9.3 L12.8 4.2 L17.6 24.3 L0 13.5 L-17.6 24.3 L-12.8 4.2 L-28.5 -9.3 L-7.9 -10.9 Z";
  // Six rays just outside the button, in two groups of three so the second can trail the first.
  const ray = (id: string, deg: number, color: string) => {
    const a = (deg * Math.PI) / 180, p = (r: number) => `${+(120 + r * Math.cos(a)).toFixed(1)} ${+(120 + r * Math.sin(a)).toFixed(1)}`;
    return { id, type: "path", d: `M${p(76)} L${p(90)}`, fill: null, stroke: { color, width: 5, cap: "round" } };
  };
  const doc = {
    wisp: "0.1",
    name,
    description: "A favourite button (a star). Press: the button dips at once. Release: the star fills and pops with a ring, rays and sparks; a second click empties it calmly. Host: read or set the bool `on` (a click toggles it); events `turnedOn` and `turnedOff`. Recolour by editing `palette`; to make it another control, replace the star's `d` in `glyphOff` and `glyphFill`. This is the starter, the same for everyone: redraw the glyph as your own before shipping, and rewrite this description.",
    artboard: { width: 240, height: 240, background: "$ground" },
    palette: {},
    nodes: [
      { id: "halo", type: "ellipse", cx: 120, cy: 124, rx: 108, ry: 108, fill: radial(120, 124, 108, [stop(0, "$glow"), stop(0.55, "$glow"), stop(1, "$ground")]) },
      { id: "raysA", type: "group", origin: [120, 120], opacity: 0, children: [ray("rayA1", -90, "$accent"), ray("rayA2", 30, "$accent"), ray("rayA3", 150, "$accent")] },
      { id: "raysB", type: "group", origin: [120, 120], opacity: 0, children: [ray("rayB1", -30, "$body"), ray("rayB2", 90, "$body"), ray("rayB3", 210, "$body")] },
      { id: "btn", type: "group", origin: [120, 120], children: [
        { id: "disc", type: "ellipse", origin: [120, 120], cx: 120, cy: 120, rx: 62, ry: 62,
          fill: radial(100, 92, 112, [stop(0, "$surface"), stop(0.6, "$surface"), stop(1, "$glow")]), shadow: { color: "$shadow", blur: 22, y: 10 } },
        { id: "ring", type: "ellipse", cx: 120, cy: 120, rx: 22, ry: 22, fill: null, stroke: { color: "$accent", width: 7 }, opacity: 0 },
        { id: "glyph", type: "group", origin: [120, 121], children: [
          { id: "glyphOff", type: "path", x: 120, y: 123, d: STAR, fill: null, stroke: { color: "$mute", width: 5, join: "round" } },
          { id: "glyphOn", type: "group", opacity: 0, children: [
            { id: "glyphFill", type: "path", x: 120, y: 123, d: STAR, fill: linear(-12, -28, 10, 24, [stop(0, "$accentLight"), stop(0.55, "$accent"), stop(1, "$accent")]), stroke: { color: "$accent", width: 5, join: "round" } },
            { id: "glyphShine", type: "ellipse", origin: [110, 112], cx: 110, cy: 112, rx: 6, ry: 3.5, rotation: -40, fill: "#FFFFFF8C" },
          ] },
        ] },
      ] },
      { id: "sparks", type: "emitter", x: 120, y: 120, particle: { type: "ellipse", cx: 0, cy: 0, rx: 4, ry: 4, fill: "$accent" },
        colors: ["$accent", "$accentLight", "$body", "$light"], rate: 0, max: 60, life: [0.45, 0.7], speed: [190, 300], angle: [0, 360],
        gravity: [0, 240], drag: 0.9, scaleOverLife: [1, 0.3], opacityOverLife: [1, 0] },
    ],
    clips: {
      turnOn: { duration: 0.7, loop: "once", note: "Shrink first (anticipation), overshoot, settle. The ring, rays and sparks leave on the overshoot, not at the click.",
        tracks: {
          "glyph.scale": [{ t: 0, v: 1 }, { t: 0.1, v: 0.7, ease: "inQuad" }, { t: 0.32, v: 1.24, ease: "outBack" }, { t: 0.5, v: 0.96 }, { t: 0.7, v: 1 }],
          "glyph.rotation": [{ t: 0, v: 0 }, { t: 0.1, v: -12, ease: "inQuad" }, { t: 0.32, v: 10, ease: "outBack" }, { t: 0.7, v: 0 }],
          "glyphOn.opacity": [{ t: 0, v: 0 }, { t: 0.06, v: 0 }, { t: 0.16, v: 1 }],
          "glyphOff.opacity": [{ t: 0, v: 1 }, { t: 0.06, v: 1 }, { t: 0.16, v: 0 }],
          "disc.scale": [{ t: 0, v: 1 }, { t: 0.1, v: 1 }, { t: 0.3, v: 1.06, ease: "outBack" }, { t: 0.55, v: 1 }],
          "ring.opacity": [{ t: 0, v: 0 }, { t: 0.1, v: 0 }, { t: 0.14, v: 0.9 }, { t: 0.5, v: 0, ease: "outQuad" }],
          "ring.rx": [{ t: 0, v: 22 }, { t: 0.1, v: 22 }, { t: 0.5, v: 84, ease: "outCubic" }],
          "ring.ry": [{ t: 0, v: 22 }, { t: 0.1, v: 22 }, { t: 0.5, v: 84, ease: "outCubic" }],
          "ring.stroke.width": [{ t: 0, v: 7 }, { t: 0.1, v: 7 }, { t: 0.5, v: 0.5, ease: "outCubic" }],
          "raysA.opacity": [{ t: 0, v: 0 }, { t: 0.14, v: 0 }, { t: 0.2, v: 1 }, { t: 0.5, v: 0 }],
          "raysA.scale": [{ t: 0, v: 0.78 }, { t: 0.14, v: 0.78 }, { t: 0.5, v: 1.14, ease: "outCubic" }],
          "raysB.opacity": [{ t: 0, v: 0 }, { t: 0.2, v: 0 }, { t: 0.26, v: 1 }, { t: 0.58, v: 0 }],
          "raysB.scale": [{ t: 0, v: 0.78 }, { t: 0.2, v: 0.78 }, { t: 0.58, v: 1.14, ease: "outCubic" }],
          "sparks.rate": [{ t: 0, v: 0 }, { t: 0.12, v: 0 }, { t: 0.16, v: 80 }, { t: 0.24, v: 80 }, { t: 0.28, v: 0 }],
        } },
      turnOff: { duration: 0.4, loop: "once", note: "Leaving is quieter than arriving: a small dip, no burst.",
        tracks: {
          "glyph.scale": [{ t: 0, v: 1 }, { t: 0.12, v: 0.84, ease: "outQuad" }, { t: 0.4, v: 1, ease: "outBack" }],
          "glyphOn.opacity": [{ t: 0, v: 1 }, { t: 0.18, v: 0 }],
          "glyphOff.opacity": [{ t: 0, v: 0 }, { t: 0.18, v: 1 }],
        } },
    },
    poses: { pressed: { "btn.scale": 0.92 } },
    machine: {
      inputs: {
        on: { type: "bool", default: false, note: "the state a host reads and may set" },
        held: { type: "bool", default: false, note: "internal: the pointer is down on the button" },
      },
      layers: [
        { name: "toggle", initial: "rest", states: {
            rest: {},
            on: { clip: "turnOn", onEnter: [{ emit: "turnedOn" }] },
            off: { clip: "turnOff", onEnter: [{ emit: "turnedOff" }] },
          }, transitions: [
            { from: ["rest", "off"], to: "on", when: "on", duration: 0.06 },
            { from: "on", to: "off", when: "!on", duration: 0.08 },
          ] },
        { name: "press", initial: "up", states: { up: {}, down: { pose: "pressed" } }, transitions: [
            { from: "up", to: "down", when: "held", duration: 0.08, ease: "outQuad" },
            { from: "down", to: "up", when: "!held", duration: 0.3, ease: "outBack" },
          ] },
      ],
      listeners: [
        { on: "pointerdown", target: "btn", do: [{ set: { held: true } }] },
        { on: "pointerleave", target: "btn", do: [{ set: { held: false } }] },
        { on: "pointerup", do: [{ set: { held: false } }] },
        { on: "click", target: "btn", do: [{ toggle: "on" }] },
      ],
    },
    bindings: [
      { target: "glyph.x", expr: "lookX(\"glyph\", 3, 160)", mode: "add", spring: { smooth: 0.14 } },
      { target: "glyph.y", expr: "lookY(\"glyph\", 3, 160)", mode: "add", spring: { smooth: 0.14 } },
    ],
  };
  const sim = {
    seed: 1, until: 3.4,
    steps: [
      { at: 0, pointer: [200, 60] },
      { at: 0.4, expect: { states: { toggle: "rest", press: "up" }, drawn: ["disc", "glyphOff"], notDrawn: ["glyphFill"] } },
      { at: 0.6, down: [120, 120] },
      { at: 0.8, expect: { states: { press: "down" }, values: { "btn.scaleX": { lt: 0.94 } } } },
      { at: 0.82, up: [120, 120] },
      { at: 1.1, expect: { states: { toggle: "on" }, events: ["turnedOn"], drawn: ["glyphFill", "sparks#*"], values: { "glyph.scaleX": { gt: 1.05 }, on: { eq: true } } } },
      { at: 2.0, expect: { states: { press: "up" }, values: { "glyph.scaleX": { near: 1, tol: 0.02 }, "btn.scaleX": { near: 1, tol: 0.01 } }, notDrawn: ["sparks#*"] } },
      { at: 2.2, click: [120, 120] },
      { at: 3.2, expect: { states: { toggle: "off" }, events: ["turnedOff"], notDrawn: ["glyphFill"], drawn: ["glyphOff"] } },
    ],
  };
  return { doc: doc as unknown as WispDoc, sim };
}

/* ----------------------------------------------------------------------- scene */

function scene(name: string): Starter {
  const pop = (at: number) => [{ t: at, v: 0.01 }, { t: at + 0.2, v: 1, ease: "outBack" }];
  const rise = (at: number, from = 14) => [{ t: at, v: from }, { t: at + 0.24, v: 0, ease: "outCubic" }];
  const fade = (at: number, len = 0.16) => [{ t: at, v: 0 }, { t: at + len, v: 1 }];
  const doc = {
    wisp: "0.1",
    name,
    description: "A spot illustration for an empty state: a stack of photo cards with an add badge (\"nothing here yet\"). It builds itself in on load, one part after another, then floats; the parts shift with the pointer at different depths, and a press makes the badge cheer. No text inside: the host sets the headline and button beneath it. Host: fire `cheer` to celebrate (pressing fires it too) and `replay` to build it in again; events `ready` (entrance finished) and `cheered`. Recolour by editing `palette`. This is the starter scene, the same for everyone: redraw what is on the cards as your own before shipping, and rewrite this description.",
    artboard: { width: 400, height: 300, background: "$ground" },
    palette: {},
    nodes: [
      { id: "blob", type: "path", origin: [202, 150], d: "M92 150 C88 96 138 62 198 66 C262 60 318 92 314 150 C320 204 268 238 204 236 C140 244 90 206 92 150 Z", fill: "$glow" },
      { id: "dotA", type: "ellipse", origin: [84, 92], cx: 84, cy: 92, rx: 6, ry: 6, fill: "$accent" },
      { id: "ringA", type: "ellipse", origin: [324, 84], cx: 324, cy: 84, rx: 7, ry: 7, fill: null, stroke: { color: "$body", width: 3 } },
      { id: "sparkA", type: "path", x: 66, y: 200, d: sparkle(9), fill: "$accentLight" },
      { id: "dotB", type: "ellipse", origin: [338, 206], cx: 338, cy: 206, rx: 4, ry: 4, fill: "$body" },
      { id: "ground", type: "ellipse", origin: [200, 252], cx: 200, cy: 252, rx: 88, ry: 8, fill: "$shadow" },
      { id: "backCard", type: "rect", origin: [212, 150], cx: 212, cy: 148, width: 136, height: 156, radius: 16, rotation: 8, fill: linear(212, 70, 212, 226, [stop(0, "$light"), stop(1, "$glow")]), shadow: { color: "$shadow", blur: 14, y: 6 } },
      { id: "card", type: "group", origin: [188, 150], rotation: -4, children: [
        { id: "sheet", type: "rect", cx: 188, cy: 146, width: 150, height: 168, radius: 18,
          fill: radial(148, 84, 230, [stop(0, "$surface"), stop(0.65, "$surface"), stop(1, "$glow")]), shadow: { color: "$shadow", blur: 22, y: 10 } },
        { id: "photo", type: "rect", cx: 188, cy: 126, width: 126, height: 104, radius: 10, fill: linear(188, 74, 188, 178, [stop(0, "$glow"), stop(1, "$light")]) },
        { id: "view", type: "group", clip: "photo", children: [
          { id: "sun", type: "ellipse", origin: [218, 104], cx: 218, cy: 104, rx: 11, ry: 11, fill: radial(214, 100, 16, [stop(0, "$accentLight"), stop(1, "$accent")]) },
          { id: "hillBack", type: "path", d: "M118 182 L160 124 Q166 117 172 124 L214 182 Z", fill: "$body" },
          { id: "hillFront", type: "path", d: "M166 182 L206 140 Q212 134 218 140 L258 182 Z", fill: "$shade" },
        ] },
        { id: "bar1", type: "rect", origin: [125, 196], cx: 160, cy: 196, width: 70, height: 9, radius: 4.5, fill: "$line" },
        { id: "bar2", type: "rect", origin: [125, 213], cx: 147, cy: 213, width: 44, height: 9, radius: 4.5, fill: "$line" },
      ] },
      { id: "badge", type: "group", origin: [258, 206], children: [
        { id: "badgeDisc", type: "ellipse", cx: 258, cy: 206, rx: 30, ry: 30,
          fill: radial(248, 194, 46, [stop(0, "$accentLight"), stop(0.6, "$accent"), stop(1, "$accent")]), shadow: { color: "$shadow", blur: 14, y: 6 } },
        { id: "plus", type: "group", origin: [258, 206], children: [
          { id: "plusH", type: "path", d: "M245 206 L271 206", fill: null, stroke: { color: "#FFFFFF", width: 6, cap: "round", trimEnd: 1 } },
          { id: "plusV", type: "path", d: "M258 193 L258 219", fill: null, stroke: { color: "#FFFFFF", width: 6, cap: "round", trimEnd: 1 } },
        ] },
      ] },
      { id: "confetti", type: "emitter", x: 258, y: 198, particle: { type: "rect", cx: 0, cy: 0, width: 6, height: 9, radius: 2, fill: "$accent" },
        colors: ["$accent", "$accentLight", "$body", "$light"], rate: 0, max: 60, life: [0.6, 0.9], speed: [150, 260], angle: [210, 330],
        gravity: [0, 420], spin: [-260, 260], scaleOverLife: [1, 0.7], opacityOverLife: [1, 0] },
    ],
    clips: {
      enter: { duration: 1.2, loop: "once", events: [{ t: 1.1, name: "ready" }],
        note: "One part after another, back to front: backdrop, back card, front card, its picture, the bars, the badge, the plus, the floaters. A track holds its first key until that key's time, so each part starts when its first key says.",
        tracks: {
          "blob.scale": [{ t: 0, v: 0.7 }, { t: 0.5, v: 1, ease: "outCubic" }],
          "blob.opacity": fade(0, 0.3),
          "ground.opacity": fade(0.2, 0.4),
          "backCard.opacity": fade(0.08, 0.22),
          "backCard.y": [{ t: 0.08, v: 22 }, { t: 0.52, v: 0, ease: "outBack" }],
          "backCard.rotation": [{ t: 0.08, v: 0 }, { t: 0.6, v: 8, ease: "outBack" }],
          "card.y": [{ t: 0.16, v: 26 }, { t: 0.64, v: 0, ease: "outBack" }],
          "card.opacity": fade(0.16, 0.24),
          "card.rotation": [{ t: 0.16, v: -11 }, { t: 0.7, v: -4, ease: "outBack" }],
          "hillBack.y": rise(0.44, 40), "hillFront.y": rise(0.52, 40),
          "sun.scale": pop(0.6),
          "bar1.scaleX": [{ t: 0.56, v: 0.01 }, { t: 0.78, v: 1, ease: "outCubic" }],
          "bar2.scaleX": [{ t: 0.64, v: 0.01 }, { t: 0.86, v: 1, ease: "outCubic" }],
          "badge.opacity": fade(0.72, 0.06),
          "badge.scale": [{ t: 0.72, v: 0.2 }, { t: 0.96, v: 1.14, ease: "outBack" }, { t: 1.1, v: 1 }],
          "plusH.stroke.trimEnd": [{ t: 0.88, v: 0 }, { t: 1.04, v: 1, ease: "outCubic" }],
          "plusV.stroke.trimEnd": [{ t: 0.96, v: 0 }, { t: 1.12, v: 1, ease: "outCubic" }],
          "dotA.scale": pop(0.8), "ringA.scale": pop(0.86), "sparkA.scale": pop(0.92), "dotB.scale": pop(0.98),
        } },
      float: { duration: 4, loop: "loop", note: "Calm: a few pixels, slow; the back card and the badge peak after the front card.",
        tracks: {
          "card.y": [{ t: 0, v: 0 }, { t: 2, v: -4 }, { t: 4, v: 0 }],
          "card.rotation": [{ t: 0, v: -4 }, { t: 2, v: -3 }, { t: 4, v: -4 }],
          "backCard.rotation": [{ t: 0, v: 8 }, { t: 2.2, v: 9.5 }, { t: 4, v: 8 }],
          "badge.y": [{ t: 0, v: 0 }, { t: 2.3, v: -6 }, { t: 4, v: 0 }],
        },
        osc: {
          "dotA.y": { amp: 5, freq: 0.21 }, "ringA.y": { amp: 6, freq: 0.17, phase: 0.6 },
          "dotB.y": { amp: 4, freq: 0.27, phase: 0.3 }, "sparkA.rotation": { amp: 16, freq: 0.15, phase: 0.2 },
        } },
      cheer: { duration: 0.8, loop: "once", events: [{ t: 0.1, name: "cheered" }],
        note: "Dip (anticipation), pop past rest, settle; the plus turns once and the confetti leaves on the pop.",
        tracks: {
          "badge.scale": [{ t: 0, v: 1 }, { t: 0.1, v: 0.84, ease: "inQuad" }, { t: 0.32, v: 1.2, ease: "outBack" }, { t: 0.56, v: 1 }],
          "plus.rotation": [{ t: 0, v: 0 }, { t: 0.1, v: -20, ease: "inQuad" }, { t: 0.6, v: 360, ease: "outBack" }],
          "confetti.rate": [{ t: 0, v: 0 }, { t: 0.12, v: 0 }, { t: 0.16, v: 60 }, { t: 0.28, v: 60 }, { t: 0.32, v: 0 }],
        } },
    },
    machine: {
      inputs: {
        cheer: { type: "trigger", note: "celebrate: the badge pops and throws confetti" },
        replay: { type: "trigger", note: "build the scene in again, e.g. each time the empty state is shown" },
      },
      layers: [
        { name: "scene", initial: "enter", states: { enter: { clip: "enter" }, idle: { clip: "float" } }, transitions: [
          { from: "enter", to: "idle", onDone: true, duration: 0.4 },
          { from: "idle", to: "enter", when: "replay", duration: 0.25 },
        ] },
        { name: "react", initial: "rest", states: { rest: {}, cheer: { clip: "cheer" } }, transitions: [
          { from: "rest", to: "cheer", when: "cheer && is(\"scene\", \"idle\")", duration: 0.05 },
          { from: "cheer", to: "rest", onDone: true, duration: 0.2 },
        ] },
      ],
      listeners: [{ on: "pointerdown", do: [{ fire: "cheer" }] }],
    },
    bindings: [
      { target: "blob.x", expr: "lookX(\"blob\", 4, 260) * -1", mode: "add", spring: { smooth: 0.34 } },
      { target: "backCard.x", expr: "lookX(\"backCard\", 3, 260)", mode: "add", spring: { smooth: 0.28 } },
      { target: "card.x", expr: "lookX(\"card\", 6, 260)", mode: "add", spring: { smooth: 0.22 } },
      { target: "badge.x", expr: "lookX(\"badge\", 10, 260)", mode: "add", spring: { smooth: 0.16 } },
      { target: "ground.scaleX", expr: "clamp(1 + prop(\"card.y\") / 90, 0.6, 1.1)", mode: "mul" },
    ],
  };
  const sim = {
    seed: 1, until: 5.6,
    steps: [
      { at: 0, pointer: [330, 80] },
      { at: 0.06, expect: { states: { scene: "enter" }, notDrawn: ["badgeDisc", "sheet"] } },
      { at: 1.7, expect: { states: { scene: "idle", react: "rest" }, events: ["ready"], drawn: ["sheet", "backCard", "hillFront", "badgeDisc", "plusV"], values: { "plusV.stroke.trimEnd": { near: 1, tol: 0.01 }, "badge.x": { gt: 1.5 } } } },
      { at: 2.0, down: [200, 150] },
      { at: 2.08, up: [200, 150] },
      { at: 2.3, expect: { states: { react: "cheer" }, events: ["cheered"], drawn: ["confetti#*"], values: { "badge.scaleX": { gt: 1.05 } } } },
      { at: 3.4, expect: { states: { react: "rest" }, values: { "badge.scaleX": { near: 1, tol: 0.01 } } } },
      { at: 3.5, fire: "replay" },
      { at: 3.7, expect: { states: { scene: "enter" } } },
      { at: 5.4, expect: { states: { scene: "idle" }, events: ["ready"], drawn: ["sheet", "badgeDisc"] } },
    ],
  };
  return { doc: doc as unknown as WispDoc, sim };
}

/** Build a starter. The palette's roles are written into the document so they can be edited there. */
export function buildStarter(kind: StarterKind, name: string, palette: PaletteName = DEFAULT_PALETTE[kind]): Starter {
  const made = kind === "character" ? character(name) : kind === "icon" ? icon(name) : scene(name);
  (made.doc as unknown as { palette: Record<string, string> }).palette = { ...PALETTES[palette] };
  return made;
}
